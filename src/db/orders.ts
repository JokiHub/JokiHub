import { randomInt, randomUUID } from 'node:crypto'
import { and, eq, inArray, lt, or, sql } from 'drizzle-orm'
import { db } from './index.js'
import { accounts, activity, ledger, listings, settings, messages, reviews, transactions } from './schema.js'
import {
  ACCEPTED_ORDER_STATUSES,
  MAX_BOOSTER_ACTIVE_ORDERS,
  MAX_BUYER_ACTIVE_ORDERS,
  Problem,
  canRefer,
  ensure,
  isAccountInactiveTooLong,
  member,
  staff,
  text,
  integer,
  type Account,
  type Actor,
  type Deal,
} from '../../netlify/server/market.js'

const nowIso = (value: Date | string | null | undefined) => value == null ? null : value instanceof Date ? value.toISOString() : value
const orderLockKey = 73190421
const sqlStatuses: Deal['status'][] = ['pending', 'active', 'confirmation', 'disputed']

function dealFromRow(row: typeof transactions.$inferSelect): Deal {
  return {
    id: row.id,
    key: row.key,
    kind: row.kind as Deal['kind'],
    status: row.status as Deal['status'],
    requesterId: row.requesterId,
    partnerId: row.partnerId,
    operatorId: row.operatorId,
    listingId: row.listingId,
    listingType: row.listingType as Deal['listingType'],
    title: row.title,
    detail: row.detail,
    amount: row.amount,
    holderId: row.holderId,
    beneficiaryId: row.beneficiaryId,
    fee: row.fee,
    commission: row.commission,
    referrerId: row.referrerId,
    bank: row.bank,
    banks: row.banks || [],
    phone: row.phone,
    durationHours: row.durationHours,
    workDeadline: nowIso(row.workDeadline),
    proofType: row.proofType,
    proofDigest: row.proofDigest,
    proofReviewedAt: nowIso(row.proofReviewedAt),
    bankReference: row.bankReference,
    expiresAt: nowIso(row.expiresAt),
    createdAt: nowIso(row.createdAt) || new Date(0).toISOString(),
    updatedAt: nowIso(row.updatedAt) || new Date(0).toISOString(),
  }
}

function accountFromRow(row: typeof accounts.$inferSelect, admin = false): Actor {
  return {
    ...row,
    kycUpdated: nowIso(row.kycUpdated),
    lastSeenAt: nowIso(row.lastSeenAt),
    lastActiveAt: nowIso(row.lastActiveAt),
    roleUpdatedAt: nowIso(row.roleUpdatedAt),
    signupBonusPaidAt: nowIso(row.signupBonusPaidAt),
    boosterSignupBonusPaidAt: nowIso(row.boosterSignupBonusPaidAt),
    createdAt: nowIso(row.createdAt) || new Date(0).toISOString(),
    role: row.role as Account['role'],
    kyc: row.kyc as Account['kyc'],
    provider: row.provider || undefined,
    admin,
  }
}

function activityRow(accountId: string, kind: string, label: string, transactionId: string, createdAt: Date) {
  return {
    id: String(Date.now() * 1000 + randomInt(0, 1000)),
    accountId,
    transactionId,
    kind,
    label,
    createdAt,
  }
}

async function announceSql(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], recipients: Array<string | null | undefined>, kind: string, label: string, dealId: string, at: Date) {
  const unique = [...new Set(recipients.filter((value): value is string => !!value))]
  if (unique.length) await tx.insert(activity).values(unique.map(accountId => activityRow(accountId, kind, label, dealId, at)))
}

async function lockOrderWrites(tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) {
  await tx.execute(sql`select pg_advisory_xact_lock(${orderLockKey})`)
}

export async function sweepExpiredOrdersSql() {
  await db.transaction(async tx => {
    await lockOrderWrites(tx)
    const now = new Date()
    const expired = await tx.select().from(transactions)
      .where(and(eq(transactions.kind, 'order'), eq(transactions.status, 'pending'), sql`coalesce(${transactions.expiresAt}, ${transactions.createdAt} + interval '15 minutes') <= ${now}`))
      .orderBy(sql`${transactions.expiresAt} ASC`).limit(25).for('update')
    for (const row of expired) {
      const deal = dealFromRow(row)
      if (deal.holderId && deal.amount > 0) await moveAccount(tx, deal, deal.holderId, deal.amount, -deal.amount, 'refund', now)
      await tx.update(transactions).set({ status: 'cancelled', updatedAt: now }).where(eq(transactions.id, deal.id))
      const label = `${deal.title} dibatalkan otomatis (melewati batas waktu 15 menit).`
      await announceSql(tx, [deal.requesterId, deal.partnerId, deal.operatorId], 'transaction', label, deal.id, now)
    }
  })
}

export async function createOrderSql(actor: Actor, data: Record<string, unknown>) {
  await sweepExpiredOrdersSql()
  const requestKey = typeof data.key === 'string' ? data.key.trim() : ''
  ensure(/^[a-zA-Z0-9:_-]{6,128}$/.test(requestKey), 'ID tidak valid.')
  try {
    const result = await db.transaction(async tx => {
      await lockOrderWrites(tx)
      const [existingRequest] = await tx.select({ id: transactions.id }).from(transactions)
        .where(and(eq(transactions.requesterId, actor.id), eq(transactions.key, requestKey))).limit(1)
      if (existingRequest) return { id: existingRequest.id }

      const [buyerRow] = await tx.select().from(accounts).where(eq(accounts.id, actor.id)).for('update').limit(1)
      ensure(buyerRow, 'Akun tidak ditemukan.', 404)
      const buyer = accountFromRow(buyerRow, actor.admin)
      ensure(member(buyer), 'Akun ini tidak dapat memesan jasa.', 403)
      const listingId = typeof data.listingId === 'string' ? data.listingId.trim() : ''
      ensure(/^[a-zA-Z0-9:_-]{6,128}$/.test(listingId), 'ID tidak valid.')
      const [listing] = await tx.select().from(listings).where(and(eq(listings.id, listingId), eq(listings.active, true))).for('update').limit(1)
      ensure(listing, 'Layanan tidak tersedia.', 404)
      const [sellerRow] = await tx.select().from(accounts).where(eq(accounts.id, listing.sellerId)).for('update').limit(1)
      const seller = sellerRow ? accountFromRow(sellerRow) : null
      const isOtherListing = listing.listingType === 'other'
      const allowedSellerRole = isOtherListing ? ['booster', 'merchant'].includes(seller?.role || '') : seller?.role === 'booster'
      ensure(seller && allowedSellerRole && (seller.role !== 'merchant' || seller.kyc === 'approved'), 'Layanan tidak tersedia.', 404)
      ensure(!isAccountInactiveTooLong(seller), 'Layanan disembunyikan karena penyedia tidak aktif lebih dari 7 hari.', 404)
      ensure(seller.id !== buyer.id, 'Tidak dapat memesan jasa sendiri.')

      const [buyerOrders, sellerOrders] = await Promise.all([
        tx.select({ id: transactions.id }).from(transactions).where(and(eq(transactions.requesterId, buyer.id), eq(transactions.kind, 'order'), inArray(transactions.status, sqlStatuses))),
        tx.select({ id: transactions.id }).from(transactions).where(and(eq(transactions.partnerId, seller.id), eq(transactions.kind, 'order'), inArray(transactions.status, sqlStatuses))),
      ])
      ensure(buyerOrders.length < MAX_BUYER_ACTIVE_ORDERS, 'Anda hanya dapat memiliki maksimal 3 pesanan aktif. Selesaikan atau batalkan pesanan sebelumnya terlebih dahulu.', 409)
      ensure(sellerOrders.length < MAX_BOOSTER_ACTIVE_ORDERS, 'Penyedia layanan ini sedang mencapai batas maksimal 5 pesanan aktif. Silakan pilih penyedia lain.', 409)

      const [config] = await tx.select({ feeBps: settings.feeBps, referralBps: settings.referralBps }).from(settings).where(eq(settings.id, 1)).limit(1)
      const feeBps = config?.feeBps ?? 1000
      const referralBps = config?.referralBps ?? 500
      ensure(Number.isInteger(feeBps) && feeBps >= 0 && feeBps <= 10000, 'Konfigurasi biaya tidak valid.', 503)
      ensure(Number.isInteger(referralBps) && referralBps >= 0 && referralBps <= 10000, 'Konfigurasi referral tidak valid.', 503)
      const price = Number(listing.price)
      ensure(Number.isSafeInteger(price) && price > 0, 'Harga layanan tidak valid.', 409)
      const referrerId = buyer.referredBy && buyer.referredBy !== seller.id ? buyer.referredBy : null
      const [referrerRow] = referrerId
        ? await tx.select().from(accounts).where(eq(accounts.id, referrerId)).limit(1)
        : []
      const eligibleReferrer = referrerRow ? accountFromRow(referrerRow) : null
      const validReferrer = canRefer(eligibleReferrer) ? eligibleReferrer : null
      const amount = price
      const fee = Math.floor(amount * feeBps / 10000)
      const commission = validReferrer ? Math.min(fee, Math.floor(amount * referralBps / 10000)) : 0
      const detail = text(data.detail, 1500)
      const now = new Date()
      const expiresAt = new Date(now.getTime() + 15 * 60 * 1000)
      const dealId = randomUUID()
      const nextAvailable = buyer.available - amount
      const nextHeld = buyer.held + amount
      ensure(nextAvailable >= 0, 'Saldo tersedia tidak mencukupi.', 409)
      ensure(Number.isSafeInteger(nextHeld) && nextHeld >= 0, 'Saldo tertahan tidak valid.', 409)

      await tx.update(accounts).set({ available: nextAvailable, held: nextHeld }).where(eq(accounts.id, buyer.id))
      await tx.insert(transactions).values({
        id: dealId,
        key: requestKey,
        kind: 'order',
        status: 'pending',
        requesterId: buyer.id,
        partnerId: seller.id,
        listingId: listing.id,
        listingType: isOtherListing ? 'other' : 'joki',
        title: listing.title,
        detail,
        amount,
        holderId: buyer.id,
        beneficiaryId: seller.id,
        fee,
        commission,
        referrerId: validReferrer?.id || null,
        bank: '',
        banks: [],
        phone: '',
        durationHours: listing.durationHours,
        expiresAt,
        createdAt: now,
        updatedAt: now,
      })
      await tx.insert(ledger).values({ id: randomUUID(), transactionId: dealId, accountId: buyer.id, event: 'hold', available: -amount, held: amount, createdAt: now })
      await announceSql(tx, [buyer.id, seller.id], 'transaction', `${listing.title} dibuat.`, dealId, now)
      return { id: dealId }
    })
    return result
  } catch (error) {
    const code = typeof error === 'object' && error ? (error as { code?: string }).code : undefined
    if (code === '23505') throw new Problem('Order aktif atau permintaan dengan kunci ini sudah ada.', 409)
    throw error
  }
}

function canUseOrderAction(deal: Deal, actor: Actor, action: string) {
  const requester = actor.id === deal.requesterId
  const partner = actor.id === deal.partnerId
  if (action === 'accept') return deal.status === 'pending' && partner
  if (action === 'finish') return deal.status === 'active' && partner
  if (action === 'confirm') return deal.status === 'confirmation' && requester
  if (action === 'review') return deal.status === 'completed' && requester
  if (action === 'cancel') return deal.status === 'pending' && (requester || partner)
  if (action === 'dispute') return ['pending', 'active', 'confirmation'].includes(deal.status) && (requester || partner)
  if (action === 'refund' || action === 'release') return deal.status === 'disputed' && staff(actor)
  return false
}

async function postLedger(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], deal: Deal, accountId: string | null, event: string, availableDelta: number, heldDelta: number, at: Date) {
  await tx.insert(ledger).values({ id: randomUUID(), transactionId: deal.id, accountId, event, available: availableDelta, held: heldDelta, createdAt: at })
}

async function moveAccount(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], deal: Deal, accountId: string, availableDelta: number, heldDelta: number, event: string, at: Date) {
  const [account] = await tx.select().from(accounts).where(eq(accounts.id, accountId)).for('update').limit(1)
  ensure(account, 'Akun pemilik saldo tidak ditemukan.', 404)
  const nextAvailable = account.available + availableDelta
  const nextHeld = account.held + heldDelta
  ensure(Number.isSafeInteger(nextAvailable) && Number.isSafeInteger(nextHeld) && nextAvailable >= 0 && nextHeld >= 0, 'Saldo tidak dapat diproses.', 409)
  await tx.update(accounts).set({ available: nextAvailable, held: nextHeld }).where(eq(accounts.id, accountId))
  await postLedger(tx, deal, accountId, event, availableDelta, heldDelta, at)
}

export async function updateOrderSql(actor: Actor, dealId: string, data: Record<string, unknown>) {
  await db.transaction(async tx => {
    await lockOrderWrites(tx)
    const [actorRow] = await tx.select().from(accounts).where(eq(accounts.id, actor.id)).for('update').limit(1)
    ensure(actorRow, 'Akun tidak ditemukan.', 404)
    const current = accountFromRow(actorRow, actor.admin)
    const [row] = await tx.select().from(transactions).where(eq(transactions.id, dealId)).for('update').limit(1)
    const deal = row ? dealFromRow(row) : null
    ensure(deal?.kind === 'order' && (staff(current) || deal.requesterId === current.id || deal.partnerId === current.id), 'Transaksi tidak ditemukan.', 404)
    const action = text(data.action, 25, 1)
    ensure(canUseOrderAction(deal, current, action), 'Aksi tidak tersedia pada status ini.', 409)
    const now = new Date()
    const patch: Partial<typeof transactions.$inferInsert> = { updatedAt: now }

    if (action === 'review') {
      await tx.insert(reviews).values({ transactionId: deal.id, sellerId: deal.partnerId!, buyerId: current.id, rating: integer(data.rating, 5, 1), body: text(data.body, 800, 3), createdAt: now })
      await announceSql(tx, [deal.partnerId], 'review', 'Ulasan baru diterima.', deal.id, now)
      return
    }

    if (action === 'accept') {
      const accepted = await tx.select({ id: transactions.id }).from(transactions)
        .where(and(eq(transactions.partnerId, current.id), eq(transactions.kind, 'order'), inArray(transactions.status, [...ACCEPTED_ORDER_STATUSES]), sql`${transactions.id} <> ${deal.id}`))
      ensure(accepted.length < MAX_BOOSTER_ACTIVE_ORDERS, 'Penjoki hanya dapat menerima maksimal 5 pesanan aktif secara bersamaan.', 409)
      patch.status = 'active'
      patch.expiresAt = null
      if (deal.durationHours) patch.workDeadline = new Date(now.getTime() + deal.durationHours * 3600 * 1000)
    } else if (action === 'finish') {
      patch.status = 'confirmation'
    } else if (action === 'dispute') {
      patch.status = 'disputed'
    } else {
      const release = ['confirm', 'release'].includes(action)
      if (deal.holderId && deal.amount > 0) {
        await moveAccount(tx, deal, deal.holderId, release ? 0 : deal.amount, -deal.amount, release ? 'release' : 'refund', now)
      }
      if (release && deal.beneficiaryId) await moveAccount(tx, deal, deal.beneficiaryId, deal.amount - deal.fee, 0, 'credit', now)
      if (release && deal.referrerId && deal.commission > 0) await moveAccount(tx, deal, deal.referrerId, deal.commission, 0, 'commission', now)
      if (release && deal.fee > deal.commission) await postLedger(tx, deal, null, 'fee', deal.fee - deal.commission, 0, now)
      patch.status = release ? 'completed' : 'cancelled'
    }

    await tx.update(transactions).set(patch).where(eq(transactions.id, deal.id))
    if (['dispute', 'refund', 'release'].includes(action)) {
      const body = text(data.body, 1500, 8)
      await tx.insert(messages).values({
        id: randomUUID(), transactionId: deal.id, authorId: current.id,
        body: `${action === 'dispute' ? 'Banding' : 'Keputusan'}: ${body}`,
        createdAt: now, metadata: { authorName: current.name },
      })
    }
    const nextStatus = patch.status || deal.status
    const labels: Record<string, string> = { pending: 'menunggu', active: 'diterima', confirmation: 'menunggu konfirmasi', disputed: 'diajukan banding', completed: 'selesai', cancelled: 'dibatalkan' }
    await announceSql(tx, [deal.requesterId, deal.partnerId, deal.operatorId, nextStatus === 'completed' ? deal.referrerId : null], 'transaction', `${deal.title} ${labels[nextStatus]}.`, deal.id, now)
    if (nextStatus === 'disputed') await announceSql(tx, [deal.requesterId], 'staff_queue', 'Banding transaksi menunggu peninjauan.', deal.id, now)
    if (nextStatus === 'completed' && deal.commission) await announceSql(tx, [deal.referrerId], 'referral', 'Komisi referral masuk ke saldo Anda.', deal.id, now)
  })
}

export async function getOrderDealsSql(actor: Actor): Promise<Deal[]> {
  const visibility = staff(actor)
    ? eq(transactions.kind, 'order')
    : and(eq(transactions.kind, 'order'), or(eq(transactions.requesterId, actor.id), eq(transactions.partnerId, actor.id)))
  const rows = await db.select().from(transactions).where(visibility).orderBy(sql`${transactions.updatedAt} DESC`).limit(160)
  return rows.map(dealFromRow)
}

export async function isSqlOrder(dealId: string) {
  const [row] = await db.select({ id: transactions.id }).from(transactions)
    .where(and(eq(transactions.id, dealId), eq(transactions.kind, 'order'))).limit(1)
  return Boolean(row)
}

export async function getOrderDealSql(dealId: string, actor: Actor): Promise<Deal | null> {
  const [row] = await db.select().from(transactions)
    .where(and(eq(transactions.id, dealId), eq(transactions.kind, 'order'))).limit(1)
  if (!row) return null
  const deal = dealFromRow(row)
  ensure(staff(actor) || deal.requesterId === actor.id || deal.partnerId === actor.id, 'Transaksi tidak ditemukan.', 404)
  return deal
}

export async function getOrderMessagesSql(dealId: string, before: Date | null) {
  const filters = [eq(messages.transactionId, dealId)]
  if (before) filters.push(lt(messages.createdAt, before))
  const rows = await db.select().from(messages).where(and(...filters)).orderBy(sql`${messages.createdAt} DESC`).limit(150)
  return rows.map(row => ({
    id: row.id,
    authorId: row.authorId,
    authorName: typeof row.metadata?.authorName === 'string' ? row.metadata.authorName : 'Pengguna',
    body: row.body,
    createdAt: row.createdAt,
  }))
}

export async function getOrderReviewSql(dealId: string) {
  const [row] = await db.select({ rating: reviews.rating, body: reviews.body }).from(reviews).where(eq(reviews.transactionId, dealId)).limit(1)
  return row || null
}

export async function getSellerOrderReviewsSql(sellerId: string) {
  const rows = await db.select().from(reviews).where(eq(reviews.sellerId, sellerId)).orderBy(sql`${reviews.createdAt} DESC`).limit(100)
  return rows.map(row => ({ ...row, createdAt: nowIso(row.createdAt) }))
}

export async function getOrderActivitySql(actor: Actor, afterId: number) {
  const rows = await db.select().from(activity).where(eq(activity.accountId, actor.id)).orderBy(sql`${activity.id} DESC`).limit(100)
  return rows
    .map(row => ({ ...row, id: Number(row.id), created: nowIso(row.createdAt) || '', createdAt: nowIso(row.createdAt) }))
    .filter(row => Number.isSafeInteger(row.id) && row.id > afterId)
    .sort((a, b) => b.id - a.id)
    .slice(0, 60)
}

export async function sendOrderMessageSql(actor: Actor, dealId: string, data: Record<string, unknown>) {
  await db.transaction(async tx => {
    await lockOrderWrites(tx)
    const [actorRow] = await tx.select().from(accounts).where(eq(accounts.id, actor.id)).for('update').limit(1)
    ensure(actorRow, 'Akun tidak ditemukan.', 404)
    const current = accountFromRow(actorRow, actor.admin)
    const [row] = await tx.select().from(transactions).where(and(eq(transactions.id, dealId), eq(transactions.kind, 'order'))).for('update').limit(1)
    const deal = row ? dealFromRow(row) : null
    ensure(deal && (staff(current) || deal.requesterId === current.id || deal.partnerId === current.id), 'Transaksi tidak ditemukan.', 404)
    ensure(!['completed', 'cancelled'].includes(deal.status) && (!staff(current) || deal.status === 'disputed' || deal.operatorId === current.id), 'Chat tidak tersedia untuk transaksi ini.', 403)
    const now = new Date()
    await tx.insert(messages).values({ id: randomUUID(), transactionId: deal.id, authorId: current.id, body: text(data.body, 1500, 1), createdAt: now, metadata: { authorName: current.name } })
    await announceSql(tx, [deal.requesterId, deal.partnerId, deal.operatorId].filter(id => id !== current.id), 'message', `Pesan baru · ${deal.title}`, deal.id, now)
  })
}
