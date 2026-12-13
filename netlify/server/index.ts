import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto'
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm'
import { Readable } from 'node:stream'
export interface Config { path: string }
export interface Context { deploy?: { context?: string } }
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' }
import { adminAuth, bucket, firestore } from '../../db/index.js'
import { db, isSqlConfigured } from '../../src/db/index.js'
import {
  accountSecurityPolicy as sqlAccountSecurityPolicy,
  accounts as sqlAccounts,
  activity as sqlActivity,
  authAccounts,
  authSessions,
  authUsers,
  authVerifications,
  ledger as sqlLedger,
  listings as sqlListings,
  transactions as sqlTransactions,
  testimonials as sqlTestimonials,
  users as sqlLegacyUsers,
} from '../../src/db/schema.js'
import { findMarketplaceAccountByEmail } from '../../src/db/marketplace.js'
import { getOrderActivitySql, getOrderDealsSql, getOrderMessagesSql, getOrderReviewSql, getSellerOrderReviewsSql } from '../../src/db/orders.js'
import { auth as betterAuth } from '../../src/lib/auth.js'
import {
  type Account, ACTIVE_ORDER_STATUSES, type Actor, MAX_BOOSTER_ACTIVE_ORDERS, type MarketSettings, Problem,
  accountBanks, announce, autoHideInactiveBoosterListings, canRefer, catalog, computeSellerOrderStats,
  configuration, createDeal, dealActions, dealExpiresAt, deleteListing, ensure, fresh, getDeal,
  getSignupBonusState, hasSignupBonusCapacity, id, integer, invalidateCatalogCache, invalidateConfigCache, invalidateOnboardCache, recordSignupBonus,
  isAccountInactiveTooLong, isAccountOnline, isFirestoreQuotaError, isFirestoreSetupError, isListingPromoted,
  isMissingIndexError, locked, normalizeBanks, onboard, payerFor, promoteListing, saveListing, sendMessage,
  settingsBanks, slugify, staff, sweepExpiredPending, text, toggleListingVisibility, uidPattern, updateDeal,
  uploadListingBanner, uploadProof, type Deal, type Listing,
} from './market.js'
import { identityPreview, reviewIdentity, uploadIdentity, verificationQueue, viewIdentity } from './verification.js'

export const config: Config = { path: '/api/*' }
const json = (value: unknown, status = 200, extraHeaders?: Record<string, string>) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', ...extraHeaders } })

function parseCookies(header: string | null) {
  const out: Record<string, string> = {}
  if (!header) return out
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim())
  }
  return out
}

const configuredAdminEmail = () => (process.env.JOKIHUB_ADMIN_EMAIL || process.env.RANKFORGE_ADMIN_EMAIL)?.trim().toLowerCase() || ''
const isConfiguredAdminEmail = (email: unknown): boolean =>
  typeof email === 'string' && email.trim().toLowerCase() === configuredAdminEmail()

async function identity(request: Request, _url: URL) {
  const session = await betterAuth.api.getSession({ headers: request.headers }).catch(() => null)
  const user = session?.user
  if (!user?.emailVerified || !uidPattern.test(user.id)) return null

  const email = user.email.trim().toLowerCase()
  const account = isSqlConfigured()
    ? await findMarketplaceAccountByEmail(email)
    : await firestore.collection('accounts').where('email', '==', email).limit(2).get().then(matches => {
        if (matches.size > 1) return null
        return matches.docs[0]?.data() as Account | undefined
      })
  const adminEmail = configuredAdminEmail()
  return {
    id: account?.id || user.id,
    email,
    name: account?.name || user.name || undefined,
    provider: 'email',
    admin: !!adminEmail && email === adminEmail,
  }
}

async function fields(request: Request) {
  ensure(request.headers.get('content-type')?.includes('application/json'), 'Format permintaan tidak valid.', 415)
  const raw = await request.text()
  ensure(raw.length <= 10000, 'Data terlalu besar.', 413)
  const data = JSON.parse(raw)
  ensure(data && typeof data === 'object' && !Array.isArray(data), 'Data tidak valid.')
  return data as Record<string, unknown>
}

async function handleTestimonials(request: Request, url: URL) {
  ensure(isSqlConfigured(), 'Testimoni belum tersedia.', 503)

  if (request.method === 'GET') {
    const [rows, actor] = await Promise.all([
      db.select({ id: sqlTestimonials.id, body: sqlTestimonials.body, createdAt: sqlTestimonials.createdAt, name: sqlAccounts.name })
        .from(sqlTestimonials)
        .innerJoin(sqlAccounts, eq(sqlAccounts.id, sqlTestimonials.accountId))
        .where(eq(sqlAccounts.kyc, 'approved'))
        .orderBy(desc(sqlTestimonials.createdAt))
        .limit(9),
      identity(request, url),
    ])
    const account = actor ? await findMarketplaceAccountByEmail(actor.email) : null
    const [existing] = account?.kyc === 'approved'
      ? await db.select({ id: sqlTestimonials.id }).from(sqlTestimonials).where(eq(sqlTestimonials.accountId, account.id)).limit(1)
      : []

    return json({
      items: rows.map(row => ({ ...row, name: row.name || 'Pemain JokiHub' })),
      canSubmit: account?.kyc === 'approved' && !existing,
      hasSubmitted: !!existing,
    })
  }

  ensure(request.method === 'POST', 'Metode tidak didukung.', 405)
  const actor = await identity(request, url)
  ensure(actor, 'Masuk dengan email terverifikasi untuk melanjutkan.', 401)
  const account = await findMarketplaceAccountByEmail(actor.email)
  ensure(account?.kyc === 'approved', 'Hanya akun dengan verifikasi identitas yang disetujui yang dapat membuat testimoni.', 403)

  const data = await fields(request)
  const body = typeof data.body === 'string' ? data.body.trim() : ''
  ensure(body.length >= 20 && body.length <= 800, 'Testimoni harus berisi 20–800 karakter.', 400)
  ensure(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(body), 'Testimoni berisi karakter yang tidak didukung.', 400)

  const [created] = await db.insert(sqlTestimonials)
    .values({ id: randomUUID(), accountId: account.id, body })
    .onConflictDoNothing({ target: sqlTestimonials.accountId })
    .returning({ id: sqlTestimonials.id, body: sqlTestimonials.body, createdAt: sqlTestimonials.createdAt })
  ensure(created, 'Setiap akun terverifikasi hanya dapat mengirim satu testimoni.', 409)
  return json({ ok: true }, 201)
}

async function boundedMultipart(request: Request, fileLimit = 3 * 1024 * 1024) {
  const contentType = request.headers.get('content-type') || ''
  ensure(contentType.startsWith('multipart/form-data;') && request.body, 'Format unggahan tidak valid.', 415)
  const envelopeLimit = fileLimit + 65536
  const contentLength = request.headers.get('content-length')
  if (contentLength !== null) {
    ensure(/^\d+$/.test(contentLength), 'Ukuran unggahan tidak valid.', 400)
    ensure(Number(contentLength) <= envelopeLimit, 'Ukuran unggahan maksimal 3 MB.', 413)
  }

  let received = 0
  const boundedBody = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.byteLength
      ensure(received <= envelopeLimit, 'Ukuran unggahan maksimal 3 MB.', 413)
      controller.enqueue(chunk)
    },
  }))

  let form: FormData
  try {
    form = await new Response(boundedBody, { headers: { 'Content-Type': contentType } }).formData()
  } catch (error) {
    if (error instanceof Problem) throw error
    throw new Problem('Format multipart tidak valid.', 400)
  }
  ensure(received <= envelopeLimit, 'Ukuran unggahan maksimal 3 MB.', 413)
  return form
}

async function getActivityForActor(actor: Actor, afterId = 0) {
  type ActivityRow = { id: number; accountId: string; transactionId?: string | null; kind: string; label: string; created: string }
  const runActivityQuery = async (base: FirebaseFirestore.Query) => {
    try {
      const snap = await (afterId > 0 ? base.where('id', '>', afterId) : base).orderBy('id', 'desc').limit(60).get()
      return snap.docs.map(doc => doc.data() as ActivityRow)
    } catch (error) {
      if (!isMissingIndexError(error)) throw error
      const snap = await base.get()
      return snap.docs
        .map(doc => doc.data() as ActivityRow)
        .filter(row => row.id > afterId)
        .sort((a, b) => b.id - a.id)
        .slice(0, 60)
    }
  }
  const queries: FirebaseFirestore.Query[] = [firestore.collection('activity').where('accountId', '==', actor.id)]
  if (staff(actor)) queries.push(firestore.collection('activity').where('kind', '==', 'staff_queue'))
  if (actor.admin) queries.push(firestore.collection('activity').where('kind', '==', 'admin_queue'))
  const [batches, sqlRows] = await Promise.all([
    Promise.all(queries.map(runActivityQuery)),
    isSqlConfigured() ? getOrderActivitySql(actor, afterId) : Promise.resolve([]),
  ])
  const map = new Map<number, ActivityRow>()
  for (const rows of batches) {
    for (const row of rows) map.set(row.id, row)
  }
  for (const row of sqlRows) map.set(row.id, row as ActivityRow)
  return [...map.values()].sort((a, b) => b.id - a.id).slice(0, 60)
}

async function getDealsForActor(actor: Actor): Promise<Deal[]> {
  if (staff(actor)) {
    const [snap, sqlOrders] = await Promise.all([
      firestore.collection('transactions').orderBy('updatedAt', 'desc').limit(160).get(),
      isSqlConfigured() ? getOrderDealsSql(actor) : Promise.resolve([]),
    ])
    const legacyDeals = snap.docs.map(d => d.data() as Deal).filter(deal => deal.kind !== 'order')
    return [...legacyDeals, ...sqlOrders].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 160)
  }
  const runDealQuery = async (field: 'requesterId' | 'partnerId') => {
    try {
      const snap = await firestore.collection('transactions').where(field, '==', actor.id).orderBy('updatedAt', 'desc').limit(120).get()
      return snap.docs.map(d => d.data() as Deal)
    } catch (error) {
      if (!isMissingIndexError(error)) throw error
      const snap = await firestore.collection('transactions').where(field, '==', actor.id).get()
      return snap.docs
        .map(d => d.data() as Deal)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 120)
    }
  }
  const [reqDeals, partDeals, sqlOrders] = await Promise.all([
    runDealQuery('requesterId'),
    runDealQuery('partnerId'),
    isSqlConfigured() ? getOrderDealsSql(actor) : Promise.resolve([]),
  ])
  const map = new Map<string, Deal>()
  for (const deal of [...reqDeals, ...partDeals].filter(deal => deal.kind !== 'order')) map.set(deal.id, deal)
  for (const deal of sqlOrders) map.set(deal.id, deal)
  return [...map.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 160)
}

const PRESENCE_WRITE_THROTTLE_MS = 180_000
const lastPresenceWrite = new Map<string, number>()

type TopReferrerItem = {
  id: string
  name: string
  role: string
  totalReferrals: number
  successfulReferrals: number
  commissionTotal: number
}

const TOP_REFERRERS_TTL_MS = 600_000
let topReferrersCache: { data: TopReferrerItem[]; expiresAt: number } | null = null
const MERCHANTS_TTL_MS = 120_000
let merchantsCache: { data: Account[]; expiresAt: number } | null = null
const ADMIN_EXTRAS_TTL_MS = 120_000
let adminExtrasCache: {
  data: {
    people: unknown[]
    financial: unknown[]
    promoStats: { signupBonusCount: number; signupBonusTotal: number; boosterSignupBonusCount: number; boosterSignupBonusTotal: number; adPromoCount: number; adPromoRevenue: number }
  }
  expiresAt: number
} | null = null

async function getTopReferrers(): Promise<TopReferrerItem[]> {
  if (topReferrersCache && Date.now() < topReferrersCache.expiresAt) return topReferrersCache.data
  try {
    const [accountsSnap, commissionSnap, sqlAccountRows, sqlCommissionRows] = await Promise.all([
      firestore.collection('accounts').limit(300).get(),
      firestore.collection('ledger').where('event', '==', 'commission').limit(600).get(),
      isSqlConfigured()
        ? db.select({ id: sqlAccounts.id, name: sqlAccounts.name, role: sqlAccounts.role, suspended: sqlAccounts.suspended, kyc: sqlAccounts.kyc, referredBy: sqlAccounts.referredBy, createdAt: sqlAccounts.createdAt }).from(sqlAccounts).orderBy(desc(sqlAccounts.createdAt)).limit(300)
        : Promise.resolve([]),
      isSqlConfigured()
        ? db.select({ accountId: sqlLedger.accountId, available: sqlLedger.available }).from(sqlLedger).where(eq(sqlLedger.event, 'commission')).orderBy(desc(sqlLedger.createdAt)).limit(600)
        : Promise.resolve([]),
    ])
    const accountById = new Map<string, Account>()
    const invitedCounts = new Map<string, { total: number; verified: number }>()
    for (const doc of accountsSnap.docs) {
      const acc = doc.data() as Account
      accountById.set(acc.id, acc)
    }
    for (const row of sqlAccountRows) {
      if (!accountById.has(row.id)) {
        accountById.set(row.id, {
          ...row,
          email: '', slug: '', bio: '', kyc: row.kyc as Account['kyc'], referralCode: '',
          bank: '', phone: '', whatsapp: '', telegram: '',
        } as Account)
      }
    }
    for (const acc of accountById.values()) {
      if (!acc.referredBy || acc.referredBy === acc.id) continue
      const counts = invitedCounts.get(acc.referredBy) || { total: 0, verified: 0 }
      counts.total += 1
      if (acc.kyc === 'approved') counts.verified += 1
      invitedCounts.set(acc.referredBy, counts)
    }
    const commissionStats = new Map<string, { orders: number; total: number }>()
    for (const doc of commissionSnap.docs) {
      const row = doc.data() as { accountId?: string | null; available?: number }
      if (!row.accountId) continue
      const stat = commissionStats.get(row.accountId) || { orders: 0, total: 0 }
      stat.orders += 1
      stat.total += row.available || 0
      commissionStats.set(row.accountId, stat)
    }
    for (const row of sqlCommissionRows) {
      if (!row.accountId) continue
      const stat = commissionStats.get(row.accountId) || { orders: 0, total: 0 }
      stat.orders += 1
      stat.total += row.available || 0
      commissionStats.set(row.accountId, stat)
    }
    const ranked: TopReferrerItem[] = []
    for (const acc of accountById.values()) {
      if (!canRefer(acc)) continue
      const inv = invitedCounts.get(acc.id) || { total: 0, verified: 0 }
      const comm = commissionStats.get(acc.id) || { orders: 0, total: 0 }
      const successfulReferrals = Math.max(inv.verified, comm.orders)
      if (inv.total === 0 && successfulReferrals === 0 && comm.total === 0) continue
      ranked.push({
        id: acc.id,
        name: acc.name,
        role: acc.role,
        totalReferrals: inv.total,
        successfulReferrals,
        commissionTotal: comm.total,
      })
    }
    ranked.sort((a, b) =>
      b.successfulReferrals - a.successfulReferrals
      || b.totalReferrals - a.totalReferrals
      || b.commissionTotal - a.commissionTotal
      || a.name.localeCompare(b.name),
    )
    const top = ranked.slice(0, 10)
    topReferrersCache = { data: top, expiresAt: Date.now() + TOP_REFERRERS_TTL_MS }
    return top
  } catch (error) {
    if (isFirestoreQuotaError(error) || isFirestoreSetupError(error)) {
      return topReferrersCache?.data || []
    }
    throw error
  }
}

const REFERRAL_LOOKUP_TTL_MS = 30_000
const referralLookupCache = new Map<string, { data: { valid: boolean; code: string; name: string }; expiresAt: number }>()

async function lookupReferralCode(rawCode: string | null) {
  const trimmed = (rawCode || '').trim()
  let extracted = trimmed
  try {
    if (trimmed.includes('://') || trimmed.includes('ref=')) {
      const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://jokihub.local/${trimmed.replace(/^\/+/, '')}`)
      extracted = parsed.searchParams.get('ref') || ''
    }
  } catch {}
  const code = /^[a-f\d]{10}$/i.test(extracted) ? extracted.toLowerCase() : ''
  if (!code) return { valid: false, code: '', name: '' }
  const cached = referralLookupCache.get(code)
  if (cached && Date.now() < cached.expiresAt) return cached.data
  try {
    const snap = await firestore.collection('accounts').where('referralCode', '==', code).limit(1).get()
    let acc = snap.docs[0]?.data() as Account | undefined
    if (!acc && isSqlConfigured()) {
      const [sqlAccount] = await db.select({ id: sqlAccounts.id, name: sqlAccounts.name, role: sqlAccounts.role, suspended: sqlAccounts.suspended })
        .from(sqlAccounts)
        .where(eq(sqlAccounts.referralCode, code))
        .limit(1)
      if (sqlAccount) acc = { ...sqlAccount, email: '', slug: '', bio: '', kyc: 'unverified', referralCode: code } as Account
    }
    const result = canRefer(acc)
      ? { valid: true, code, name: acc!.name }
      : { valid: false, code: '', name: '' }
    referralLookupCache.set(code, { data: result, expiresAt: Date.now() + REFERRAL_LOOKUP_TTL_MS })
    return result
  } catch (error) {
    if (isFirestoreQuotaError(error) || isFirestoreSetupError(error)) {
      return cached?.data || { valid: false, code: '', name: '' }
    }
    throw error
  }
}

const actorCache = new Map<string, { actor: Actor; expiresAt: number }>()
const dashboardCache = new Map<string, { data: Record<string, unknown>; expiresAt: number }>()

function expireDashboardCache(accountId?: string) {
  if (accountId) {
    const entry = dashboardCache.get(accountId)
    if (entry) entry.expiresAt = 0
    return
  }
  for (const entry of dashboardCache.values()) entry.expiresAt = 0
}

type AdminContactInfo = {
  name: string
  phone: string
  whatsapp: string
  telegram: string
  email: string
  online: boolean
}

async function resolveAdminContact(info: MarketSettings): Promise<AdminContactInfo> {
  const envAdminEmail = (process.env.JOKIHUB_ADMIN_EMAIL || process.env.RANKFORGE_ADMIN_EMAIL)?.trim().toLowerCase() || ''
  let adminAcc: Account | undefined
  try {
    if (info.adminAccountId && uidPattern.test(info.adminAccountId)) {
      const snap = await firestore.collection('accounts').doc(info.adminAccountId).get()
      adminAcc = snap.data() as Account | undefined
    } else if (envAdminEmail) {
      const snap = await firestore.collection('accounts').where('email', '==', envAdminEmail).limit(1).get()
      adminAcc = snap.docs[0]?.data() as Account | undefined
    }
  } catch {}
  return {
    name: adminAcc?.name || 'Admin JokiHub',
    phone: info.adminPhone || adminAcc?.phone || '',
    whatsapp: info.adminWhatsapp || adminAcc?.whatsapp || '',
    telegram: info.adminTelegram || adminAcc?.telegram || '',
    email: info.adminEmail || adminAcc?.email || envAdminEmail || '',
    online: adminAcc ? isAccountOnline(adminAcc) : false,
  }
}

async function dashboard(actor: Actor) {
  await sweepExpiredPending()
  const cachedEntry = dashboardCache.get(actor.id)
  const stale = cachedEntry?.data as {
    deals?: Deal[]
    alerts?: Array<{ id: number; accountId: string; transactionId?: string | null; kind: string; label: string; created: string }>
    help?: unknown[]
    ownListings?: Listing[]
    referrals?: number
    referralCount?: number
    invitedUsers?: Array<{ id: string; name: string; role: string; kyc: string; createdAt: string }>
    verification?: { requests?: unknown[] }
  } | undefined

  const getTickets = async () => {
    const base = staff(actor)
      ? firestore.collection('tickets')
      : firestore.collection('tickets').where('accountId', '==', actor.id)
    try {
      const snap = await base.orderBy('createdAt', 'desc').limit(100).get()
      return snap.docs.map(d => ({ ...d.data(), created: d.data().createdAt }))
    } catch (error) {
      if (isFirestoreQuotaError(error)) return stale?.help || []
      if (!isMissingIndexError(error)) throw error
      const snap = await base.get()
      return snap.docs
        .map(d => ({ ...d.data(), created: d.data().createdAt as string }))
        .sort((a, b) => (b.created || '').localeCompare(a.created || ''))
        .slice(0, 100)
    }
  }
  const getOwnListings = async () => {
    try {
      const snap = await firestore.collection('listings').where('sellerId', '==', actor.id).orderBy('createdAt', 'desc').get()
      return snap.docs.map(d => d.data() as Listing)
    } catch (error) {
      if (isFirestoreQuotaError(error)) return stale?.ownListings || []
      if (!isMissingIndexError(error)) throw error
      const snap = await firestore.collection('listings').where('sellerId', '==', actor.id).get()
      return snap.docs
        .map(d => d.data() as Listing)
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
    }
  }
  const getCommissionSum = async () => {
    try {
      const [snap, sqlRows] = await Promise.all([
        firestore.collection('ledger').where('accountId', '==', actor.id).where('event', '==', 'commission').get(),
        isSqlConfigured()
          ? db.select({ available: sqlLedger.available }).from(sqlLedger).where(and(eq(sqlLedger.accountId, actor.id), eq(sqlLedger.event, 'commission')))
          : Promise.resolve([]),
      ])
      const firestoreTotal = snap.docs.reduce((sum, doc) => sum + ((doc.data().available as number) || 0), 0)
      return firestoreTotal + sqlRows.reduce((sum, row) => sum + row.available, 0)
    } catch (error) {
      if (isFirestoreQuotaError(error)) return stale?.referrals ?? 0
      if (!isMissingIndexError(error)) throw error
      const snap = await firestore.collection('ledger').where('accountId', '==', actor.id).get()
      const firestoreTotal = snap.docs
        .filter(doc => doc.data().event === 'commission')
        .reduce((sum, doc) => sum + ((doc.data().available as number) || 0), 0)
      if (!isSqlConfigured()) return firestoreTotal
      const sqlRows = await db.select({ available: sqlLedger.available }).from(sqlLedger)
        .where(and(eq(sqlLedger.accountId, actor.id), eq(sqlLedger.event, 'commission')))
      return firestoreTotal + sqlRows.reduce((sum, row) => sum + row.available, 0)
    }
  }
  const getMerchants = async () => {
    if (merchantsCache && Date.now() < merchantsCache.expiresAt) return merchantsCache.data
    let rows: Account[]
    try {
      try {
        const snap = await firestore.collection('accounts').where('role', '==', 'merchant').where('advertised', '==', true).where('kyc', '==', 'approved').limit(100).get()
        rows = snap.docs.map(d => d.data() as Account)
      } catch (error) {
        if (!isMissingIndexError(error)) throw error
        const snap = await firestore.collection('accounts').where('role', '==', 'merchant').get()
        rows = snap.docs
          .map(d => d.data() as Account)
          .filter(m => m.advertised && m.kyc === 'approved')
          .slice(0, 100)
      }
      const staleMerchants: Account[] = []
      const active = rows.filter(m => {
        if (isAccountInactiveTooLong(m)) {
          staleMerchants.push(m)
          return false
        }
        return true
      })
      if (staleMerchants.length) {
        void Promise.all(staleMerchants.map(async m => {
          await firestore.collection('accounts').doc(m.id).update({ advertised: false }).catch(() => {})
          const alertId = Date.now() * 1000 + randomInt(0, 1000)
          await firestore.collection('activity').doc(String(alertId)).set({
            id: alertId, accountId: m.id, transactionId: null, kind: 'account',
            label: 'Iklan merchant Anda disembunyikan otomatis karena akun tidak aktif selama 7 hari.',
            created: new Date().toISOString(),
          }).catch(() => {})
        }))
      }
      merchantsCache = { data: active, expiresAt: Date.now() + MERCHANTS_TTL_MS }
      return active
    } catch (error) {
      if (isFirestoreQuotaError(error) || isFirestoreSetupError(error)) return merchantsCache?.data || []
      throw error
    }
  }
  const getInvitedUsers = async () => {
    try {
      const [snap, sqlRows] = await Promise.all([
        firestore.collection('accounts').where('referredBy', '==', actor.id).get(),
        isSqlConfigured()
          ? db.select({ id: sqlAccounts.id, name: sqlAccounts.name, role: sqlAccounts.role, kyc: sqlAccounts.kyc, createdAt: sqlAccounts.createdAt })
            .from(sqlAccounts).where(eq(sqlAccounts.referredBy, actor.id)).orderBy(desc(sqlAccounts.createdAt)).limit(300)
          : Promise.resolve([]),
      ])
      const rowsById = new Map<string, { id: string; name: string; role: string; kyc: string; createdAt: string }>()
      for (const doc of snap.docs) {
        const account = doc.data() as Account
        if (account.id !== actor.id) rowsById.set(account.id, {
          id: account.id, name: account.name, role: account.role, kyc: account.kyc, createdAt: account.createdAt,
        })
      }
      for (const account of sqlRows) {
        if (!rowsById.has(account.id)) rowsById.set(account.id, {
          id: account.id,
          name: account.name,
          role: account.role,
          kyc: account.kyc,
          createdAt: account.createdAt instanceof Date ? account.createdAt.toISOString() : String(account.createdAt || ''),
        })
      }
      const rows = [...rowsById.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      return { count: rows.length, items: rows.slice(0, 100) }
    } catch (error) {
      if (isFirestoreQuotaError(error)) {
        return { count: stale?.referralCount ?? 0, items: stale?.invitedUsers || [] }
      }
      throw error
    }
  }
  const safeDeals = async () => {
    try { return await getDealsForActor(actor) }
    catch (error) {
      if (isFirestoreQuotaError(error) && stale?.deals) return stale.deals as Deal[]
      throw error
    }
  }
  const safeAlerts = async () => {
    try { return await getActivityForActor(actor) }
    catch (error) {
      if (isFirestoreQuotaError(error) && stale?.alerts) return stale.alerts
      if (isFirestoreQuotaError(error)) return []
      throw error
    }
  }
  const safeVerification = async () => {
    try { return await verificationQueue(actor) }
    catch (error) {
      if (isFirestoreQuotaError(error)) return stale?.verification?.requests || []
      throw error
    }
  }

  let info, deals, alerts, helpRows, ownListings, referrals, merchantAccounts, verificationRequests, invited, topReferrers
  try {
    ;[info, deals, alerts, helpRows, ownListings, referrals, merchantAccounts, verificationRequests, invited, topReferrers] = await Promise.all([
      configuration(),
      safeDeals(),
      safeAlerts(),
      getTickets(),
      getOwnListings(),
      getCommissionSum(),
      getMerchants(),
      safeVerification(),
      getInvitedUsers(),
      getTopReferrers(),
    ])
  } catch (error) {
    if (isFirestoreQuotaError(error) && cachedEntry?.data && cachedEntry.expiresAt > Date.now()) {
      return cachedEntry.data
    }
    throw error
  }

  const currentAccount: Account = { ...actor }
  const nowMs = Date.now()
  const nowIso = new Date(nowMs).toISOString()
  const lastSeenMs = currentAccount.lastSeenAt ? new Date(currentAccount.lastSeenAt).getTime() : 0
  const lastActiveMs = currentAccount.lastActiveAt ? new Date(currentAccount.lastActiveAt).getTime() : 0
  if (!lastSeenMs || nowMs - lastSeenMs > PRESENCE_WRITE_THROTTLE_MS || !lastActiveMs || nowMs - lastActiveMs > PRESENCE_WRITE_THROTTLE_MS) {
    currentAccount.lastSeenAt = nowIso
    currentAccount.lastActiveAt = nowIso
    lastPresenceWrite.set(actor.id, nowMs)
    void firestore.collection('accounts').doc(actor.id).update({ lastSeenAt: nowIso, lastActiveAt: nowIso }).catch(() => {})
  }
  const merchantList = merchantAccounts.map(m => ({
    id: m.id,
    name: m.name,
    bio: m.bio,
    available: m.available || 0,
    banks: accountBanks(m),
    depositFeeBps: m.depositFeeBps,
    withdrawalFeeBps: m.withdrawalFeeBps,
    merchantMinDeposit: m.merchantMinDeposit || 10000,
    merchantMinWithdrawal: m.merchantMinWithdrawal || 10000,
    phone: m.phone || '',
    whatsapp: m.whatsapp || '',
    telegram: m.telegram || '',
    online: isAccountOnline(m),
    lastSeenAt: m.lastSeenAt || null,
  })).sort((a, b) => Number(b.online) - Number(a.online))

  let people: unknown[] = []
  let financial: unknown[] = []
  let promoStats = { signupBonusCount: 0, signupBonusTotal: 0, boosterSignupBonusCount: 0, boosterSignupBonusTotal: 0, adPromoCount: 0, adPromoRevenue: 0 }
  if (actor.admin) {
    if (adminExtrasCache && Date.now() < adminExtrasCache.expiresAt) {
      ;({ people, financial, promoStats } = adminExtrasCache.data)
    } else {
      try {
        const [peopleSnap, completedSnap, bonusLedgerSnap, boosterBonusLedgerSnap, promoLedgerSnap] = await Promise.all([
          firestore.collection('accounts').orderBy('createdAt', 'desc').limit(150).get(),
          firestore.collection('transactions').where('status', '==', 'completed').get(),
          firestore.collection('ledger').where('event', '==', 'signup_bonus').get().catch(() => null),
          firestore.collection('ledger').where('event', '==', 'booster_signup_bonus').get().catch(() => null),
          firestore.collection('ledger').where('event', '==', 'promotion_fee').get().catch(() => null),
        ])
        people = peopleSnap.docs.map(d => {
          const p = d.data() as Account & { metadata?: Record<string, unknown> }
          return { id: p.id, name: p.name, email: p.email, role: p.role, suspended: false, kyc: p.kyc, hasDocument: !!p.kycDocument, isAdmin: isConfiguredAdminEmail(p.email), isDeleted: !!p.metadata?.deletedAt }
        }).filter(person => !person.isDeleted)
        const grouped = new Map<string, { kind: string; volume: number; fee: number; commission: number; total: number }>()
        for (const doc of completedSnap.docs) {
          const t = doc.data() as Deal
          const g = grouped.get(t.kind) || { kind: t.kind, volume: 0, fee: 0, commission: 0, total: 0 }
          g.volume += t.amount
          g.fee += (t.fee - t.commission)
          g.commission += t.commission
          g.total += 1
          grouped.set(t.kind, g)
        }
        financial = [...grouped.values()]
        if (bonusLedgerSnap) {
          promoStats.signupBonusCount = bonusLedgerSnap.docs.length
          promoStats.signupBonusTotal = bonusLedgerSnap.docs.reduce((sum, doc) => sum + ((doc.data().available as number) || 0), 0)
        }
        if (boosterBonusLedgerSnap) {
          promoStats.boosterSignupBonusCount = boosterBonusLedgerSnap.docs.length
          promoStats.boosterSignupBonusTotal = boosterBonusLedgerSnap.docs.reduce((sum, doc) => sum + ((doc.data().available as number) || 0), 0)
        }
        if (promoLedgerSnap) {
          promoStats.adPromoCount = promoLedgerSnap.docs.length
          promoStats.adPromoRevenue = promoLedgerSnap.docs.reduce((sum, doc) => sum + ((doc.data().available as number) || 0), 0)
        }
        adminExtrasCache = { data: { people, financial, promoStats }, expiresAt: Date.now() + ADMIN_EXTRAS_TTL_MS }
      } catch (error) {
        if (isFirestoreQuotaError(error) && adminExtrasCache) {
          ;({ people, financial, promoStats } = adminExtrasCache.data)
        } else if (!isFirestoreQuotaError(error)) {
          throw error
        }
      }
    }
  }

  const lastAlertId = currentAccount.lastAlertId ?? 0
  const activeBuyerOrders = deals.filter(d => d.kind === 'order' && d.requesterId === actor.id && ACTIVE_ORDER_STATUSES.includes(d.status)).length
  const activeBoosterOrders = deals.filter(d => d.kind === 'order' && d.partnerId === actor.id && ACTIVE_ORDER_STATUSES.includes(d.status)).length
  const adminContact = (currentAccount.role === 'merchant' || actor.admin)
    ? await resolveAdminContact(info)
    : undefined
  const signupBonusState = getSignupBonusState(info, nowMs)
  const boosterSignupBonusState = getSignupBonusState({
    signupBonusEnabled: info.boosterSignupBonusEnabled,
    signupBonusAmount: info.boosterSignupBonusAmount,
    signupBonusStartDate: info.boosterSignupBonusStartDate,
    signupBonusEndDate: info.boosterSignupBonusEndDate,
  }, nowMs)
  const createdMs = currentAccount.createdAt ? new Date(currentAccount.createdAt).getTime() : 0
  const newMemberEligible = signupBonusState.active
    && !currentAccount.signupBonusPaid
    && Number.isFinite(createdMs)
    && createdMs >= signupBonusState.startMs
    && createdMs <= signupBonusState.endMs
  const newBoosterEligible = boosterSignupBonusState.active
    && !currentAccount.boosterSignupBonusPaid
    && Number.isFinite(createdMs)
    && createdMs >= boosterSignupBonusState.startMs
    && createdMs <= boosterSignupBonusState.endMs
  const currentBanks = accountBanks(currentAccount)
  const platformBanks = settingsBanks(info)
  const result = {
    actor: {
      id: actor.id, name: currentAccount.name, slug: currentAccount.slug, role: actor.admin ? 'admin' : currentAccount.role,
      bio: currentAccount.bio, available: currentAccount.available, held: currentAccount.held,
      kyc: currentAccount.kyc, referralCode: currentAccount.referralCode,
      bank: currentBanks[0] || currentAccount.bank || '',
      banks: currentBanks,
      phone: currentAccount.phone, whatsapp: currentAccount.whatsapp, telegram: currentAccount.telegram,
      depositFeeBps: currentAccount.depositFeeBps, withdrawalFeeBps: currentAccount.withdrawalFeeBps,
      merchantMinDeposit: currentAccount.merchantMinDeposit || 10000,
      merchantMinWithdrawal: currentAccount.merchantMinWithdrawal || 10000,
      lastAlertId, advertised: currentAccount.advertised,
      merchantAdCreated: currentAccount.merchantAdCreated ?? (currentAccount.advertised || !!currentAccount.bio?.trim()),
      online: isAccountOnline(currentAccount),
      lastSeenAt: currentAccount.lastSeenAt || null,
      lastActiveAt: currentAccount.lastActiveAt || null,
      roleUpdatedAt: currentAccount.roleUpdatedAt || null,
      activeBuyerOrders,
      activeBoosterOrders,
      signupBonusPaid: !!currentAccount.signupBonusPaid,
      signupBonusAmount: currentAccount.signupBonusAmount || 0,
      signupBonusEligible: newMemberEligible,
      boosterSignupBonusPaid: !!currentAccount.boosterSignupBonusPaid,
      boosterSignupBonusAmount: currentAccount.boosterSignupBonusAmount || 0,
      boosterSignupBonusEligible: newBoosterEligible,
    },
    verification: {
      identity: actor.admin ? null : {
        fullName: currentAccount.kycFullName || '',
        allowNameChange: currentAccount.kyc === 'unverified' && !!currentAccount.kycDocument && !!currentAccount.kycReviewerId,
        address: currentAccount.kycAddress || '',
        postalCode: currentAccount.kycPostalCode || '',
        nik: currentAccount.kycNik || '',
      },
      hasDocument: !!currentAccount.kycDocument,
      reason: currentAccount.kycRejection || null,
      requests: verificationRequests,
    },
    info: {
      feeBps: info.feeBps, referralBps: info.referralBps, cashEnabled: info.cashEnabled,
      merchantMinDeposit: info.merchantMinDeposit || 10000, roleSwitchDays: info.roleSwitchDays ?? 1,
      bank: actor.admin ? (platformBanks[0] || info.bank) : undefined,
      banks: actor.admin ? platformBanks : undefined,
      adminPhone: actor.admin ? (info.adminPhone || '') : undefined,
      adminWhatsapp: actor.admin ? (info.adminWhatsapp || '') : undefined,
      adminTelegram: actor.admin ? (info.adminTelegram || '') : undefined,
      adminEmail: actor.admin ? (info.adminEmail || '') : undefined,
      socialFacebook: actor.admin ? (info.socialFacebook || '') : undefined,
      socialYoutube: actor.admin ? (info.socialYoutube || '') : undefined,
      socialX: actor.admin ? (info.socialX || '') : undefined,
      socialTiktok: actor.admin ? (info.socialTiktok || '') : undefined,
      socialTelegram: actor.admin ? (info.socialTelegram || '') : undefined,
      adminContact,
      signupBonus: actor.admin
        ? {
            enabled: signupBonusState.enabled,
            active: signupBonusState.active,
            status: signupBonusState.status,
            amount: signupBonusState.amount,
            startDate: signupBonusState.startDate,
            endDate: signupBonusState.endDate,
            signupBonusCount: promoStats.signupBonusCount,
            signupBonusTotal: promoStats.signupBonusTotal,
          }
        : {
            active: signupBonusState.active,
            amount: signupBonusState.active ? signupBonusState.amount : 0,
            startDate: signupBonusState.active ? signupBonusState.startDate : '',
            endDate: signupBonusState.active ? signupBonusState.endDate : '',
          },
      boosterSignupBonus: actor.admin
        ? {
            enabled: boosterSignupBonusState.enabled,
            active: boosterSignupBonusState.active,
            status: boosterSignupBonusState.status,
            amount: boosterSignupBonusState.amount,
            recipientLimit: info.boosterSignupBonusRecipientLimit ?? 0,
            startDate: boosterSignupBonusState.startDate,
            endDate: boosterSignupBonusState.endDate,
            boosterSignupBonusCount: promoStats.boosterSignupBonusCount,
            boosterSignupBonusTotal: promoStats.boosterSignupBonusTotal,
          }
        : {
            active: boosterSignupBonusState.active,
            amount: boosterSignupBonusState.active ? boosterSignupBonusState.amount : 0,
            startDate: boosterSignupBonusState.active ? boosterSignupBonusState.startDate : '',
            endDate: boosterSignupBonusState.active ? boosterSignupBonusState.endDate : '',
          },
      adPromo: {
        enabled: !!info.adPromoEnabled,
        available: !!info.adPromoEnabled && (info.adPromoPrice || 0) > 0 && (info.adPromoDurationHours || 0) >= 1,
        price: info.adPromoPrice ?? 10000,
        durationHours: info.adPromoDurationHours ?? 24,
        ...(actor.admin ? { count: promoStats.adPromoCount, revenue: promoStats.adPromoRevenue } : {}),
      },
      promo: info.promo,
      customDomain: info.customDomain || '',
      customAuthDomain: info.customAuthDomain || '',
      androidPackageName: actor.admin ? (info.androidPackageName || 'id.jokihub.app') : undefined,
      androidSha256: actor.admin ? (info.androidSha256 || '') : undefined,
    },
    deals: deals.map(deal => ({
      id: deal.id, title: deal.title, kind: deal.kind, listingType: deal.listingType || 'joki',
      status: deal.status, amount: deal.amount, fee: deal.fee,
      updated: deal.updatedAt, expiresAt: dealExpiresAt(deal), durationHours: deal.durationHours || null, workDeadline: deal.workDeadline || null,
      canCancel: dealActions(deal, actor).includes('cancel'),
      direction: deal.requesterId === actor.id ? 'out' : deal.partnerId === actor.id ? 'in' : 'all',
    })),
    alerts,
    unreadAlerts: alerts.filter(item => item.id > lastAlertId).length,
    help: helpRows,
    ownListings: ownListings.map(item => ({
      ...item,
      hasBanner: !!item.bannerType,
      bannerUrl: item.bannerType ? `/api/listings/${item.id}/banner?v=${encodeURIComponent(item.bannerUpdatedAt || item.createdAt)}` : null,
    })),
    referrals,
    referralCount: invited.count,
    invitedUsers: invited.items,
    topReferrers,
    merchants: merchantList, people, financial,
  }
  dashboardCache.set(actor.id, { data: result, expiresAt: Date.now() + 90_000 })
  return result
}

async function dealDetails(actor: Actor, dealId: string, page: string | null) {
  await sweepExpiredPending()
  const deal = await getDeal(dealId, actor)
  const beforeIso = page && Number.isFinite(new Date(page).getTime()) ? new Date(page).toISOString() : null
  const sqlOrder = isSqlConfigured() && deal.kind === 'order'
  const getMessages = async () => {
    if (sqlOrder) return getOrderMessagesSql(deal.id, beforeIso ? new Date(beforeIso) : null)
    try {
      let msgQuery = firestore.collection('messages').where('transactionId', '==', deal.id)
      if (beforeIso) msgQuery = msgQuery.where('createdAt', '<', beforeIso)
      const snap = await msgQuery.orderBy('createdAt', 'desc').limit(150).get()
      return snap.docs.map(d => d.data())
    } catch (error) {
      if (!isMissingIndexError(error)) throw error
      const snap = await firestore.collection('messages').where('transactionId', '==', deal.id).get()
      return snap.docs
        .map(d => d.data())
        .filter(m => !beforeIso || (m.createdAt as string) < beforeIso)
        .sort((a, b) => (b.createdAt as string).localeCompare(a.createdAt as string))
        .slice(0, 150)
    }
  }
  const isMerchantPlatformDeal = deal.kind === 'merchant_deposit' || deal.kind === 'merchant_withdrawal'
  const isCustomerDeposit = deal.kind === 'deposit' && !!deal.partnerId
  const isCashDeal = ['deposit', 'withdrawal', 'merchant_deposit', 'merchant_withdrawal'].includes(deal.kind)
  const canSeeVerifiedName = actor.admin || actor.id === deal.requesterId || actor.id === deal.partnerId
  const accountHolderId = deal.kind === 'deposit' ? deal.partnerId : deal.requesterId
  const [msgDocs, reviewData, adminContact, merchantPartnerSnap, accountHolderSnap] = await Promise.all([
    getMessages(),
    sqlOrder
      ? getOrderReviewSql(deal.id)
      : firestore.collection('reviews').doc(deal.id).get().then(snap => snap.exists ? snap.data() : null),
    isMerchantPlatformDeal ? configuration().then(resolveAdminContact) : Promise.resolve(undefined),
    isCustomerDeposit ? firestore.collection('accounts').doc(deal.partnerId!).get().catch(() => null) : Promise.resolve(null),
    isCashDeal && canSeeVerifiedName && !isCustomerDeposit && accountHolderId
      ? firestore.collection('accounts').doc(accountHolderId).get().catch(() => null)
      : Promise.resolve(null),
  ])
  const thread = msgDocs.map(m => ({ id: m.id, authorId: m.authorId, author: m.authorName || 'Pengguna', body: m.body, created: m.createdAt })).reverse()
  const review = reviewData ? { rating: reviewData.rating, body: reviewData.body } : null
  const { bank, banks, phone, proofDigest, bankReference, key, proofType, ...safe } = deal
  const canSeePayment = actor.admin || !staff(actor)
  const actions = dealActions(deal, actor).filter(action => action !== 'review' || !review)
  const canSend = !['completed', 'cancelled'].includes(deal.status) && (!staff(actor) || deal.status === 'disputed' || deal.operatorId === actor.id)
  const merchantPartner = merchantPartnerSnap?.data() as Account | undefined
  const accountHolder = (isCustomerDeposit ? merchantPartnerSnap?.data() : accountHolderSnap?.data()) as Account | undefined
  const accountHolderName = isCashDeal && canSeeVerifiedName && accountHolder?.kyc === 'approved'
    ? accountHolder.kycFullName?.trim() || ''
    : ''
  const merchantContact = merchantPartner && canSeePayment ? {
    name: merchantPartner.name,
    phone: merchantPartner.phone || '',
    whatsapp: merchantPartner.whatsapp || '',
    telegram: merchantPartner.telegram || '',
    online: isAccountOnline(merchantPartner),
  } : undefined
  const resolvedBanks = Array.isArray(banks) && banks.length
    ? banks
    : (merchantPartner && deal.kind === 'deposit' ? accountBanks(merchantPartner) : (bank ? [bank] : []))
  const revealBank = canSeePayment && (deal.status !== 'pending' || (actor.admin && deal.kind !== 'order'))
  return {
    ...safe, expiresAt: dealExpiresAt(deal),
    detail: deal.kind === 'order' || canSeePayment ? safe.detail : '',
    bank: revealBank ? (resolvedBanks[0] || bank || '') : '',
    banks: revealBank ? resolvedBanks : [],
    phone: canSeePayment ? phone : '', bankReference: canSeePayment ? bankReference : null,
    proof: canSeePayment && !!proofType, actions, thread, review, canSend,
    canPay: actor.id === payerFor(deal) && deal.status === 'active',
    accountHolderName,
    adminContact,
    merchantContact,
  }
}

function normalizeTelegram(raw: unknown) {
  const cleaned = text(raw, 64).replace(/^https?:\/\/t\.me\//i, '').replace(/^@/, '').trim()
  if (!cleaned) return ''
  ensure(/^[a-zA-Z0-9_]{3,32}$/.test(cleaned), 'Username Telegram tidak valid (3–32 karakter huruf, angka, atau garis bawah).')
  return cleaned
}

function normalizeSocialUrl(raw: unknown, label: string, domains: string[]) {
  const value = text(raw ?? '', 255).trim()
  if (!value) return ''
  let url: URL
  try { url = new URL(value) } catch { throw new Problem(`URL ${label} tidak valid.`) }
  ensure(url.protocol === 'https:' && !url.username && !url.password, `URL ${label} harus menggunakan HTTPS.`)
  ensure(domains.some(domain => url.hostname === domain || url.hostname.endsWith(`.${domain}`)), `URL ${label} harus berasal dari platform yang sesuai.`)
  return url.href
}

function formatRoleCooldown(ms: number) {
  const mins = Math.max(1, Math.ceil(ms / 60_000))
  const days = Math.floor(mins / 1440)
  const hours = Math.floor((mins % 1440) / 60)
  const remMins = mins % 60
  if (days > 0) return hours > 0 ? `${days} hari ${hours} jam` : `${days} hari`
  if (hours > 0) return remMins > 0 ? `${hours} jam ${remMins} menit` : `${hours} jam`
  return `${mins} menit`
}

async function profile(actor: Actor, data: Record<string, unknown>, authUserId?: string) {
  let displayNameChanged = false
  let displayNameChangedAt: Date | string | null = null
  let sqlProfilePatch: Partial<typeof sqlAccounts.$inferInsert> = {}
  let boosterBonusAmountForSql = 0
  let memberBonusAmountForSql = 0
  const saveProfile = () => locked(async tx => {
    const [current, settings] = await Promise.all([fresh(tx, actor), configuration(tx)])
    const allowedRoles = ['user', 'booster', 'merchant'] as const
    const requestedRole = typeof data.role === 'string' && allowedRoles.includes(data.role as typeof allowedRoles[number])
      ? (data.role as Account['role'])
      : current.role
    const roleChanged = !staff(current) && requestedRole !== current.role
    const role = roleChanged ? requestedRole : current.role
    const nowIso = new Date().toISOString()
    let boosterBonusPatch: Record<string, unknown> = {}
    let memberBonusPatch: Record<string, unknown> = {}
    let boosterBonusAmount = 0
    let memberBonusAmount = 0
    let boosterBonusMessage = ''
    const memberBonusState = getSignupBonusState(settings)
    const createdMs = current.createdAt ? new Date(current.createdAt).getTime() : 0
    const createdDuringMemberPromo = Number.isFinite(createdMs) && createdMs >= memberBonusState.startMs && createdMs <= memberBonusState.endMs
    if (!staff(current) && memberBonusState.active && memberBonusState.amount > 0 && createdDuringMemberPromo && !current.signupBonusPaid) {
      memberBonusAmount = memberBonusState.amount
      memberBonusPatch = recordSignupBonus(tx, current, memberBonusAmount, nowIso, 'member')
    }
    if (roleChanged && role === 'booster' && !current.boosterSignupBonusPaid) {
      const boosterBonusState = getSignupBonusState({
        signupBonusEnabled: settings.boosterSignupBonusEnabled,
        signupBonusAmount: settings.boosterSignupBonusAmount,
        signupBonusStartDate: settings.boosterSignupBonusStartDate,
        signupBonusEndDate: settings.boosterSignupBonusEndDate,
      })
      const createdMs = current.createdAt ? new Date(current.createdAt).getTime() : 0
      const createdDuringPromo = Number.isFinite(createdMs) && createdMs >= boosterBonusState.startMs && createdMs <= boosterBonusState.endMs
      if (boosterBonusState.active && boosterBonusState.amount > 0 && createdDuringPromo) {
        const hasCapacity = await hasSignupBonusCapacity(tx, 'booster', settings.boosterSignupBonusRecipientLimit ?? 0)
        const nikId = current.kycNik ? createHash('sha256').update(current.kycNik).digest('hex') : ''
        const nikRef = current.kycNik ? firestore.collection('boosterSignupBonusNiks').doc(nikId) : null
        const nikSnap = nikRef && hasCapacity ? await tx.get(nikRef) : null
        if (hasCapacity && !nikSnap?.exists) {
          boosterBonusAmount = boosterBonusState.amount
          boosterBonusMessage = ` Bonus pendaftaran penjoki sebesar Rp${new Intl.NumberFormat('id-ID').format(boosterBonusState.amount)} juga masuk ke saldo Anda.`
        }
      }
    }

    if (roleChanged) {
      const cooldownDays = settings.roleSwitchDays ?? 1
      if (cooldownDays > 0 && current.roleUpdatedAt) {
        const lastMs = new Date(current.roleUpdatedAt).getTime()
        if (Number.isFinite(lastMs)) {
          const remainingMs = lastMs + cooldownDays * 86_400_000 - Date.now()
          ensure(
            remainingMs <= 0,
            `Peran baru dapat diubah kembali dalam ${formatRoleCooldown(remainingMs)} (durasi minimal ${cooldownDays} hari diatur admin).`,
            409,
          )
        }
      }
      const activeStatuses = ['pending', 'active', 'confirmation', 'disputed']
      const hasOpenDeals = async (field: 'requesterId' | 'partnerId') => {
        try {
          const snap = await tx.get(
            firestore.collection('transactions').where(field, '==', current.id).where('status', 'in', activeStatuses).limit(1),
          )
          return !snap.empty
        } catch (error) {
          if (!isMissingIndexError(error)) throw error
          const snap = await tx.get(firestore.collection('transactions').where(field, '==', current.id))
          return snap.docs.some(d => activeStatuses.includes(String(d.data().status)))
        }
      }
      const [openReq, openPart] = await Promise.all([hasOpenDeals('requesterId'), hasOpenDeals('partnerId')])
      ensure(!openReq && !openPart, 'Selesaikan atau batalkan semua transaksi aktif terlebih dahulu sebelum mengganti peran.', 409)
    }

    let listingsToDeactivate: FirebaseFirestore.DocumentReference[] = []
    if (roleChanged) {
      const ownSnap = await tx.get(firestore.collection('listings').where('sellerId', '==', current.id))
      listingsToDeactivate = ownSnap.docs.filter(d => {
        const l = d.data() as Listing
        if (!l.active) return false
        return l.listingType === 'other' ? !['booster', 'merchant'].includes(role) : role !== 'booster'
      }).map(d => d.ref)
    }

    const name = text(data.name, 65, 2)
    if (name !== current.name && !actor.admin) {
      const changedAt = displayNameChangedAt ? new Date(displayNameChangedAt).getTime() : 0
      ensure(
        !displayNameChangedAt || (Number.isFinite(changedAt) && Date.now() - changedAt >= 30 * 86_400_000),
        'Nama panggilan hanya dapat diubah satu kali setiap 30 hari.',
        409,
      )
      displayNameChanged = true
    }
    const slug = slugify(text(data.slug, 80, 3))
    ensure(slug.length >= 3, 'URL profil minimal 3 karakter.')

    const slugRef = firestore.collection('slugs').doc(slug)
    const slugSnap = await tx.get(slugRef)
    ensure(!slugSnap.exists || slugSnap.data()?.accountId === current.id, 'URL profil sudah digunakan pengguna lain.', 409)
    if (boosterBonusAmount > 0) {
      const balanceAfterMemberBonus = memberBonusAmount > 0
        ? { ...current, available: current.available + memberBonusAmount }
        : current
      boosterBonusPatch = recordSignupBonus(tx, balanceAfterMemberBonus, boosterBonusAmount, nowIso, 'booster')
    }

    const { bank, banks } = normalizeBanks(data.banks, data.bank)
    const phone = text(data.phone, 24)
    const whatsapp = text(data.whatsapp, 24)
    const telegram = normalizeTelegram(data.telegram)
    ensure(/^\+?[\d -]{8,23}$/.test(phone), 'Nomor HP wajib diisi dengan format yang valid.')
    ensure(/^\+?[\d -]{8,23}$/.test(whatsapp), 'Nomor WhatsApp wajib diisi dengan format yang valid.')
    const depositFeeBps = role === 'merchant' ? integer(data.depositFeeBps ?? 0, 5000, 0) : 0
    const withdrawalFeeBps = role === 'merchant' ? integer(data.withdrawalFeeBps ?? 0, 5000, 0) : 0
    const merchantMinDeposit = role === 'merchant' ? integer(data.merchantMinDeposit ?? 10000, 100_000_000, 10000) : 10000
    const merchantMinWithdrawal = role === 'merchant' ? integer(data.merchantMinWithdrawal ?? 10000, 100_000_000, 10000) : 10000
    const advertised = role === 'merchant' && data.advertised === true
    if (advertised) ensure(current.kyc === 'approved' && banks.length >= 1, 'Verifikasi identitas dan isi minimal 1 rekening bank sebelum menampilkan iklan merchant.')

    if (current.slug !== slug) {
      tx.delete(firestore.collection('slugs').doc(current.slug))
      tx.set(slugRef, { accountId: current.id })
    }
    for (const listingRef of listingsToDeactivate) {
      tx.update(listingRef, { active: false })
    }
    const roleUpdatedAt = roleChanged ? nowIso : (current.roleUpdatedAt || null)
    const bio = text(data.bio, 1100)
    const merchantAdCreated = role === 'merchant' ? (advertised || !!current.merchantAdCreated || !!bio.trim()) : false
    tx.set(firestore.collection('accounts').doc(actor.id), {
      name, slug, role, roleUpdatedAt, bio,
      bank, banks, phone, whatsapp, telegram,
      depositFeeBps, withdrawalFeeBps, merchantMinDeposit, merchantMinWithdrawal, advertised,
      merchantAdCreated,
      lastActiveAt: nowIso,
      ...memberBonusPatch,
      ...boosterBonusPatch,
    }, { merge: true })
    memberBonusAmountForSql = memberBonusAmount
    boosterBonusAmountForSql = boosterBonusAmount
    sqlProfilePatch = {
      name, slug, role, roleUpdatedAt: roleUpdatedAt ? new Date(roleUpdatedAt) : null, bio,
      bank, banks, phone, whatsapp, telegram,
      depositFeeBps, withdrawalFeeBps, merchantMinDeposit, merchantMinWithdrawal,
      advertised, merchantAdCreated, lastActiveAt: new Date(nowIso),
      ...(memberBonusAmount > 0 ? {
        available: current.available + memberBonusAmount + boosterBonusAmount,
        signupBonusPaid: true,
        signupBonusAmount: memberBonusAmount,
        signupBonusPaidAt: new Date(nowIso),
      } : {}),
      ...(boosterBonusAmount > 0 ? {
        available: current.available + memberBonusAmount + boosterBonusAmount,
        boosterSignupBonusPaid: true,
        boosterSignupBonusAmount: boosterBonusAmount,
        boosterSignupBonusPaidAt: new Date(nowIso),
      } : {}),
    }
    if (actor.admin) {
      const socialFacebook = normalizeSocialUrl(data.socialFacebook, 'Facebook', ['facebook.com'])
      const socialYoutube = normalizeSocialUrl(data.socialYoutube, 'YouTube', ['youtube.com', 'youtu.be'])
      const socialX = normalizeSocialUrl(data.socialX, 'X', ['x.com', 'twitter.com'])
      const socialTiktok = normalizeSocialUrl(data.socialTiktok, 'TikTok', ['tiktok.com'])
      const socialTelegram = normalizeSocialUrl(data.socialTelegram, 'Telegram', ['t.me', 'telegram.me'])
      tx.set(firestore.collection('settings').doc('market'), {
        ...settings, socialFacebook, socialYoutube, socialX, socialTiktok, socialTelegram,
      })
    }
    const roleLabels: Record<string, string> = { user: 'Pemain', booster: 'Penjoki', merchant: 'Merchant' }
    const memberBonusMessage = memberBonusAmount > 0
      ? ` Bonus pendaftaran member sebesar Rp${new Intl.NumberFormat('id-ID').format(memberBonusAmount)} juga masuk ke saldo Anda.`
      : ''
    announce(tx, [actor.id], 'account', roleChanged
      ? `Peran akun diubah menjadi ${roleLabels[role] || role}.${memberBonusMessage}${boosterBonusMessage}`
      : memberBonusAmount > 0 ? memberBonusMessage.trim() : 'Profil akun diperbarui.')
  })
  if (actor.admin) {
    await saveProfile()
    if (isSqlConfigured()) {
      await db.update(sqlAccounts).set(sqlProfilePatch).where(eq(sqlAccounts.id, actor.id))
    }
  } else {
    ensure(isSqlConfigured(), 'Layanan keamanan akun sedang tidak tersedia.', 503)
    const policyUserId = authUserId || actor.id
    await db.transaction(async policyTx => {
      await policyTx.execute(sql`
        INSERT INTO public.account_security_policy (user_id, updated_at)
        VALUES (${policyUserId}, now())
        ON CONFLICT (user_id) DO NOTHING
      `)
      const policyResult = await policyTx.execute(sql`
        SELECT display_name_changed_at
        FROM public.account_security_policy
        WHERE user_id = ${policyUserId}
        FOR UPDATE
      `)
      displayNameChangedAt = (policyResult.rows[0] as { display_name_changed_at?: Date | string | null } | undefined)?.display_name_changed_at ?? null
      await saveProfile()
      await policyTx.update(sqlAccounts).set(sqlProfilePatch).where(eq(sqlAccounts.id, actor.id))
      if (memberBonusAmountForSql > 0 || boosterBonusAmountForSql > 0) {
        const createdAt = new Date()
        const entries = []
        if (memberBonusAmountForSql > 0) {
          entries.push(
            { id: randomUUID(), transactionId: null, accountId: actor.id, event: 'signup_bonus', available: memberBonusAmountForSql, held: 0, createdAt },
            { id: randomUUID(), transactionId: null, accountId: null, event: 'signup_bonus_promo', available: -memberBonusAmountForSql, held: 0, createdAt },
          )
        }
        if (boosterBonusAmountForSql > 0) {
          entries.push(
            { id: randomUUID(), transactionId: null, accountId: actor.id, event: 'booster_signup_bonus', available: boosterBonusAmountForSql, held: 0, createdAt },
            { id: randomUUID(), transactionId: null, accountId: null, event: 'booster_signup_bonus_promo', available: -boosterBonusAmountForSql, held: 0, createdAt },
          )
        }
        await policyTx.insert(sqlLedger).values(entries)
      }
      if (displayNameChanged) {
        await policyTx.execute(sql`
          UPDATE public.account_security_policy
          SET display_name_changed_at = now(), updated_at = now()
          WHERE user_id = ${policyUserId}
        `)
      }
    })
  }
  invalidateOnboardCache(actor.id)
  actorCache.delete(actor.id)
  invalidateCatalogCache()
  if (actor.admin) invalidateConfigCache()
  merchantsCache = null
  expireDashboardCache(actor.admin ? undefined : actor.id)
  topReferrersCache = null
}

async function merchantAdAction(actor: Actor, data: Record<string, unknown>) {
  const action = text(data.action, 20, 2)
  ensure(['show', 'hide', 'delete', 'save'].includes(action), 'Aksi iklan merchant tidak valid.')
  await locked(async tx => {
    const current = await fresh(tx, actor)
    ensure(!staff(current) && current.role === 'merchant', 'Hanya merchant yang dapat mengelola iklan merchant.', 403)
    const nowIso = new Date().toISOString()
    const ref = firestore.collection('accounts').doc(actor.id)
    const existingBanks = accountBanks(current)

    if (action === 'show') {
      ensure(current.kyc === 'approved' && existingBanks.length >= 1 && /^\+?[\d -]{8,23}$/.test(current.phone || '') && /^\+?[\d -]{8,23}$/.test(current.whatsapp || ''), 'Verifikasi identitas dan lengkapi rekening bank, No. HP, serta WhatsApp di Profil sebelum menampilkan iklan.')
      tx.update(ref, { advertised: true, merchantAdCreated: true, lastActiveAt: nowIso })
      announce(tx, [actor.id], 'account', 'Iklan merchant sekarang ditampilkan.')
      return
    }
    if (action === 'hide') {
      tx.update(ref, { advertised: false, merchantAdCreated: true, lastActiveAt: nowIso })
      announce(tx, [actor.id], 'account', 'Iklan merchant disembunyikan.')
      return
    }
    if (action === 'delete') {
      tx.update(ref, {
        advertised: false,
        merchantAdCreated: false,
        bio: '',
        depositFeeBps: 0,
        withdrawalFeeBps: 0,
        merchantMinDeposit: 10000,
        merchantMinWithdrawal: 10000,
        lastActiveAt: nowIso,
      })
      announce(tx, [actor.id], 'account', 'Iklan merchant dihapus.')
      return
    }
    const bio = text(data.bio, 1100)
    const hasBankPayload = data.banks !== undefined || data.bank !== undefined
    const { bank, banks } = hasBankPayload ? normalizeBanks(data.banks, data.bank) : { bank: existingBanks[0] || '', banks: existingBanks }
    const depositFeeBps = integer(data.depositFeeBps ?? 0, 5000, 0)
    const withdrawalFeeBps = integer(data.withdrawalFeeBps ?? 0, 5000, 0)
    const merchantMinDeposit = integer(data.merchantMinDeposit ?? 10000, 100_000_000, 10000)
    const merchantMinWithdrawal = integer(data.merchantMinWithdrawal ?? 10000, 100_000_000, 10000)
    const advertised = data.advertised === true
    if (advertised) {
      ensure(current.kyc === 'approved' && banks.length >= 1 && /^\+?[\d -]{8,23}$/.test(current.phone || '') && /^\+?[\d -]{8,23}$/.test(current.whatsapp || ''), 'Verifikasi identitas, lengkapi No. HP & WhatsApp di Profil, dan isi minimal 1 rekening bank sebelum menampilkan iklan.')
    }
    tx.update(ref, {
      bio, bank, banks,
      depositFeeBps, withdrawalFeeBps, merchantMinDeposit, merchantMinWithdrawal,
      advertised, merchantAdCreated: true, lastActiveAt: nowIso,
    })
    announce(tx, [actor.id], 'account', advertised ? 'Iklan merchant disimpan dan ditampilkan.' : 'Iklan merchant disimpan.')
  })
  if (isSqlConfigured()) {
    const snapshot = await firestore.collection('accounts').doc(actor.id).get()
    const updatedAccount = snapshot.data() as Account | undefined
    if (updatedAccount) {
      await db.update(sqlAccounts).set({
        bio: updatedAccount.bio,
        bank: updatedAccount.bank,
        banks: updatedAccount.banks || [],
        depositFeeBps: updatedAccount.depositFeeBps || 0,
        withdrawalFeeBps: updatedAccount.withdrawalFeeBps || 0,
        merchantMinDeposit: updatedAccount.merchantMinDeposit || 10000,
        merchantMinWithdrawal: updatedAccount.merchantMinWithdrawal || 10000,
        advertised: updatedAccount.advertised,
        merchantAdCreated: updatedAccount.merchantAdCreated || false,
        lastActiveAt: updatedAccount.lastActiveAt ? new Date(updatedAccount.lastActiveAt) : new Date(),
      }).where(eq(sqlAccounts.id, actor.id))
    }
  }
  invalidateOnboardCache(actor.id)
  merchantsCache = null
  expireDashboardCache(actor.id)
}

async function updatePresence(actor: Actor, data: Record<string, unknown>) {
  const status = text(data.status, 16, 1)
  ensure(['ping', 'offline', 'logout'].includes(status), 'Status kehadiran tidak valid.')
  const now = Date.now()
  if (status === 'ping') {
    const last = lastPresenceWrite.get(actor.id) || 0
    if (now - last < PRESENCE_WRITE_THROTTLE_MS) return
  }
  const nowIso = new Date(now).toISOString()
  const patch = status === 'ping'
    ? { lastSeenAt: nowIso, lastActiveAt: nowIso }
    : { lastSeenAt: '' }
  try {
    await firestore.collection('accounts').doc(actor.id).update(patch)
    if (status === 'ping') lastPresenceWrite.set(actor.id, now)
    else lastPresenceWrite.delete(actor.id)
  } catch (error) {
    if (isFirestoreQuotaError(error) || isFirestoreSetupError(error)) return
    throw error
  }
}

async function markNotificationsRead(actor: Actor) {
  const alerts = await getActivityForActor(actor)
  const latestId = alerts.reduce((latest, item) => Math.max(latest, item.id), 0)
  const targetId = Math.max(latestId, actor.lastAlertId || 0)
  if (isSqlConfigured()) {
    await db.update(sqlAccounts)
      .set({ lastAlertId: sql`GREATEST(${sqlAccounts.lastAlertId}, ${targetId})` })
      .where(eq(sqlAccounts.id, actor.id))
      .returning({ id: sqlAccounts.id })
  }

  await firestore.collection('accounts').doc(actor.id).set({ lastAlertId: targetId }, { merge: true })
  invalidateOnboardCache(actor.id)
  actorCache.delete(actor.id)
}

async function requestIdentityUpdateRelational(actor: Actor, accountId: string) {
  const message = 'Admin meminta Anda memperbarui data dan mengirim ulang dokumen identitas. Buka menu Verifikasi Identitas untuk melanjutkan.'
  await db.transaction(async tx => {
    const [admin] = await tx.select().from(sqlAccounts).where(eq(sqlAccounts.id, actor.id)).for('update').limit(1)
    ensure(admin && actor.admin, 'Akses khusus admin.', 403)
    const [target] = await tx.select().from(sqlAccounts).where(eq(sqlAccounts.id, accountId)).for('update').limit(1)
    ensure(target && target.id !== admin.id, 'Akun tujuan tidak ditemukan atau merupakan akun Anda.', 404)
    ensure(['user', 'booster', 'merchant'].includes(target.role) && target.kyc === 'approved' && !!target.kycDocument, 'Hanya akun yang sudah terverifikasi yang dapat diminta memperbarui identitas.', 409)
    const now = new Date()
    await tx.update(sqlAccounts).set({ kyc: 'unverified', kycUpdated: now, kycReviewerId: admin.id, kycRejection: null }).where(eq(sqlAccounts.id, target.id))
    for (const recipientId of [target.id, admin.id]) {
      await tx.insert(sqlActivity).values({
        id: String(Date.now() * 1000 + randomInt(0, 1000)),
        accountId: recipientId,
        transactionId: null,
        kind: 'moderation',
        label: message,
        createdAt: now,
      })
    }
  })
  invalidateOnboardCache(accountId)
  merchantsCache = null
  adminExtrasCache = null
  expireDashboardCache()
}

function deletedAccountPatch(account: Account, deletedAt: string) {
  const suffix = createHash('sha256').update(account.id).digest('hex').slice(0, 24)
  return {
    email: `deleted+${suffix}@deleted.jokihub.invalid`,
    name: 'Akun dihapus',
    slug: `akun-dihapus-${suffix}`,
    bio: '',
    suspended: true,
    kyc: 'unverified',
    kycUpdated: null,
    kycFullName: null,
    kycAddress: null,
    kycPostalCode: null,
    kycNik: null,
    kycDocument: null,
    kycDocumentType: null,
    kycRejection: null,
    kycReviewerId: null,
    referralCode: `deleted-${suffix}`,
    referredBy: null,
    bank: '',
    banks: [],
    phone: '',
    whatsapp: '',
    telegram: '',
    advertised: false,
    merchantAdCreated: false,
    metadata: { deletedAt },
  }
}

async function purgeIdentityArtifacts(account: Account) {
  try {
    const tasks: Promise<unknown>[] = []
    if (account.kycDocument) {
      tasks.push(bucket().file(`identity-documents/${account.kycDocument}`).delete({ ignoreNotFound: true }))
      tasks.push(bucket().file(`identity-documents-preview/${account.kycDocument}`).delete({ ignoreNotFound: true }))
    }
    if (account.kycNik) {
      tasks.push(firestore.collection('kycNiks').doc(account.kycNik).delete())
      tasks.push(firestore.collection('signupBonusNiks').doc(account.kycNik).delete())
      tasks.push(firestore.collection('boosterSignupBonusNiks').doc(createHash('sha256').update(account.kycNik).digest('hex')).delete())
    }
    await Promise.all(tasks)
  } catch {
    throw new Problem('Data identitas akun belum dapat dibersihkan. Akun belum dihapus; silakan coba lagi.', 503)
  }
}

async function deleteAdminAccount(actor: Actor, targetId: string, confirmationEmail: string) {
  const target = await locked(async tx => {
    const current = await fresh(tx, actor)
    ensure(current.admin, 'Akses khusus admin.', 403)
    const snapshot = await tx.get(firestore.collection('accounts').doc(targetId))
    const account = snapshot.data() as (Account & { metadata?: Record<string, unknown> }) | undefined
    ensure(account && account.id !== current.id, 'Akun tujuan tidak ditemukan atau merupakan akun Anda.', 404)
    ensure(!account.metadata?.deletedAt, 'Akun ini sudah dihapus.', 409)
    ensure(!isConfiguredAdminEmail(account.email) && String(account.role) !== 'admin', 'Akun admin utama tidak dapat dihapus.', 403)
    ensure(confirmationEmail === account.email.trim().toLowerCase(), 'Email konfirmasi tidak cocok dengan akun.', 400)
    ensure(Number(account.available || 0) === 0 && Number(account.held || 0) === 0, 'Akun hanya dapat dihapus setelah seluruh saldo tersedia dan tertahan menjadi nol.', 409)
    const [requested, partnered] = await Promise.all([
      tx.get(firestore.collection('transactions').where('requesterId', '==', account.id).where('status', 'in', ACTIVE_ORDER_STATUSES).limit(1)),
      tx.get(firestore.collection('transactions').where('partnerId', '==', account.id).where('status', 'in', ACTIVE_ORDER_STATUSES).limit(1)),
    ])
    ensure(requested.empty && partnered.empty, 'Selesaikan atau batalkan transaksi aktif sebelum menghapus akun.', 409)
    return account
  })

  await purgeIdentityArtifacts(target)
  const deletedAt = new Date().toISOString()
  const patch = deletedAccountPatch(target, deletedAt)

  await db.transaction(async tx => {
    if (isSqlConfigured()) {
      const [stored] = await tx.select().from(sqlAccounts).where(eq(sqlAccounts.id, target.id)).for('update').limit(1)
      ensure(stored && Number(stored.available || 0) === 0 && Number(stored.held || 0) === 0, 'Saldo akun berubah. Muat ulang sebelum menghapus.', 409)
      const [activeTransaction] = await tx.select({ id: sqlTransactions.id }).from(sqlTransactions)
        .where(and(
          or(eq(sqlTransactions.requesterId, target.id), eq(sqlTransactions.partnerId, target.id)),
          inArray(sqlTransactions.status, [...ACTIVE_ORDER_STATUSES]),
        )).limit(1)
      ensure(!activeTransaction, 'Selesaikan atau batalkan transaksi aktif sebelum menghapus akun.', 409)
    }

    const authUsersByEmail = await tx.select({ id: authUsers.id }).from(authUsers)
      .where(eq(authUsers.email, target.email.trim().toLowerCase())).limit(2)
    ensure(authUsersByEmail.length === 1, 'Identitas login akun tidak dapat dipastikan; akun tidak dihapus.', 409)
    const authUser = authUsersByEmail[0]
    ensure(authUser, 'Identitas login akun tidak dapat dipastikan; akun tidak dihapus.', 409)
    const authUserId = authUser.id

    await tx.delete(authSessions).where(eq(authSessions.userId, authUserId))
    await tx.delete(authAccounts).where(eq(authAccounts.userId, authUserId))
    await tx.delete(sqlAccountSecurityPolicy).where(eq(sqlAccountSecurityPolicy.userId, authUserId))
    await tx.delete(authVerifications).where(or(
      eq(authVerifications.identifier, target.email.trim().toLowerCase()),
      eq(authVerifications.identifier, authUserId),
    ))
    await tx.delete(authUsers).where(eq(authUsers.id, authUserId))

    if (isSqlConfigured()) {
      await tx.update(sqlAccounts).set(patch).where(eq(sqlAccounts.id, target.id))
      await tx.update(sqlListings).set({ active: false }).where(eq(sqlListings.sellerId, target.id))
      await tx.delete(sqlLegacyUsers).where(inArray(sqlLegacyUsers.uid, [...new Set([target.id, authUserId])]))
    }
  })

  await locked(async tx => {
    const current = await fresh(tx, actor)
    ensure(current.admin, 'Akses khusus admin.', 403)
    const ref = firestore.collection('accounts').doc(target.id)
    const snapshot = await tx.get(ref)
    const account = snapshot.data() as (Account & { metadata?: Record<string, unknown> }) | undefined
    ensure(account && account.email.trim().toLowerCase() === target.email.trim().toLowerCase(), 'Akun berubah saat penghapusan diproses. Muat ulang dan coba lagi.', 409)
    const [requested, partnered, listingSnapshot] = await Promise.all([
      tx.get(firestore.collection('transactions').where('requesterId', '==', target.id).where('status', 'in', ACTIVE_ORDER_STATUSES).limit(1)),
      tx.get(firestore.collection('transactions').where('partnerId', '==', target.id).where('status', 'in', ACTIVE_ORDER_STATUSES).limit(1)),
      tx.get(firestore.collection('listings').where('sellerId', '==', target.id).limit(400)),
    ])
    ensure(requested.empty && partnered.empty, 'Selesaikan atau batalkan transaksi aktif sebelum menghapus akun.', 409)
    tx.update(ref, patch)
    if (account.slug) tx.delete(firestore.collection('slugs').doc(account.slug))
    for (const listing of listingSnapshot.docs) tx.update(listing.ref, { active: false })
  })

  invalidateOnboardCache(target.id)
  merchantsCache = null
  adminExtrasCache = null
  expireDashboardCache()
  invalidateCatalogCache()
}

async function moderation(actor: Actor, data: Record<string, unknown>) {
  if (data.action === 'delete_account') {
    const targetId = id(data.id)
    const confirmationEmail = text(data.confirmationEmail, 254, 5).toLowerCase()
    await deleteAdminAccount(actor, targetId, confirmationEmail)
    return
  }
  if (data.action === 'request_identity_update' && isSqlConfigured()) {
    await requestIdentityUpdateRelational(actor, id(data.id))
    return
  }
  const changedAccount = await locked(async tx => {
    const current = await fresh(tx, actor)
    ensure(current.admin, 'Akses khusus admin.', 403)
    const action = data.action
    let target: Account | undefined
    if (action === 'assistant') {
      const email = text(data.email, 254, 5).toLowerCase()
      const snap = await tx.get(firestore.collection('accounts').where('email', '==', email).limit(1))
      target = snap.docs[0]?.data() as Account | undefined
    } else {
      const snap = await tx.get(firestore.collection('accounts').doc(id(data.id)))
      target = snap.data() as Account | undefined
    }
    ensure(target && target.id !== actor.id, 'Akun tujuan tidak ditemukan atau merupakan akun Anda.', 404)
    ensure(!isConfiguredAdminEmail(target.email) && String(target.role) !== 'admin', 'Admin utama tidak dapat diubah atau dihapus.', 403)
    let message = 'Peran akun diperbarui.'
    if (action === 'assistant' || action === 'remove_assistant') {
      ensure(action === 'assistant' ? target.role === 'user' && target.available === 0 && target.held === 0 : target.role === 'assistant', 'Hanya akun pemain tanpa saldo yang dapat dijadikan asisten.')
      const [reqOpen, partOpen] = await Promise.all([
        tx.get(firestore.collection('transactions').where('requesterId', '==', target.id).where('status', 'in', ['pending', 'active', 'confirmation', 'disputed']).limit(1)),
        tx.get(firestore.collection('transactions').where('partnerId', '==', target.id).where('status', 'in', ['pending', 'active', 'confirmation', 'disputed']).limit(1)),
      ])
      ensure(reqOpen.empty && partOpen.empty, 'Selesaikan transaksi akun ini terlebih dahulu.')
      tx.update(firestore.collection('accounts').doc(target.id), { role: action === 'assistant' ? 'assistant' : 'user' })
    } else if (action === 'request_identity_update') {
      ensure(['user', 'booster', 'merchant'].includes(target.role) && target.kyc === 'approved' && !!target.kycDocument, 'Hanya akun yang sudah terverifikasi yang dapat diminta memperbarui identitas.', 409)
      tx.update(firestore.collection('accounts').doc(target.id), {
        kyc: 'unverified',
        kycUpdated: new Date().toISOString(),
        kycReviewerId: current.id,
        kycRejection: null,
      })
      message = 'Admin meminta Anda memperbarui data dan mengirim ulang dokumen identitas. Buka menu Verifikasi Identitas untuk melanjutkan.'
    } else {
      throw new Problem('Aksi admin tidak valid.')
    }
    announce(tx, [target.id, current.id], 'moderation', message)
    return { id: target.id, role: String(target.role), email: target.email }
  })
  invalidateOnboardCache(changedAccount.id)
  merchantsCache = null
  adminExtrasCache = null
  expireDashboardCache()
}

const accountRoles = ['user', 'booster', 'merchant', 'assistant', 'admin']

const matchesAdminRoleFilter = (account: { role?: unknown; email?: unknown }, role: string | null) =>
  !role || account.role === role || (role === 'admin' && isConfiguredAdminEmail(account.email))

type AdminAccountRow = {
  id: string
  name: string
  email: string
  role: string
  kyc: string
  hasDocument: boolean
  isAdmin: boolean
  suspended: boolean
  createdAt: string
}

const mapAdminAccountRow = (account: {
  id: string
  name?: string | null
  email?: string | null
  role?: string | null
  kyc?: string | null
  kycDocument?: string | null
  createdAt?: Date | string | null
}): AdminAccountRow => ({
  id: account.id,
  name: account.name || '',
  email: account.email || '',
  role: account.role || 'user',
  suspended: false,
  kyc: account.kyc || 'unverified',
  hasDocument: !!account.kycDocument,
  isAdmin: isConfiguredAdminEmail(account.email) || String(account.role) === 'admin',
  createdAt: account.createdAt instanceof Date ? account.createdAt.toISOString() : String(account.createdAt || ''),
})

async function listAdminAccountsByRole(actor: Actor, role: string | null) {
  ensure(actor.admin || (actor.role === 'admin' && role === 'admin'), 'Akses khusus admin.', 403)
  const adminEmail = configuredAdminEmail()
  const merged = new Map<string, AdminAccountRow>()

  const [fsSnap, fsAdminSnap] = await Promise.all([
    role ? firestore.collection('accounts').where('role', '==', role).limit(150).get().catch(() => null) : firestore.collection('accounts').limit(150).get().catch(() => null),
    role === 'admin' && adminEmail
      ? firestore.collection('accounts').where('email', '==', adminEmail).limit(5).get().catch(() => null)
      : Promise.resolve(null),
  ])
  for (const d of [...(fsSnap?.docs || []), ...(fsAdminSnap?.docs || [])]) {
    const data = d.data() as Account & { metadata?: Record<string, unknown> }
    if (data.id && !data.metadata?.deletedAt && matchesAdminRoleFilter(data, role)) {
      merged.set(data.id, mapAdminAccountRow(data))
    }
  }

  if (isSqlConfigured()) {
    try {
      const condition = role === 'admin' && adminEmail
        ? or(eq(sqlAccounts.role, 'admin'), eq(sqlAccounts.email, adminEmail))
        : role
          ? eq(sqlAccounts.role, role)
          : undefined
      const rows = await db.select({
        id: sqlAccounts.id,
        name: sqlAccounts.name,
        email: sqlAccounts.email,
        role: sqlAccounts.role,
        kyc: sqlAccounts.kyc,
        kycDocument: sqlAccounts.kycDocument,
        metadata: sqlAccounts.metadata,
        createdAt: sqlAccounts.createdAt,
      }).from(sqlAccounts)
        .where(condition)
        .orderBy(desc(sqlAccounts.createdAt))
        .limit(150)
      for (const account of rows) {
        if (!(account.metadata as Record<string, unknown> | null)?.deletedAt && matchesAdminRoleFilter(account, role)) {
          merged.set(account.id, mapAdminAccountRow(account))
        }
      }
    } catch (error) {
      console.error('SQL listAdminAccountsByRole warning:', error)
    }
  }

  return [...merged.values()]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 150)
    .map(({ createdAt: _createdAt, ...rest }) => rest)
}

async function searchAdminAccounts(actor: Actor, rawQuery: string | null, role: string | null) {
  ensure(actor.admin || (actor.role === 'admin' && role === 'admin'), 'Akses khusus admin.', 403)
  const query = text(rawQuery, 100, 2)
  const normalized = query.toLocaleLowerCase('id')
  const merged = new Map<string, AdminAccountRow>()

  const namePrefixes = [...new Set([
    query,
    normalized,
    query.toLocaleUpperCase('id'),
    `${query[0].toLocaleUpperCase('id')}${query.slice(1).toLocaleLowerCase('id')}`,
  ])]
  const [emailSnap, ...nameSnaps] = await Promise.all([
    firestore.collection('accounts').where('email', '>=', normalized).where('email', '<=', `${normalized}\uf8ff`).limit(50).get().catch(() => null),
    ...namePrefixes.map(prefix => firestore.collection('accounts').where('name', '>=', prefix).where('name', '<=', `${prefix}\uf8ff`).limit(50).get().catch(() => null)),
  ])
  for (const doc of [emailSnap, ...nameSnaps].flatMap(snap => snap?.docs || [])) {
    const account = doc.data() as Account & { metadata?: Record<string, unknown> }
    if (
      account.id
      && !account.metadata?.deletedAt
      && matchesAdminRoleFilter(account, role)
      && (account.email?.toLocaleLowerCase('id').includes(normalized) || account.name?.toLocaleLowerCase('id').includes(normalized))
    ) {
      merged.set(account.id, mapAdminAccountRow(account))
    }
  }

  if (isSqlConfigured()) {
    try {
      const pattern = `%${normalized}%`
      const rows = await db.select({
        id: sqlAccounts.id,
        name: sqlAccounts.name,
        email: sqlAccounts.email,
        role: sqlAccounts.role,
        kyc: sqlAccounts.kyc,
        kycDocument: sqlAccounts.kycDocument,
        metadata: sqlAccounts.metadata,
        createdAt: sqlAccounts.createdAt,
      }).from(sqlAccounts)
        .where(or(ilike(sqlAccounts.email, pattern), ilike(sqlAccounts.name, pattern)))
        .orderBy(desc(sqlAccounts.createdAt))
        .limit(150)
      for (const account of rows) {
        if (!(account.metadata as Record<string, unknown> | null)?.deletedAt && matchesAdminRoleFilter(account, role)) {
          merged.set(account.id, mapAdminAccountRow(account))
        }
      }
    } catch (error) {
      console.error('SQL searchAdminAccounts warning:', error)
    }
  }

  return [...merged.values()]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 50)
    .map(({ createdAt: _createdAt, ...rest }) => rest)
}


async function storeSettings(actor: Actor, data: Record<string, unknown>) {
  return locked(async tx => {
    const [current, existing] = await Promise.all([fresh(tx, actor), configuration(tx)])
    ensure(current.admin, 'Akses khusus admin.', 403)
    const feeBps = integer(data.feeBps, 10000)
    const referralBps = integer(data.referralBps, feeBps)
    const { bank, banks } = normalizeBanks(data.banks, data.bank)
    const cashEnabled = data.cashEnabled === true
    const merchantMinDeposit = integer(data.merchantMinDeposit ?? 10000, 100_000_000, 1000)
    const roleSwitchDays = integer(data.roleSwitchDays ?? 1, 365, 0)
    ensure(!cashEnabled || (banks.length >= 1 && data.operationalReady === true), 'Aktivasi memerlukan minimal 1 rekening platform dan konfirmasi kesiapan verifikasi manual serta rekonsiliasi.')
    const domainRe = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/
    const rawCustomDomain = text(data.customDomain ?? '', 120).replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase()
    if (rawCustomDomain) ensure(domainRe.test(rawCustomDomain), 'Format domain pribadi tidak valid (contoh: jokihub.id).')
    const rawAuthDomain = text(data.customAuthDomain ?? '', 120).replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase()
    if (rawAuthDomain) ensure(domainRe.test(rawAuthDomain), 'Format domain login tidak valid (contoh: jokihub.id).')
    const effectiveAuthDomain = rawAuthDomain || rawCustomDomain
    const androidPackageName = text(data.androidPackageName ?? 'id.jokihub.app', 120).trim()
    if (androidPackageName) ensure(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/i.test(androidPackageName), 'Format Package ID Android tidak valid (contoh: id.jokihub.app).')
    const rawSha = text(data.androidSha256 ?? '', 600)
      .split(/[\s,;]+/)
      .map(s => s.trim().toUpperCase())
      .filter(Boolean)
    for (const fp of rawSha) ensure(/^([A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(fp), 'Format SHA-256 fingerprint Android tidak valid (contoh: AA:BB:CC:...).')
    const androidSha256 = rawSha.join('\n')
    const adminPhone = text(data.adminPhone ?? '', 24)
    const adminWhatsapp = text(data.adminWhatsapp ?? '', 24)
    const adminTelegram = normalizeTelegram(data.adminTelegram ?? '')
    const adminEmail = text(data.adminEmail ?? '', 120).toLowerCase()
    if (adminPhone) ensure(/^\+?[\d -]{8,23}$/.test(adminPhone), 'Nomor HP admin tidak valid.')
    if (adminWhatsapp) ensure(/^\+?[\d -]{8,23}$/.test(adminWhatsapp), 'Nomor WhatsApp admin tidak valid.')
    if (adminEmail) ensure(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail), 'Format email kontak admin tidak valid.')
    const values = {
      ...existing,
      id: 1, feeBps, referralBps, bank, banks, cashEnabled, merchantMinDeposit, roleSwitchDays,
      adminAccountId: actor.id, adminPhone, adminWhatsapp, adminTelegram, adminEmail,
      promo: text(data.promo, 180), customDomain: rawCustomDomain, customAuthDomain: effectiveAuthDomain, androidPackageName, androidSha256,
    }
    tx.set(firestore.collection('settings').doc('market'), values)
    announce(tx, [actor.id], 'settings', 'Pengaturan marketplace diperbarui.')
  })
  invalidateConfigCache()
  invalidateCatalogCache()
  expireDashboardCache()
}

async function storePromoSettings(actor: Actor, data: Record<string, unknown>) {
  return locked(async tx => {
    const [current, existing] = await Promise.all([fresh(tx, actor), configuration(tx)])
    ensure(current.admin, 'Akses khusus admin.', 403)
    const mode = text(data.mode ?? 'all', 20, 1)
    let patch: Partial<MarketSettings> = {}

    if (mode === 'signup_bonus' || mode === 'all') {
      const signupBonusEnabled = data.signupBonusEnabled === true
      const signupBonusAmount = integer(data.signupBonusAmount ?? 0, 10_000_000, signupBonusEnabled ? 1000 : 0)
      const signupBonusStartDate = text(data.signupBonusStartDate ?? '', 10)
      const signupBonusEndDate = text(data.signupBonusEndDate ?? '', 10)
      const dateRe = /^\d{4}-\d{2}-\d{2}$/
      if (signupBonusEnabled || signupBonusStartDate || signupBonusEndDate) {
        ensure(dateRe.test(signupBonusStartDate) && dateRe.test(signupBonusEndDate), 'Tanggal mulai dan berakhir promo wajib diisi dengan format yang benar.')
        ensure(signupBonusStartDate <= signupBonusEndDate, 'Tanggal berakhir promo tidak boleh lebih awal dari tanggal mulai.')
      }
      patch = { ...patch, signupBonusEnabled, signupBonusAmount, signupBonusStartDate, signupBonusEndDate }
    }

    if (mode === 'booster_signup_bonus') {
      const boosterSignupBonusEnabled = data.boosterSignupBonusEnabled === true
      const boosterSignupBonusAmount = integer(data.boosterSignupBonusAmount ?? 0, 10_000_000, boosterSignupBonusEnabled ? 1000 : 0)
      const boosterSignupBonusRecipientLimit = integer(data.boosterSignupBonusRecipientLimit ?? existing.boosterSignupBonusRecipientLimit ?? 0, 100_000, 0)
      const boosterSignupBonusStartDate = text(data.boosterSignupBonusStartDate ?? '', 10)
      const boosterSignupBonusEndDate = text(data.boosterSignupBonusEndDate ?? '', 10)
      const dateRe = /^\d{4}-\d{2}-\d{2}$/
      if (boosterSignupBonusEnabled || boosterSignupBonusStartDate || boosterSignupBonusEndDate) {
        ensure(dateRe.test(boosterSignupBonusStartDate) && dateRe.test(boosterSignupBonusEndDate), 'Tanggal mulai dan berakhir promo wajib diisi dengan format yang benar.')
        ensure(boosterSignupBonusStartDate <= boosterSignupBonusEndDate, 'Tanggal berakhir promo tidak boleh lebih awal dari tanggal mulai.')
      }
      patch = { ...patch, boosterSignupBonusEnabled, boosterSignupBonusAmount, boosterSignupBonusRecipientLimit, boosterSignupBonusStartDate, boosterSignupBonusEndDate }
    }

    if (mode === 'ad_promo' || mode === 'all') {
      const adPromoEnabled = data.adPromoEnabled === true
      const rawPrice = Number(data.adPromoPrice ?? 10000)
      const rawDuration = Number(data.adPromoDurationHours ?? 24)
      ensure(Number.isSafeInteger(rawPrice) && rawPrice >= 0 && rawPrice <= 100_000_000, 'Biaya promosi harus berupa angka bulat antara Rp0 hingga Rp100.000.000.')
      if (adPromoEnabled) ensure(rawPrice >= 1000, 'Biaya promosi iklan minimal Rp1.000 saat fitur diaktifkan.')
      ensure(Number.isSafeInteger(rawDuration) && rawDuration >= 1 && rawDuration <= 720, 'Durasi promosi harus antara 1 hingga 720 jam.')
      patch = { ...patch, adPromoEnabled, adPromoPrice: rawPrice, adPromoDurationHours: rawDuration }
    }

    tx.set(firestore.collection('settings').doc('market'), { ...existing, ...patch, id: 1 })
    announce(tx, [actor.id], 'settings', mode === 'signup_bonus' ? 'Pengaturan bonus pendaftaran member baru diperbarui.' : mode === 'booster_signup_bonus' ? 'Pengaturan bonus pendaftaran penjoki diperbarui.' : mode === 'ad_promo' ? 'Pengaturan promosi iklan penjoki diperbarui.' : 'Pengaturan promo diperbarui.')
  })
  invalidateConfigCache()
  invalidateCatalogCache()
  expireDashboardCache()
}

async function ticketAction(actor: Actor, data: Record<string, unknown>, ticketId?: string) {
  return locked(async tx => {
    const current = await fresh(tx, actor)
    if (!ticketId) {
      const ref = firestore.collection('tickets').doc(randomUUID())
      const subject = text(data.subject, 100, 5)
      tx.set(ref, { id: ref.id, accountId: actor.id, subject, body: text(data.body, 2000, 10), reply: '', closed: false, createdAt: new Date().toISOString() })
      announce(tx, [actor.id], 'staff_queue', `Tiket diterima · ${subject}`)
      return
    }
    ensure(staff(current), 'Akses khusus staf.', 403)
    const ref = firestore.collection('tickets').doc(id(ticketId))
    const snap = await tx.get(ref)
    ensure(snap.exists, 'Tiket tidak ditemukan.', 404)
    const ticket = snap.data() as { accountId: string; subject: string }
    tx.update(ref, { reply: text(data.reply, 2000, 5), closed: data.closed === true })
    announce(tx, [ticket.accountId], 'ticket', `Tiket diperbarui · ${ticket.subject}`)
  })
}

function events(request: Request, actor: Actor, url: URL) {
  const raw = request.headers.get('last-event-id') || url.searchParams.get('after') || '0'
  let cursor = /^\d{1,16}$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const stop = () => { if (!closed) { closed = true; clearTimeout(timer); controller.close() } }
      request.signal.addEventListener('abort', stop, { once: true })
      const started = Date.now()
      controller.enqueue(encoder.encode('retry: 45000\n\n'))
      async function tick() {
        if (closed) return
        if (Date.now() - started > 50000) return stop()
        try {
          const rows = (await getActivityForActor(actor, cursor)).sort((a, b) => a.id - b.id)
          if (closed) return
          if (rows.length) {
            cursor = rows.at(-1)!.id
            controller.enqueue(encoder.encode(`id: ${cursor}\nevent: update\ndata: ${JSON.stringify(rows)}\n\n`))
          } else controller.enqueue(encoder.encode(': idle\n\n'))
          timer = setTimeout(tick, 45000)
        } catch (error) {
          if (isFirestoreQuotaError(error) && !closed) {
            try { controller.enqueue(encoder.encode('retry: 90000\n: quota\n\n')) } catch {}
          }
          stop()
        }
      }
      void tick()
    },
    cancel() { closed = true; clearTimeout(timer) },
  })
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'private, no-store, no-transform', 'X-Accel-Buffering': 'no' } })
}

async function csv(actor: Actor) {
  ensure(actor.admin, 'Akses khusus admin.', 403)
  const snap = await firestore.collection('transactions').orderBy('createdAt', 'asc').limit(5000).get()
  const lines = ['id,jenis,status,nominal_idr,biaya_idr,komisi_idr,dibuat']
  for (const doc of snap.docs) {
    const row = doc.data() as Deal
    lines.push([row.id, row.kind, row.status, row.amount, row.fee, row.commission, row.createdAt].join(','))
  }
  return new Response(lines.join('\r\n') + '\r\n', {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="jokihub-transaksi.csv"', 'Cache-Control': 'private, no-store' },
  })
}

async function tiktokStart(url: URL) {
  const clientKey = process.env.TIKTOK_CLIENT_KEY?.trim()
  if (!clientKey) {
    const back = new URL('/', url.origin)
    back.searchParams.set('auth_error', 'Login TikTok belum dikonfigurasi (TIKTOK_CLIENT_KEY).')
    return Response.redirect(back.toString(), 302)
  }
  const state = randomBytes(16).toString('hex')
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const redirectUri = `${url.origin}/api/auth/tiktok/callback`
  const authUrl = new URL('https://www.tiktok.com/v2/auth/authorize/')
  authUrl.searchParams.set('client_key', clientKey)
  authUrl.searchParams.set('scope', 'user.info.basic')
  authUrl.searchParams.set('response_type', 'code')
  authUrl.searchParams.set('redirect_uri', redirectUri)
  authUrl.searchParams.set('state', state)
  authUrl.searchParams.set('code_challenge', challenge)
  authUrl.searchParams.set('code_challenge_method', 'S256')
  const cookieVal = encodeURIComponent(JSON.stringify({ state, verifier }))
  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl.toString(),
      'Set-Cookie': `jokihub_tiktok_state=${cookieVal}; Path=/api/auth/tiktok; HttpOnly; SameSite=Lax; Secure; Max-Age=600`,
    },
  })
}

async function tiktokCallback(request: Request, url: URL) {
  const fail = (message: string) => {
    const back = new URL('/', url.origin)
    back.searchParams.set('auth_error', message)
    return new Response(null, {
      status: 302,
      headers: {
        Location: back.toString(),
        'Set-Cookie': 'jokihub_tiktok_state=; Path=/api/auth/tiktok; HttpOnly; SameSite=Lax; Secure; Max-Age=0',
      },
    })
  }
  const code = url.searchParams.get('code')
  const state = url.searchParams.get('state')
  const errDesc = url.searchParams.get('error_description') || url.searchParams.get('error')
  if (errDesc) return fail('Login TikTok dibatalkan atau ditolak.')
  if (!code || !state) return fail('Parameter callback TikTok tidak lengkap.')

  const cookies = parseCookies(request.headers.get('cookie'))
  let saved: { state?: string; verifier?: string } = {}
  try { saved = JSON.parse(cookies.jokihub_tiktok_state || '{}') } catch {}
  if (!saved.state || saved.state !== state || !saved.verifier) return fail('Sesi login TikTok tidak valid atau kedaluwarsa.')

  const clientKey = process.env.TIKTOK_CLIENT_KEY?.trim()
  const clientSecret = process.env.TIKTOK_CLIENT_SECRET?.trim()
  if (!clientKey || !clientSecret) return fail('Konfigurasi TikTok server belum lengkap.')

  const tokenRes = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_key: clientKey,
      client_secret: clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: `${url.origin}/api/auth/tiktok/callback`,
      code_verifier: saved.verifier,
    }),
    signal: AbortSignal.timeout(8000),
  }).catch(() => null)

  const tokenData = tokenRes ? await tokenRes.json().catch(() => null) as { access_token?: string; open_id?: string; error?: string } | null : null
  if (!tokenRes?.ok || !tokenData?.access_token) return fail('Gagal menukar token otorisasi TikTok.')

  const infoRes = await fetch('https://open.tiktokapis.com/v2/user/info/?fields=open_id,union_id,display_name,avatar_url', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
    signal: AbortSignal.timeout(8000),
  }).catch(() => null)

  const infoJson = infoRes ? await infoRes.json().catch(() => null) as { data?: { user?: { open_id?: string; display_name?: string } } } | null : null
  const openId = infoJson?.data?.user?.open_id || tokenData.open_id
  if (!openId) return fail('Tidak dapat membaca ID pengguna TikTok.')

  const safeId = openId.replace(/[^a-zA-Z0-9_-]/g, '')
  const uid = `tiktok_${safeId}`.slice(0, 128)
  const displayName = (infoJson?.data?.user?.display_name || 'Pengguna TikTok').trim().slice(0, 65)
  const syntheticEmail = `${uid}@tiktok.jokihub.local`

  const existing = await adminAuth.getUser(uid).catch(() => null)
  if (!existing) {
    await adminAuth.createUser({ uid, email: syntheticEmail, emailVerified: true, displayName })
  } else if (existing.displayName !== displayName) {
    await adminAuth.updateUser(uid, { displayName })
  }
  const customToken = await adminAuth.createCustomToken(uid, { provider: 'tiktok', tiktokOpenId: openId })
  const dest = new URL('/', url.origin)
  dest.searchParams.set('tiktok_token', customToken)
  return new Response(null, {
    status: 302,
    headers: {
      Location: dest.toString(),
      'Set-Cookie': 'jokihub_tiktok_state=; Path=/api/auth/tiktok; HttpOnly; SameSite=Lax; Secure; Max-Age=0',
    },
  })
}

const dashboardPaths = ['dashboard', 'transactions', 'profile', 'presence', 'listings', 'merchant-ad', 'merchant-identity', 'verification', 'events', 'notifications', 'tickets', 'admin']

async function isAllowedOrigin(request: Request, url: URL) {
  const origin = request.headers.get('origin')
  if (!origin) return false
  if (origin === url.origin) return true
  // Preserve browser same-origin writes when a proxy rewrites the upstream host.
  if (request.headers.get('sec-fetch-site') === 'same-origin') return true
  try {
    const originHost = new URL(origin).hostname.toLowerCase()
    const fwdHost = (request.headers.get('x-forwarded-host') || '').split(',')[0].trim().split(':')[0].toLowerCase()
    if (originHost === url.hostname.toLowerCase() || (fwdHost && originHost === fwdHost)) return true
    const marketConfig = await configuration().catch(() => null)
    const allowedDomains = [marketConfig?.customDomain, marketConfig?.customAuthDomain]
      .map(d => (d || '').trim().toLowerCase())
      .filter(Boolean)
    return allowedDomains.includes(originHost)
  } catch {
    return false
  }
}

export default async function handler(request: Request, context: Context) {
  const url = new URL(request.url)
  const [, , route, param, extension, extra] = url.pathname.split('/')
  const method = request.method
  try {
    if (method === 'POST') ensure(await isAllowedOrigin(request, url), 'Asal permintaan tidak valid.', 403)

    if (route === 'auth') {
      if (param === 'config' && method === 'GET') {
        const marketConfig = await configuration().catch(() => null)
        const customDomain = marketConfig?.customDomain?.trim() || ''
        const customAuthDomain = marketConfig?.customAuthDomain?.trim() || customDomain || ''
        return json({
          customDomain,
          firebase: {
            apiKey: process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY || firebaseConfig.apiKey || '',
            authDomain: customAuthDomain || process.env.FIREBASE_AUTH_DOMAIN || process.env.VITE_FIREBASE_AUTH_DOMAIN || firebaseConfig.authDomain || '',
            projectId: process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || firebaseConfig.projectId || '',
            storageBucket: process.env.FIREBASE_STORAGE_BUCKET || process.env.VITE_FIREBASE_STORAGE_BUCKET || firebaseConfig.storageBucket || '',
            messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || process.env.VITE_FIREBASE_MESSAGING_SENDER_ID || firebaseConfig.messagingSenderId || '',
            appId: process.env.FIREBASE_APP_ID || process.env.VITE_FIREBASE_APP_ID || firebaseConfig.appId || '',
          },
          tiktokEnabled: !!(process.env.TIKTOK_CLIENT_KEY?.trim() && process.env.TIKTOK_CLIENT_SECRET?.trim()),
          googleEnabled: !!(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim()),
        })
      }
      if (param === 'tiktok' && !extension && method === 'GET') return tiktokStart(url)
      if (param === 'tiktok' && extension === 'callback' && method === 'GET') return tiktokCallback(request, url)
      if (param === 'session' && method === 'GET') return json(await identity(request, url))
      return betterAuth.handler(request)
    }

    if (!param && route === 'assetlinks' && method === 'GET') {
      const marketConfig = await configuration().catch(() => null)
      const pkg = (marketConfig?.androidPackageName || process.env.ANDROID_PACKAGE_NAME || 'id.jokihub.app').trim()
      const fps = (marketConfig?.androidSha256 || process.env.ANDROID_SHA256_FINGERPRINTS || '')
        .split(/[\s,;]+/)
        .map(s => s.trim().toUpperCase())
        .filter(s => /^([A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(s))
      const payload = pkg && fps.length
        ? [{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: fps } }]
        : []
      return Response.json(payload, { status: 200, headers: { 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' } })
    }
    if (route === 'testimonials' && !param && !extension && !extra) return await handleTestimonials(request, url)
    if (!param && route === 'catalog' && method === 'GET') return json(await catalog())
    if (route === 'listings' && param && extension === 'banner' && method === 'GET') {
      const listingId = id(param)
      const snap = await firestore.collection('listings').doc(listingId).get()
      const listing = snap.data() as Listing | undefined
      ensure(listing?.bannerType, 'Banner layanan tidak ditemukan.', 404)
      if (!listing.active) {
        const identityResult = await identity(request, url)
        ensure(identityResult && (identityResult.id === listing.sellerId || identityResult.admin), 'Banner layanan tidak ditemukan.', 404)
      }
      const file = bucket().file(`listing-banners/${listing.id}`)
      const [exists] = await file.exists()
      ensure(exists, 'File banner tidak ditemukan.', 404)
      const stream = Readable.toWeb(file.createReadStream()) as ReadableStream
      return new Response(stream, {
        headers: {
          'Content-Type': listing.bannerType,
          'Cache-Control': listing.active ? 'public, max-age=300' : 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        },
      })
    }
    if (route === 'referral' && param === 'lookup' && !extension && method === 'GET') {
      return json(await lookupReferralCode(url.searchParams.get('code')))
    }
    if (route === 'joki' && param && !extension && method === 'GET') {
      const slug = slugify(param)
      const findSeller = async () => {
        try {
          const snap = await firestore.collection('accounts')
            .where('slug', '==', slug)
            .where('role', '==', 'booster')
            .limit(1)
            .get()
          return snap.docs[0]?.data() as Account | undefined
        } catch (error) {
          if (!isMissingIndexError(error)) throw error
          const snap = await firestore.collection('accounts').where('slug', '==', slug).get()
          return snap.docs
            .map(d => d.data() as Account)
            .find(s => s.role === 'booster')
        }
      }
      const seller = await findSeller()
      ensure(seller, 'Profil penjoki tidak ditemukan.', 404)
      const getSellerListings = async () => {
        try {
          const snap = await firestore.collection('listings').where('sellerId', '==', seller.id).where('active', '==', true).orderBy('createdAt', 'desc').get()
          return snap.docs.map(d => d.data() as Listing)
        } catch (error) {
          if (!isMissingIndexError(error)) throw error
          const snap = await firestore.collection('listings').where('sellerId', '==', seller.id).get()
          return snap.docs
            .map(d => d.data() as Listing)
            .filter(l => l.active)
            .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
        }
      }
      const getSellerReviews = async () => {
        if (isSqlConfigured()) return getSellerOrderReviewsSql(seller.id)
        try {
          const snap = await firestore.collection('reviews').where('sellerId', '==', seller.id).orderBy('createdAt', 'desc').limit(100).get()
          return snap.docs.map(d => d.data())
        } catch (error) {
          if (!isMissingIndexError(error)) throw error
          const snap = await firestore.collection('reviews').where('sellerId', '==', seller.id).get()
          return snap.docs
            .map(d => d.data())
            .sort((a, b) => ((b.createdAt as string) || '').localeCompare((a.createdAt as string) || ''))
            .slice(0, 100)
        }
      }
      const [listingRows, ratingRows, orderStats] = await Promise.all([
        getSellerListings(),
        getSellerReviews(),
        computeSellerOrderStats([seller.id]),
      ])
      const sellerInactive = isAccountInactiveTooLong(seller)
      if (sellerInactive && listingRows.length) autoHideInactiveBoosterListings(listingRows)
      const activeListingRows = sellerInactive ? [] : listingRows
      const sellerOnline = isAccountOnline(seller)
      const sellerStats = orderStats.get(seller.id) || {
        completedOrders: 0,
        winRate: null,
        activeOrders: 0,
        maxActiveOrders: MAX_BOOSTER_ACTIVE_ORDERS,
        slotFull: false,
      }
      const reviewCount = ratingRows.length
      let ratingTotal = 0
      for (const review of ratingRows) ratingTotal += Number(review.rating || 0)
      const avgRating = reviewCount ? Number((ratingTotal / reviewCount).toFixed(1)) : undefined
      const nowMs = Date.now()
      const services = activeListingRows.map(l => {
        const promoted = isListingPromoted(l, nowMs)
        return {
          id: l.id,
          listingType: l.listingType === 'other' ? 'other' : 'joki',
          sellerRole: seller.role === 'merchant' ? 'merchant' : 'booster',
          game: l.game, category: l.category, title: l.title, description: l.description,
          price: l.price, durationHours: l.durationHours, seller: seller.name, slug: seller.slug,
          phone: seller.phone || '', whatsapp: seller.whatsapp || '', telegram: seller.telegram || '',
          online: sellerOnline, lastSeenAt: seller.lastSeenAt || null,
          rating: avgRating, reviews: reviewCount || undefined,
          completedOrders: sellerStats.completedOrders,
          winRate: sellerStats.winRate,
          activeOrders: sellerStats.activeOrders,
          maxActiveOrders: sellerStats.maxActiveOrders,
          slotFull: sellerStats.slotFull,
          bannerUrl: l.bannerType ? `/api/listings/${l.id}/banner?v=${encodeURIComponent(l.bannerUpdatedAt || l.createdAt)}` : null,
          promoted,
          promotedUntil: promoted ? (l.promotedUntil || null) : null,
          _promotedAt: l.promotedAt || '',
          _createdAt: l.createdAt || '',
        }
      }).sort((a, b) => {
        if (b.promoted !== a.promoted) return Number(b.promoted) - Number(a.promoted)
        if (a.promoted && b.promoted) return b._promotedAt.localeCompare(a._promotedAt)
        return b._createdAt.localeCompare(a._createdAt)
      }).map(({ _promotedAt, _createdAt, ...clean }) => clean)
      const ratings = ratingRows.map(r => ({ rating: r.rating, body: r.body, created: r.createdAt }))
      return json({
        name: seller.name, slug: seller.slug, bio: seller.bio,
        phone: seller.phone, whatsapp: seller.whatsapp, telegram: seller.telegram,
        online: sellerOnline, lastSeenAt: seller.lastSeenAt || null,
        completedOrders: sellerStats.completedOrders,
        winRate: sellerStats.winRate,
        activeOrders: sellerStats.activeOrders,
        maxActiveOrders: sellerStats.maxActiveOrders,
        slotFull: sellerStats.slotFull,
        listings: services, reviews: ratings,
      })
    }

    ensure(dashboardPaths.includes(route) && !extra, 'Halaman tidak ditemukan.', 404)
    const auth = await identity(request, url)
    ensure(auth, 'Masuk dengan akun terverifikasi untuk melanjutkan.', 401)
    let actor: Actor
    try {
      actor = await onboard(auth, method === 'POST' && route === 'dashboard' ? (await fields(request)).referral : null)
      actorCache.set(auth.id, { actor, expiresAt: Date.now() + 300_000 })
    } catch (error) {
      if (isFirestoreQuotaError(error) && ['dashboard', 'events', 'presence'].includes(route)) {
        const cachedActor = actorCache.get(auth.id)
        if (cachedActor) {
          actor = cachedActor.actor
        } else {
          if (route === 'presence') return json({ ok: true })
          throw error
        }
      } else {
        throw error
      }
    }

    if (route === 'verification') {
      const production = context.deploy?.context === 'production' || process.env.NODE_ENV === 'production'
      if (param && extension === 'document' && method === 'GET') return await viewIdentity(actor, param, url.searchParams, production)
      if (param && extension === 'preview' && method === 'POST') return json(await identityPreview(actor, param, production))
      if (!param && !extension && method === 'POST') {
        await uploadIdentity(actor, request, production)
        invalidateOnboardCache(actor.id)
        expireDashboardCache(actor.id)
        return json({ ok: true }, 201)
      }
      if (param && extension === 'review' && method === 'POST') {
        ensure(actor.admin, 'Akses khusus admin.', 403)
        await reviewIdentity(actor, param, await fields(request), production)
        invalidateOnboardCache(param)
        merchantsCache = null
        adminExtrasCache = null
        expireDashboardCache(param)
        expireDashboardCache(actor.id)
        invalidateCatalogCache()
        return json({ ok: true })
      }
      throw new Problem('Halaman tidak ditemukan.', 404)
    }

    if (route === 'merchant-identity' && param && !extension && method === 'GET') {
      const merchantSnapshot = await firestore.collection('accounts').doc(id(param)).get()
      const merchant = merchantSnapshot.data() as Account | undefined
      ensure(merchant && merchant.role === 'merchant' && merchant.kyc === 'approved' && merchant.advertised && accountBanks(merchant).length > 0 && !isAccountInactiveTooLong(merchant), 'Merchant tidak tersedia.', 404)
      return json({ identityName: merchant.kycFullName?.trim() || merchant.name })
    }

    if (route === 'admin' && param === 'accounts' && !extension && method === 'GET') {
      const role = url.searchParams.get('role')
      ensure(!role || accountRoles.includes(role), 'Peran akun tidak valid.', 400)
      const query = url.searchParams.get('q')
      return json({ people: query ? await searchAdminAccounts(actor, query, role) : await listAdminAccountsByRole(actor, role) })
    }
    if (route === 'dashboard' && !param && (method === 'GET' || method === 'POST')) return json(await dashboard(actor))
    if (route === 'events' && !param && method === 'GET') return events(request, actor, url)
    if (route === 'admin' && param === 'export' && method === 'GET') return csv(actor)
    if (route === 'transactions' && param && method === 'GET' && !extension) return json(await dealDetails(actor, param, url.searchParams.get('before')))
    if (route === 'transactions' && param && extension === 'proof' && method === 'GET') {
      ensure(actor.admin || !staff(actor), 'Akses bukti pembayaran dibatasi.', 403)
      const deal = await getDeal(param, actor)
      ensure(deal.proofType, 'Bukti pembayaran belum tersedia.', 404)
      const file = bucket().file(`payment-proofs/${deal.id}`)
      const [exists] = await file.exists()
      ensure(exists, 'Bukti pembayaran tidak ditemukan.', 404)
      const stream = Readable.toWeb(file.createReadStream()) as ReadableStream
      return new Response(stream, {
        headers: { 'Content-Type': deal.proofType, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" },
      })
    }

    ensure(method === 'POST', 'Metode tidak didukung.', 405)
    if (route === 'transactions' && param && extension === 'proof') {
      const form = await boundedMultipart(request)
      const file = form.get('proof')
      ensure(file instanceof File, 'Pilih gambar bukti pembayaran.')
      await uploadProof(actor, param, file, form.get('reference'))
      expireDashboardCache()
      return json({ ok: true })
    }
    if (route === 'listings' && param && extension === 'banner') {
      const form = await boundedMultipart(request)
      const file = form.get('banner')
      ensure(file instanceof File, 'Pilih gambar banner terlebih dahulu.')
      await uploadListingBanner(actor, param, file)
      expireDashboardCache(actor.id)
      return json({ ok: true })
    }

    const data = await fields(request)
    if (route === 'transactions' && !param) {
      const created = await createDeal(actor, data)
      merchantsCache = null
      expireDashboardCache()
      return json(created, 201)
    }
    if (route === 'transactions' && param && extension === 'chat') await sendMessage(actor, param, data)
    else if (route === 'transactions' && param && !extension) { await updateDeal(actor, param, data); merchantsCache = null; adminExtrasCache = null; expireDashboardCache() }
    else if (route === 'profile' && !param) await profile(actor, data, (await betterAuth.api.getSession({ headers: request.headers }).catch(() => null))?.user.id)
    else if (route === 'presence' && !param) await updatePresence(actor, data)
    else if (route === 'notifications' && param === 'read') { await markNotificationsRead(actor); expireDashboardCache(actor.id) }
    else if (route === 'listings' && !param) { const saved = await saveListing(actor, data); expireDashboardCache(actor.id); return json({ ok: true, id: saved.id }) }
    else if (route === 'listings' && param && extension === 'toggle') { await toggleListingVisibility(actor, param, data.active === true); expireDashboardCache(actor.id) }
    else if (route === 'listings' && param && extension === 'promote') { await promoteListing(actor, param, data.key); adminExtrasCache = null; expireDashboardCache(actor.id) }
    else if (route === 'listings' && param && extension === 'delete') { await deleteListing(actor, param); expireDashboardCache(actor.id) }
    else if (route === 'merchant-ad' && !param) await merchantAdAction(actor, data)
    else if (route === 'tickets' && !extension) { await ticketAction(actor, data, param); expireDashboardCache() }
    else if (route === 'admin' && param === 'accounts') await moderation(actor, data)
    else if (route === 'admin' && param === 'settings') await storeSettings(actor, data)
    else if (route === 'admin' && param === 'promo') await storePromoSettings(actor, data)
    else throw new Problem('Halaman tidak ditemukan.', 404)
    return json({ ok: true })
  } catch (error) {
    if (error instanceof Problem) return json({ error: error.message }, error.status)
    if (error instanceof SyntaxError) return json({ error: 'Format data tidak valid.' }, 400)
    if (isFirestoreSetupError(error)) {
      return json({ error: 'Database Firestore belum diaktifkan pada proyek Firebase.' }, 503)
    }
    if (isFirestoreQuotaError(error)) {
      return json({ error: 'Kuota harian database Firestore sedang penuh. Silakan coba beberapa saat lagi.' }, 503)
    }
    const diagnostic = error instanceof Error ? error.stack || error.message : 'UNEXPECTED'
    console.error(`JokiHub API error [${route}]: ${diagnostic}`)
    return json({ error: 'Layanan sedang tidak tersedia. Silakan coba kembali.' }, 503)
  }
}
