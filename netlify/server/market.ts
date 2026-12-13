import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto'
import { and, eq, inArray } from 'drizzle-orm'
import { bucket, firestore, type FirestoreTx } from '../../db/index.js'
import { db, isSqlConfigured } from '../../src/db/index.js'
import { createOrderSql, getOrderDealSql, isSqlOrder, sendOrderMessageSql, sweepExpiredOrdersSql, updateOrderSql } from '../../src/db/orders.js'
import { accounts as sqlAccounts, activity as sqlActivity, ledger as sqlLedger, listings as sqlListings, reviews as sqlReviews, transactions as sqlTransactions } from '../../src/db/schema.js'
import { onboardMarketplaceAccount } from '../../src/db/marketplace.js'
import { getOrCreateUser } from '../../src/db/users.js'
import { categories, games, otherCategories } from '../../web/games.js'

export interface Account {
  id: string
  email: string
  name: string
  slug: string
  bio: string
  role: 'user' | 'booster' | 'merchant' | 'assistant' | 'admin'
  suspended: boolean
  kyc: 'unverified' | 'pending' | 'approved' | 'rejected'
  kycFullName?: string | null
  kycAddress?: string | null
  kycPostalCode?: string | null
  kycNik?: string | null
  kycUpdated?: string | null
  kycDocument?: string | null
  kycDocumentType?: string | null
  kycRejection?: string | null
  kycReviewerId?: string | null
  referralCode: string
  referredBy?: string | null
  bank: string
  banks?: string[]
  phone: string
  whatsapp: string
  telegram: string
  depositFeeBps: number
  withdrawalFeeBps: number
  lastAlertId: number
  advertised: boolean
  merchantAdCreated?: boolean
  available: number
  held: number
  lastSeenAt?: string | null
  lastActiveAt?: string | null
  roleUpdatedAt?: string | null
  merchantMinDeposit?: number
  merchantMinWithdrawal?: number
  provider?: string
  signupBonusPaid?: boolean
  signupBonusAmount?: number
  signupBonusPaidAt?: string | null
  boosterSignupBonusPaid?: boolean
  boosterSignupBonusAmount?: number
  boosterSignupBonusPaidAt?: string | null
  createdAt: string
}

export type Actor = Account & { admin: boolean }

export interface Deal {
  id: string
  key: string
  kind: 'order' | 'deposit' | 'withdrawal' | 'merchant_deposit' | 'merchant_withdrawal' | 'promotion'
  status: 'pending' | 'active' | 'confirmation' | 'disputed' | 'completed' | 'cancelled'
  requesterId: string
  partnerId?: string | null
  operatorId?: string | null
  listingId?: string | null
  listingType?: 'joki' | 'other'
  title: string
  detail: string
  amount: number
  holderId?: string | null
  beneficiaryId?: string | null
  fee: number
  commission: number
  referrerId?: string | null
  bank: string
  banks?: string[]
  phone: string
  durationHours?: number | null
  workDeadline?: string | null
  proofType?: string | null
  proofDigest?: string | null
  proofReviewedAt?: string | null
  bankReference?: string | null
  expiresAt?: string | null
  createdAt: string
  updatedAt: string
}

export interface Listing {
  id: string
  sellerId: string
  sellerRole?: 'booster' | 'merchant'
  listingType?: 'joki' | 'other'
  game: string
  category: string
  title: string
  description: string
  price: number
  durationHours: number
  active: boolean
  bannerType?: string | null
  bannerUpdatedAt?: string | null
  promotedAt?: string | null
  promotedUntil?: string | null
  createdAt: string
}

export interface MarketSettings {
  id: number
  feeBps: number
  referralBps: number
  cashEnabled: boolean
  merchantMinDeposit: number
  roleSwitchDays: number
  bank: string
  banks?: string[]
  adminAccountId?: string
  adminPhone?: string
  adminWhatsapp?: string
  adminTelegram?: string
  adminEmail?: string
  socialFacebook?: string
  socialYoutube?: string
  socialX?: string
  socialTiktok?: string
  socialTelegram?: string
  signupBonusEnabled: boolean
  signupBonusAmount: number
  signupBonusStartDate: string
  signupBonusEndDate: string
  boosterSignupBonusEnabled: boolean
  boosterSignupBonusAmount: number
  boosterSignupBonusRecipientLimit: number
  boosterSignupBonusStartDate: string
  boosterSignupBonusEndDate: string
  adPromoEnabled: boolean
  adPromoPrice: number
  adPromoDurationHours: number
  promo: string
  customDomain?: string
  customAuthDomain?: string
  androidPackageName?: string
  androidSha256?: string
}

type Fields = Record<string, unknown>
export const PENDING_EXPIRY_MS = 15 * 60 * 1000
export const DEPOSIT_PROOF_EXPIRY_MS = 30 * 60 * 1000
export const MAX_BANK_OPTIONS = 5
export const MAX_BUYER_ACTIVE_ORDERS = 3
export const MAX_BOOSTER_ACTIVE_ORDERS = 5
export const ACTIVE_ORDER_STATUSES: ReadonlyArray<Deal['status']> = ['pending', 'active', 'confirmation', 'disputed']
export const ACCEPTED_ORDER_STATUSES: ReadonlyArray<Deal['status']> = ['active', 'confirmation', 'disputed']
export const defaults: MarketSettings = {
  id: 1, feeBps: 1000, referralBps: 500, cashEnabled: false, merchantMinDeposit: 10000, roleSwitchDays: 1, bank: '', banks: [],
  adminAccountId: '', adminPhone: '', adminWhatsapp: '', adminTelegram: '', adminEmail: '',
  socialFacebook: '', socialYoutube: '', socialX: '', socialTiktok: '', socialTelegram: '',
  signupBonusEnabled: false, signupBonusAmount: 0, signupBonusStartDate: '', signupBonusEndDate: '',
  boosterSignupBonusEnabled: false, boosterSignupBonusAmount: 0, boosterSignupBonusRecipientLimit: 0, boosterSignupBonusStartDate: '', boosterSignupBonusEndDate: '',
  adPromoEnabled: false, adPromoPrice: 10000, adPromoDurationHours: 24,
  promo: 'Ajak teman, dapatkan komisi referral hingga 5%.', customDomain: '', customAuthDomain: '', androidPackageName: 'id.jokihub.app', androidSha256: '',
}
export const dealNames = { order: 'Pesanan joki', deposit: 'Deposit', withdrawal: 'Penarikan', merchant_deposit: 'Deposit merchant', merchant_withdrawal: 'Penarikan merchant', promotion: 'Promosi iklan' }

export class Problem extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

export function ensure(condition: unknown, message: string, status = 400): asserts condition {
  if (!condition) throw new Problem(message, status)
}

export function isMissingIndexError(error: unknown) {
  if (!error || typeof error !== 'object') return false
  const e = error as { code?: unknown; message?: unknown }
  const msg = typeof e.message === 'string' ? e.message : ''
  return e.code === 9 || msg.includes('FAILED_PRECONDITION') || msg.includes('requires an index')
}

export function isFirestoreSetupError(error: unknown) {
  if (!error || typeof error !== 'object') return false
  const e = error as { code?: unknown; message?: unknown }
  const msg = typeof e.message === 'string' ? e.message : ''
  return (
    e.code === 7 ||
    e.code === 5 ||
    msg.includes('firestore.googleapis.com') ||
    msg.includes('Cloud Firestore API has not been used') ||
    msg.includes('database (default) does not exist')
  )
}

export function isFirestoreQuotaError(error: unknown) {
  if (!error || typeof error !== 'object') return false
  const e = error as { code?: unknown; message?: unknown }
  const msg = typeof e.message === 'string' ? e.message : ''
  return e.code === 8 || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('Quota exceeded')
}

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const uidPattern = /^[a-zA-Z0-9:_-]{6,128}$/
export function id(value: unknown) {
  ensure(typeof value === 'string' && uidPattern.test(value), 'ID tidak valid.')
  return value
}

export function text(value: unknown, max: number, min = 0) {
  const result = typeof value === 'string' ? value.trim() : ''
  ensure(result.length >= min && result.length <= max, `Isi harus ${min}–${max} karakter.`)
  return result
}

export function integer(value: unknown, max: number, min = 0) {
  ensure(typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max, 'Angka di luar batas yang diizinkan.')
  return value
}

export function slugify(value: string) {
  return value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 45).replace(/-$/, '')
}

export const staff = (actor: Actor) => actor.admin || actor.role === 'assistant'
export const member = (actor: Actor) => !staff(actor) && (actor.role === 'user' || actor.role === 'booster')
export const canRefer = (acc?: Pick<Account, 'role'> | null) => !!acc && ['user', 'booster', 'merchant'].includes(acc.role)
export const PRESENCE_TTL_MS = 4 * 60 * 1000
export const INACTIVE_AD_HIDE_MS = 7 * 24 * 60 * 60 * 1000
export function isAccountOnline(acc?: Pick<Account, 'lastSeenAt'> | null, now = Date.now()) {
  if (!acc?.lastSeenAt) return false
  const seen = new Date(acc.lastSeenAt).getTime()
  return Number.isFinite(seen) && now - seen <= PRESENCE_TTL_MS
}
export function isAccountInactiveTooLong(acc?: Pick<Account, 'lastActiveAt' | 'lastSeenAt' | 'createdAt'> | null, now = Date.now()) {
  const ref = acc?.lastActiveAt || acc?.lastSeenAt || acc?.createdAt
  if (!ref) return false
  const ts = new Date(ref).getTime()
  return Number.isFinite(ts) && now - ts > INACTIVE_AD_HIDE_MS
}
export function isListingPromoted(listing?: Pick<Listing, 'promotedUntil'> | null, nowMs = Date.now()) {
  if (!listing?.promotedUntil) return false
  const untilMs = new Date(listing.promotedUntil).getTime()
  return Number.isFinite(untilMs) && untilMs > nowMs
}
export function recordSignupBonus(tx: FirestoreTx, account: Account, amount: number, createdAt: string, kind: 'member' | 'booster') {
  const nextAvailable = (account.available || 0) + amount
  ensure(Number.isSafeInteger(nextAvailable) && nextAvailable >= 0, 'Saldo melebihi batas.', 409)
  const isBooster = kind === 'booster'
  const event = isBooster ? 'booster_signup_bonus' : 'signup_bonus'
  const promoEvent = isBooster ? 'booster_signup_bonus_promo' : 'signup_bonus_promo'
  const bonusRef = firestore.collection('ledger').doc(randomUUID())
  const expenseRef = firestore.collection('ledger').doc(randomUUID())
  const patch = isBooster
    ? { available: nextAvailable, boosterSignupBonusPaid: true, boosterSignupBonusAmount: amount, boosterSignupBonusPaidAt: createdAt }
    : { available: nextAvailable, signupBonusPaid: true, signupBonusAmount: amount, signupBonusPaidAt: createdAt }
  if (account.kycNik) {
    const collection = isBooster ? 'boosterSignupBonusNiks' : 'signupBonusNiks'
    const nikId = isBooster ? createHash('sha256').update(account.kycNik).digest('hex') : account.kycNik
    tx.set(firestore.collection(collection).doc(nikId), { accountId: account.id, amount, createdAt })
  }
  tx.set(bonusRef, { id: bonusRef.id, transactionId: null, accountId: account.id, event, available: amount, held: 0, created: createdAt })
  tx.set(expenseRef, { id: expenseRef.id, transactionId: null, accountId: null, event: promoEvent, available: -amount, held: 0, created: createdAt })
  return patch
}

export async function hasSignupBonusCapacity(tx: FirestoreTx, kind: 'member' | 'booster', recipientLimit: number) {
  if (kind !== 'booster' || recipientLimit <= 0) return true
  const snapshot = await tx.get(firestore.collection('ledger').where('event', '==', 'booster_signup_bonus'))
  return snapshot.size < recipientLimit
}

export function getSignupBonusState(config: Pick<MarketSettings, 'signupBonusEnabled' | 'signupBonusAmount' | 'signupBonusStartDate' | 'signupBonusEndDate'>, nowMs = Date.now()) {
  const enabled = config.signupBonusEnabled === true
  const amount = Math.max(0, Number(config.signupBonusAmount || 0))
  const startDate = (config.signupBonusStartDate || '').trim()
  const endDate = (config.signupBonusEndDate || '').trim()
  const dateRe = /^\d{4}-\d{2}-\d{2}$/
  const validDates = dateRe.test(startDate) && dateRe.test(endDate) && startDate <= endDate
  const startMs = validDates ? new Date(`${startDate}T00:00:00.000+07:00`).getTime() : NaN
  const endMs = validDates ? new Date(`${endDate}T23:59:59.999+07:00`).getTime() : NaN
  const validRange = Number.isFinite(startMs) && Number.isFinite(endMs)
  let status: 'disabled' | 'scheduled' | 'active' | 'expired' = 'disabled'
  if (enabled && amount > 0 && validRange) {
    if (nowMs < startMs) status = 'scheduled'
    else if (nowMs > endMs) status = 'expired'
    else status = 'active'
  }
  return {
    enabled,
    active: status === 'active',
    status,
    amount,
    startDate,
    endDate,
    startMs: validRange ? startMs : 0,
    endMs: validRange ? endMs : 0,
  }
}
export function autoHideInactiveBoosterListings(listings: Listing[]) {
  if (!listings.length) return
  const sellers = [...new Set(listings.map(l => l.sellerId))]
  void Promise.all([
    ...listings.map(l => firestore.collection('listings').doc(l.id).update({ active: false }).catch(() => {})),
    ...sellers.map(sId => {
      const alertId = Date.now() * 1000 + randomInt(0, 1000)
      return firestore.collection('activity').doc(String(alertId)).set({
        id: alertId, accountId: sId, transactionId: null, kind: 'account',
        label: 'Iklan layanan Anda disembunyikan otomatis karena akun tidak aktif selama 7 hari.',
        created: new Date().toISOString(),
      }).catch(() => {})
    }),
  ])
}

export async function locked<Result>(action: (tx: FirestoreTx) => Promise<Result>) {
  return firestore.runTransaction(action)
}

export async function fresh(tx: FirestoreTx, actor: Actor): Promise<Actor> {
  const snap = await tx.get(firestore.collection('accounts').doc(actor.id))
  const account = snap.data() as Account | undefined
  const isAdminAccount = actor.admin || actor.role === 'admin'
  ensure(account || isAdminAccount, 'Akun tidak ditemukan.', 404)
  return { ...(account || actor), suspended: false, admin: actor.admin }
}

function bankText(value: unknown) {
  const result = typeof value === 'string' ? value.trim() : ''
  ensure(result.length > 0, 'Rekening bank wajib diisi.')
  ensure(result.length <= 180, 'Rekening bank maksimal 180 karakter.')
  return result
}

export function normalizeBanks(rawBanks: unknown, fallbackBank?: unknown) {
  let items: unknown[] = []
  if (Array.isArray(rawBanks)) {
    items = rawBanks
  } else if (typeof rawBanks === 'string' && rawBanks.trim()) {
    try {
      const parsed = JSON.parse(rawBanks)
      items = Array.isArray(parsed) ? parsed : rawBanks.split(/\r?\n/)
    } catch {
      items = rawBanks.split(/\r?\n/)
    }
  } else if (typeof fallbackBank === 'string' && fallbackBank.trim()) {
    items = [fallbackBank]
  }
  const seen = new Set<string>()
  const banks: string[] = []
  for (const entry of items) {
    const cleaned = typeof entry === 'string' ? entry.trim() : ''
    if (!cleaned) continue
    const key = cleaned.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    banks.push(bankText(cleaned))
  }
  ensure(banks.length <= MAX_BANK_OPTIONS, `Maksimal ${MAX_BANK_OPTIONS} opsi rekening bank.`)
  return { bank: banks[0] || '', banks }
}

export function accountBanks(acc?: Pick<Account, 'bank' | 'banks'> | null): string[] {
  if (!acc) return []
  const list = Array.isArray(acc.banks) && acc.banks.length ? acc.banks : (acc.bank ? [acc.bank] : [])
  return [...new Set(list.map(item => String(item || '').trim()).filter(Boolean))].slice(0, MAX_BANK_OPTIONS)
}

export function settingsBanks(cfg?: Pick<MarketSettings, 'bank' | 'banks'> | null): string[] {
  if (!cfg) return []
  const list = Array.isArray(cfg.banks) && cfg.banks.length ? cfg.banks : (cfg.bank ? [cfg.bank] : [])
  return [...new Set(list.map(item => String(item || '').trim()).filter(Boolean))].slice(0, MAX_BANK_OPTIONS)
}

const CONFIG_TTL_MS = 120_000
let cachedConfig: { data: MarketSettings; expiresAt: number } | null = null
export function invalidateConfigCache() { cachedConfig = null }

export async function configuration(tx?: FirestoreTx): Promise<MarketSettings> {
  if (!tx && cachedConfig && Date.now() < cachedConfig.expiresAt) return cachedConfig.data
  try {
    const ref = firestore.collection('settings').doc('market')
    const snap = tx ? await tx.get(ref) : await ref.get()
    const stored = snap.data() as (Partial<MarketSettings> & { roleSwitchHours?: number }) | undefined
    let resolved: MarketSettings
    if (!stored) {
      resolved = defaults
    } else {
      const roleSwitchDays = typeof stored.roleSwitchDays === 'number'
        ? stored.roleSwitchDays
        : typeof stored.roleSwitchHours === 'number'
          ? Math.max(0, Math.round(stored.roleSwitchHours / 24))
          : defaults.roleSwitchDays
      const banks = settingsBanks({ bank: stored.bank || '', banks: stored.banks })
      resolved = { ...defaults, ...stored, roleSwitchDays, banks, bank: banks[0] || stored.bank || '' }
    }
    if (!tx) cachedConfig = { data: resolved, expiresAt: Date.now() + CONFIG_TTL_MS }
    return resolved
  } catch (error) {
    if (!tx && (isFirestoreQuotaError(error) || isFirestoreSetupError(error))) {
      return cachedConfig?.data || defaults
    }
    throw error
  }
}

export function announce(tx: FirestoreTx, recipients: (string | null | undefined)[], kind: string, label: string, transactionId?: string) {
  const unique = [...new Set(recipients.filter((item): item is string => !!item))]
  const now = new Date().toISOString()
  for (const accountId of unique) {
    const alertId = Date.now() * 1000 + randomInt(0, 1000)
    const ref = firestore.collection('activity').doc(String(alertId))
    tx.set(ref, { id: alertId, accountId, transactionId: transactionId || null, kind, label, created: now })
  }
}

export async function getDeal(dealId: string, actor: Actor, tx?: FirestoreTx): Promise<Deal> {
  if (!tx && isSqlConfigured()) {
    const sqlDeal = await getOrderDealSql(id(dealId), actor)
    if (sqlDeal) return sqlDeal
  }
  const ref = firestore.collection('transactions').doc(id(dealId))
  const snap = tx ? await tx.get(ref) : await ref.get()
  const deal = snap.data() as Deal | undefined
  ensure(deal && !(isSqlConfigured() && deal.kind === 'order') && (staff(actor) || deal.requesterId === actor.id || deal.partnerId === actor.id), 'Transaksi tidak ditemukan.', 404)
  return deal
}

const finalized = (deal: Deal) => deal.status === 'completed' || deal.status === 'cancelled'
const customerCash = (kind: Deal['kind']) => kind === 'deposit' || kind === 'withdrawal'
export const payerFor = (deal: Deal) => deal.kind === 'deposit' || deal.kind === 'merchant_deposit' ? deal.requesterId : deal.kind === 'withdrawal' ? deal.partnerId : deal.operatorId
const reviewerFor = (deal: Deal, actor: Actor) => deal.kind === 'merchant_deposit' ? actor.admin : deal.kind === 'deposit' ? actor.id === deal.partnerId : actor.id === deal.requesterId
export const heldAmount = (deal: Deal) => deal.kind === 'deposit' ? deal.amount - deal.fee : deal.amount
export const dealExpiresAt = (deal: Pick<Deal, 'status' | 'kind' | 'proofType' | 'expiresAt' | 'createdAt'>) => {
  if (deal.status === 'active' && deal.kind === 'deposit' && !deal.proofType) {
    return deal.expiresAt || null
  }
  if (deal.status !== 'pending') return null
  if (deal.expiresAt) return deal.expiresAt
  return new Date(new Date(deal.createdAt).getTime() + PENDING_EXPIRY_MS).toISOString()
}

function activeGuardKey(deal: Pick<Deal, 'kind' | 'requesterId' | 'listingId'>) {
  return deal.kind === 'order'
    ? firestore.collection('activeOrders').doc(`${deal.requesterId}_${deal.listingId}`)
    : firestore.collection('activeCash').doc(`${deal.requesterId}_${deal.kind}`)
}

function applyMovement(tx: FirestoreTx, deal: Deal, account: Account, availableDelta: number, heldDelta: number, event: string) {
  const nextAvail = account.available + availableDelta
  const nextHeld = account.held + heldDelta
  ensure(nextAvail >= 0 && nextAvail <= 9007199254740991, availableDelta < 0 ? 'Saldo tersedia tidak mencukupi.' : 'Saldo tidak dapat diproses.', 409)
  ensure(nextHeld >= 0 && nextHeld <= 9007199254740991, 'Saldo tertahan tidak valid.', 409)
  const movementAt = new Date().toISOString()
  account.available = nextAvail
  account.held = nextHeld
  account.lastActiveAt = movementAt
  tx.update(firestore.collection('accounts').doc(account.id), { available: nextAvail, held: nextHeld, lastActiveAt: movementAt })
  const ledgerRef = firestore.collection('ledger').doc(randomUUID())
  tx.set(ledgerRef, { id: ledgerRef.id, transactionId: deal.id, accountId: account.id, event, available: availableDelta, held: heldDelta, created: movementAt })
}

async function syncSqlAccountBalances(accounts: Iterable<Account>) {
  if (!isSqlConfigured()) return
  const uniqueAccounts = [...new Map([...accounts].map(account => [account.id, account])).values()]
  if (!uniqueAccounts.length) return
  await db.transaction(async tx => {
    for (const account of uniqueAccounts) {
      const [current] = await tx.select({ lastActiveAt: sqlAccounts.lastActiveAt })
        .from(sqlAccounts).where(eq(sqlAccounts.id, account.id)).for('update').limit(1)
      if (!current) continue
      const updatedAt = account.lastActiveAt ? new Date(account.lastActiveAt) : new Date()
      if (Number.isFinite(current.lastActiveAt?.getTime()) && updatedAt < current.lastActiveAt!) continue
      await tx.update(sqlAccounts).set({
        available: account.available,
        held: account.held,
        lastActiveAt: updatedAt,
      }).where(eq(sqlAccounts.id, account.id))
    }
  })
}

function settle(tx: FirestoreTx, deal: Deal, release: boolean, accountMap: Map<string, Account>) {
  const held = heldAmount(deal)
  if (deal.holderId && held > 0) {
    const holder = accountMap.get(deal.holderId)
    ensure(holder, 'Akun pemilik saldo tidak ditemukan.', 404)
    applyMovement(tx, deal, holder, release ? 0 : held, -held, release ? 'release' : 'refund')
  }
  if (!release) return
  if (deal.kind === 'deposit') {
    if (deal.beneficiaryId && held > 0) {
      const beneficiary = accountMap.get(deal.beneficiaryId)
      ensure(beneficiary, 'Akun penerima tidak ditemukan.', 404)
      applyMovement(tx, deal, beneficiary, held, 0, 'credit')
    }
    return
  }
  if (deal.kind === 'withdrawal') {
    if (deal.beneficiaryId) {
      const beneficiary = accountMap.get(deal.beneficiaryId)
      ensure(beneficiary, 'Akun merchant tidak ditemukan.', 404)
      applyMovement(tx, deal, beneficiary, deal.amount, 0, 'credit')
    }
    return
  }
  if (deal.beneficiaryId) {
    const beneficiary = accountMap.get(deal.beneficiaryId)
    ensure(beneficiary, 'Akun penerima tidak ditemukan.', 404)
    applyMovement(tx, deal, beneficiary, deal.amount - deal.fee, 0, 'credit')
  }
  if (deal.referrerId && deal.commission) {
    const referrer = accountMap.get(deal.referrerId)
    if (referrer) applyMovement(tx, deal, referrer, deal.commission, 0, 'commission')
  }
  if (deal.fee > deal.commission) {
    const feeRef = firestore.collection('ledger').doc(randomUUID())
    tx.set(feeRef, { id: feeRef.id, transactionId: deal.id, accountId: null, event: 'fee', available: deal.fee - deal.commission, held: 0, created: new Date().toISOString() })
  }
  if (deal.kind === 'merchant_deposit' || deal.kind === 'merchant_withdrawal') {
    const mRef = firestore.collection('ledger').doc(randomUUID())
    tx.set(mRef, { id: mRef.id, transactionId: deal.id, accountId: null, event: deal.kind, available: deal.kind === 'merchant_deposit' ? -deal.amount : deal.amount, held: 0, created: new Date().toISOString() })
  }
}

const SWEEP_THROTTLE_MS = 90_000
let lastSweepAt = 0
let activeSweep: Promise<void> | null = null

export async function sweepExpiredPending() {
  if (Date.now() - lastSweepAt < SWEEP_THROTTLE_MS) return
  if (activeSweep) return activeSweep
  activeSweep = (async () => {
    try {
      if (isSqlConfigured()) await sweepExpiredOrdersSql()
      const nowIso = new Date().toISOString()
      let dueDocs: Array<{ ref: FirebaseFirestore.DocumentReference }> = []
      try {
        const dueSnap = await firestore.collection('transactions')
          .where('status', '==', 'pending')
          .where('expiresAt', '<=', nowIso)
          .limit(20)
          .get()
        dueDocs = dueSnap.docs.filter(doc => (doc.data() as Deal | undefined)?.kind !== 'order')
      } catch (error) {
        if (!isMissingIndexError(error)) throw error
        const pendingSnap = await firestore.collection('transactions')
          .where('status', '==', 'pending')
          .get()
        dueDocs = pendingSnap.docs
          .filter(doc => {
            const d = doc.data() as Deal | undefined
            return d && d.kind !== 'order' && (!d.expiresAt || d.expiresAt <= nowIso)
          })
          .slice(0, 20)
      }
      try {
        const depSnap = await firestore.collection('transactions')
          .where('status', '==', 'active')
          .where('kind', '==', 'deposit')
          .limit(20)
          .get()
        const expiredDeposits = depSnap.docs.filter(doc => {
          const d = doc.data() as Deal | undefined
          return d && !d.proofType && !!d.expiresAt && d.expiresAt <= nowIso
        })
        dueDocs = [...dueDocs, ...expiredDeposits].slice(0, 25)
      } catch (error) {
        if (!isMissingIndexError(error) && !isFirestoreQuotaError(error) && !isFirestoreSetupError(error)) throw error
      }
      lastSweepAt = Date.now()
      if (!dueDocs.length) return
      let expiredAccounts: Account[] = []
      await locked(async tx => {
        const deals: Deal[] = []
        for (const doc of dueDocs) {
          const snap = await tx.get(doc.ref)
          const d = snap.data() as Deal | undefined
          if (!d) continue
          const expiredPending = d.status === 'pending' && (!d.expiresAt || d.expiresAt <= nowIso)
          const expiredDeposit = d.status === 'active' && d.kind === 'deposit' && !d.proofType && !!d.expiresAt && d.expiresAt <= nowIso
          if (expiredPending || expiredDeposit) deals.push(d)
        }
        if (!deals.length) return
        const accountIds = [...new Set(deals.map(d => d.holderId).filter((x): x is string => !!x))]
        const accountMap = new Map<string, Account>()
        for (const aid of accountIds) {
          const aSnap = await tx.get(firestore.collection('accounts').doc(aid))
          if (aSnap.exists) accountMap.set(aid, aSnap.data() as Account)
        }
        const now = new Date().toISOString()
        for (const deal of deals) {
          settle(tx, deal, false, accountMap)
          tx.update(firestore.collection('transactions').doc(deal.id), { status: 'cancelled', updatedAt: now })
          tx.delete(activeGuardKey(deal))
          const reasonMsg = deal.kind === 'deposit' && deal.status === 'active'
            ? `${deal.title} dibatalkan otomatis (melewati batas waktu upload bukti).`
            : `${deal.title} dibatalkan otomatis (melewati batas waktu 15 menit).`
          announce(tx, [deal.requesterId, deal.partnerId, deal.operatorId], 'transaction', reasonMsg, deal.id)
        }
        expiredAccounts = [...accountMap.values()]
      })
      await syncSqlAccountBalances(expiredAccounts)
      invalidateCatalogCache()
    } catch (error) {
      if (isFirestoreQuotaError(error) || isFirestoreSetupError(error)) {
        lastSweepAt = Date.now()
        return
      }
      throw error
    } finally {
      activeSweep = null
    }
  })()
  return activeSweep
}

export async function createDeal(actor: Actor, data: Fields) {
  if (data.kind === 'order' && isSqlConfigured()) {
    const result = await createOrderSql(actor, data)
    invalidateOnboardCache(actor.id)
    invalidateCatalogCache()
    return result
  }
  await sweepExpiredPending()
  const requestKey = id(data.key)
  const result = await locked(async tx => {
    const current = await fresh(tx, actor)
    const changedAccounts: Account[] = []
    const reqKeyRef = firestore.collection('requestKeys').doc(`${actor.id}_${requestKey}`)
    const reqKeySnap = await tx.get(reqKeyRef)
    if (reqKeySnap.exists) return { id: reqKeySnap.data()!.dealId as string, kind: '', changedAccounts }

    const kind = data.kind as Deal['kind']
    ensure(Object.hasOwn(dealNames, kind), 'Jenis transaksi tidak dikenal.')
    const config = await configuration(tx)
    const now = new Date()
    const nowIso = now.toISOString()
    const expiresAt = new Date(now.getTime() + PENDING_EXPIRY_MS).toISOString()
    const dealId = randomUUID()
    let deal: Deal

    if (kind === 'order') {
      ensure(member(current), 'Akun ini tidak dapat memesan jasa.', 403)
      const listingId = id(data.listingId)
      const guardRef = firestore.collection('activeOrders').doc(`${actor.id}_${listingId}`)
      const [listingSnap, guardSnap] = await Promise.all([
        tx.get(firestore.collection('listings').doc(listingId)),
        tx.get(guardRef),
      ])
      ensure(!guardSnap.exists, 'Anda masih memiliki pesanan berjalan untuk layanan ini.', 409)
      const listing = listingSnap.data() as Listing | undefined
      ensure(listing?.active, 'Layanan tidak tersedia.', 404)
      const isOtherListing = listing.listingType === 'other'
      const sellerSnap = await tx.get(firestore.collection('accounts').doc(listing.sellerId))
      const seller = sellerSnap.data() as Account | undefined
      const sellerRoleAllowed = isOtherListing ? ['booster', 'merchant'].includes(seller?.role || '') : seller?.role === 'booster'
      ensure(seller && sellerRoleAllowed && (seller.role !== 'merchant' || seller.kyc === 'approved'), 'Layanan tidak tersedia.', 404)
      ensure(!isAccountInactiveTooLong(seller), 'Layanan disembunyikan karena penyedia tidak aktif lebih dari 7 hari.', 404)
      ensure(seller.id !== actor.id, 'Tidak dapat memesan jasa sendiri.')

      const [buyerTxSnap, sellerTxSnap] = await Promise.all([
        tx.get(firestore.collection('transactions').where('requesterId', '==', actor.id)),
        tx.get(firestore.collection('transactions').where('partnerId', '==', seller.id)),
      ])
      const activeBuyerOrders = buyerTxSnap.docs
        .map(d => d.data() as Deal)
        .filter(d => d.kind === 'order' && ACTIVE_ORDER_STATUSES.includes(d.status))
      ensure(activeBuyerOrders.length < MAX_BUYER_ACTIVE_ORDERS, 'Anda hanya dapat memiliki maksimal 3 pesanan aktif. Selesaikan atau batalkan pesanan sebelumnya terlebih dahulu.', 409)
      const activeSellerOrders = sellerTxSnap.docs
        .map(d => d.data() as Deal)
        .filter(d => d.kind === 'order' && ACTIVE_ORDER_STATUSES.includes(d.status))
      ensure(activeSellerOrders.length < MAX_BOOSTER_ACTIVE_ORDERS, 'Penyedia layanan ini sedang mencapai batas maksimal 5 pesanan aktif. Silakan pilih penyedia lain.', 409)

      const referrerId = current.referredBy && current.referredBy !== seller.id ? current.referredBy : null
      let eligibleReferrer: Account | undefined
      if (referrerId) {
        const refSnap = await tx.get(firestore.collection('accounts').doc(referrerId))
        const refAcc = refSnap.data() as Account | undefined
        if (canRefer(refAcc)) eligibleReferrer = refAcc
      }

      const price = listing.price
      const fee = Math.floor(price * config.feeBps / 10000)
      const commission = eligibleReferrer ? Math.floor(price * config.referralBps / 10000) : 0
      deal = {
        id: dealId, key: requestKey, kind, status: 'pending',
        requesterId: actor.id, partnerId: seller.id, operatorId: null, listingId: listing.id,
        listingType: isOtherListing ? 'other' : 'joki',
        title: listing.title, detail: text(data.detail, 1500), amount: price,
        holderId: actor.id, beneficiaryId: seller.id, fee, commission,
        referrerId: eligibleReferrer?.id || null, bank: '', banks: [], phone: '',
        durationHours: listing.durationHours, workDeadline: null,
        proofType: null, proofDigest: null, proofReviewedAt: null, bankReference: null,
        expiresAt, createdAt: nowIso, updatedAt: nowIso,
      }
      const holderMap = new Map([[current.id, { ...current }]])
      const holder = holderMap.get(current.id)!
      applyMovement(tx, deal, holder, -deal.amount, deal.amount, 'hold')
      changedAccounts.push(holder)
      tx.set(guardRef, { dealId, createdAt: nowIso })
    } else {
      ensure(config.cashEnabled, 'Transfer bank belum diaktifkan oleh admin.', 503)
      if (kind === 'withdrawal' || kind === 'merchant_withdrawal') ensure(current.kyc === 'approved', 'Verifikasi identitas diperlukan untuk menarik saldo.', 403)
      const minAmount = kind === 'merchant_deposit' ? Math.max(1000, config.merchantMinDeposit || 10_000) : 10_000
      ensure(typeof data.amount === 'number' && Number.isSafeInteger(data.amount) && data.amount >= minAmount && data.amount <= 100_000_000,
        kind === 'merchant_deposit' ? `Nominal deposit merchant minimal Rp${new Intl.NumberFormat('id-ID').format(minAmount)}.` : 'Nominal harus antara Rp10.000 hingga Rp100.000.000.')
      const amount = data.amount
      const contact = text(data.phone, 24, 8)
      ensure(/^\+?[\d -]{8,23}$/.test(contact), 'Nomor HP tidak valid.')
      const guardRef = firestore.collection('activeCash').doc(`${actor.id}_${kind}`)
      const guardSnap = await tx.get(guardRef)
      ensure(!guardSnap.exists, 'Masih ada permintaan serupa yang sedang berjalan.', 409)

      if (customerCash(kind)) {
        ensure(member(current), 'Transaksi ini khusus pemain dan penjoki.', 403)
        const merchantSnap = await tx.get(firestore.collection('accounts').doc(id(data.merchantId)))
        const merchant = merchantSnap.data() as Account | undefined
        const mBanks = accountBanks(merchant)
        ensure(merchant && merchant.role === 'merchant' && merchant.advertised && merchant.kyc === 'approved' && mBanks.length > 0, 'Merchant tidak tersedia.', 404)
        ensure(!isAccountInactiveTooLong(merchant), 'Iklan merchant disembunyikan karena merchant tidak aktif lebih dari 7 hari.', 404)
        const depositing = kind === 'deposit'
        const payoutBanks = accountBanks(current)
        if (!depositing) ensure(payoutBanks.length > 0, 'Tambahkan rekening bank di Profil sebelum mengajukan penarikan.')
        const feeBps = depositing ? (merchant.depositFeeBps || 0) : (merchant.withdrawalFeeBps || 0)
        const fee = Math.floor(amount * feeBps / 10000)
        ensure(amount - fee > 0, 'Nominal setelah potongan merchant harus lebih dari 0.')
        const minMerchantAmount = depositing ? (merchant.merchantMinDeposit || 10000) : (merchant.merchantMinWithdrawal || 10000)
        ensure(amount >= minMerchantAmount, `Nominal minimal transaksi untuk merchant ini adalah Rp${new Intl.NumberFormat('id-ID').format(minMerchantAmount)}.`)
        let chosenDepositBank = mBanks[0]
        if (depositing && typeof data.bank === 'string' && data.bank.trim()) {
          const requestedBank = bankText(data.bank)
          ensure(mBanks.includes(requestedBank), 'Rekening bank yang dipilih tidak tersedia pada merchant ini.')
          chosenDepositBank = requestedBank
        }
        const targetBank = depositing ? chosenDepositBank : payoutBanks[0]
        const depositExpiresAt = depositing ? new Date(now.getTime() + DEPOSIT_PROOF_EXPIRY_MS).toISOString() : expiresAt
        deal = {
          id: dealId, key: requestKey, kind, status: depositing ? 'active' : 'pending',
          requesterId: actor.id, partnerId: merchant.id, operatorId: null, listingId: null,
          title: `${dealNames[kind]} · ${merchant.name}`, detail: '', amount,
          holderId: depositing ? merchant.id : actor.id, beneficiaryId: depositing ? actor.id : merchant.id,
          fee, commission: 0, referrerId: null,
          bank: targetBank, banks: [targetBank], phone: contact,
          durationHours: null, workDeadline: null,
          proofType: null, proofDigest: null, proofReviewedAt: null, bankReference: null,
          expiresAt: depositExpiresAt, createdAt: nowIso, updatedAt: nowIso,
        }
        const holderAccount = depositing ? { ...merchant } : { ...current }
        const hold = heldAmount(deal)
        if (hold > 0) {
          applyMovement(tx, deal, holderAccount, -hold, hold, 'hold')
          changedAccounts.push(holderAccount)
        }
      } else {
        ensure(!staff(current) && current.role === 'merchant' && current.kyc === 'approved', 'Hanya merchant terverifikasi yang dapat mengajukan transaksi ke admin.', 403)
        const depositing = kind === 'merchant_deposit'
        const merchantBanks = accountBanks(current)
        ensure(depositing || merchantBanks.length > 0, 'Tambahkan rekening bank di Profil sebelum mengajukan penarikan.', 400)
        const bankFromMerchant = depositing ? bankText(data.bank) : merchantBanks[0]
        const platformBanks = settingsBanks(config)
        ensure(platformBanks.length > 0, 'Rekening platform belum dikonfigurasi.', 503)
        deal = {
          id: dealId, key: requestKey, kind, status: 'pending',
          requesterId: actor.id, partnerId: null, operatorId: null, listingId: null,
          title: `${dealNames[kind]} · ${current.name}`, detail: depositing ? bankFromMerchant : '', amount,
          holderId: depositing ? null : actor.id, beneficiaryId: depositing ? actor.id : null,
          fee: 0, commission: 0, referrerId: null,
          bank: depositing ? platformBanks[0] : bankFromMerchant,
          banks: depositing ? platformBanks : [bankFromMerchant],
          phone: contact,
          durationHours: null, workDeadline: null,
          proofType: null, proofDigest: null, proofReviewedAt: null, bankReference: null,
          expiresAt, createdAt: nowIso, updatedAt: nowIso,
        }
        if (!depositing) {
          const holderAccount = { ...current }
          applyMovement(tx, deal, holderAccount, -deal.amount, deal.amount, 'hold')
          changedAccounts.push(holderAccount)
        }
      }
      tx.set(guardRef, { dealId, createdAt: nowIso })
    }

    tx.set(firestore.collection('transactions').doc(dealId), deal)
    tx.set(reqKeyRef, { dealId, createdAt: nowIso })
    const createMsg = deal.kind === 'deposit'
      ? `${deal.title} dibuat — silakan transfer ke rekening merchant dan unggah bukti pembayaran.`
      : `${deal.title} dibuat.`
    announce(tx, [deal.requesterId, deal.partnerId], 'transaction', createMsg, deal.id)
    if (!deal.partnerId) announce(tx, [deal.requesterId], 'admin_queue', 'Permintaan transfer merchant menunggu persetujuan admin.', deal.id)
    return { id: deal.id, kind: deal.kind, changedAccounts }
  })
  await syncSqlAccountBalances(result.changedAccounts)
  invalidateOnboardCache(actor.id)
  if (result.kind === 'order') invalidateCatalogCache()
  return { id: result.id }
}

export function dealActions(deal: Deal, actor: Actor) {
  const actions = new Set<string>()
  const requester = actor.id === deal.requesterId
  const partner = actor.id === deal.partnerId
  if (deal.kind === 'order') {
    if (deal.status === 'pending' && partner) actions.add('accept')
    if (deal.status === 'active' && partner) actions.add('finish')
    if (deal.status === 'confirmation' && requester) actions.add('confirm')
    if (deal.status === 'completed' && requester) actions.add('review')
  } else {
    if (deal.status === 'pending' && (customerCash(deal.kind) ? partner : actor.admin)) actions.add('accept')
    if (deal.status === 'active' && payerFor(deal) === actor.id) actions.add('proof')
    if (deal.status === 'confirmation' && reviewerFor(deal, actor)) actions.add('verify_proof')
  }
  if (deal.status === 'pending' && (requester || partner || (actor.admin && !customerCash(deal.kind) && deal.kind !== 'order'))) actions.add('cancel')
  if (deal.status === 'active' && deal.kind === 'deposit' && !deal.proofType && (requester || partner)) actions.add('cancel')
  if (['pending', 'active', 'confirmation'].includes(deal.status) && (requester || partner)) actions.add('dispute')
  if (deal.status === 'disputed' && staff(actor) && (deal.kind === 'order' || actor.admin)) {
    actions.add('refund')
    if (deal.kind === 'order' || deal.proofType) actions.add('release')
  }
  return [...actions]
}

export async function updateDeal(actor: Actor, dealId: string, data: Fields) {
  if (isSqlConfigured() && await isSqlOrder(id(dealId))) {
    await updateOrderSql(actor, id(dealId), data)
    invalidateCatalogCache()
    return
  }
  await sweepExpiredPending()
  let updatedAccounts: Account[] = []
  await locked(async tx => {
    const current = await fresh(tx, actor)
    const deal = await getDeal(dealId, current, tx)
    const action = text(data.action, 25, 1)
    ensure(dealActions(deal, current).includes(action) && action !== 'proof', 'Aksi tidak tersedia pada status ini.', 409)

    if (action === 'review') {
      const reviewRef = firestore.collection('reviews').doc(deal.id)
      const existing = await tx.get(reviewRef)
      ensure(!existing.exists, 'Ulasan sudah dibuat untuk transaksi ini.', 409)
      tx.set(reviewRef, {
        transactionId: deal.id, sellerId: deal.partnerId!, buyerId: actor.id,
        rating: integer(data.rating, 5, 1), body: text(data.body, 800, 3), createdAt: new Date().toISOString(),
      })
      announce(tx, [deal.partnerId], 'review', 'Ulasan baru diterima.', deal.id)
      invalidateCatalogCache()
      return
    }

    const isSettlement = !['accept', 'finish', 'dispute'].includes(action)
    const accountMap = new Map<string, Account>()
    if (action === 'accept' && deal.kind === 'order') {
      const boosterSnap = await tx.get(firestore.collection('transactions').where('partnerId', '==', actor.id))
      const acceptedOrders = boosterSnap.docs
        .map(d => d.data() as Deal)
        .filter(d => d.id !== deal.id && d.kind === 'order' && ACCEPTED_ORDER_STATUSES.includes(d.status))
      ensure(acceptedOrders.length < MAX_BOOSTER_ACTIVE_ORDERS, 'Penjoki hanya dapat menerima maksimal 5 pesanan aktif secara bersamaan.', 409)
    }
    if (isSettlement) {
      const ids = [...new Set([deal.holderId, deal.beneficiaryId, deal.referrerId].filter((x): x is string => !!x))]
      for (const aid of ids) {
        const snap = await tx.get(firestore.collection('accounts').doc(aid))
        if (snap.exists) accountMap.set(aid, snap.data() as Account)
      }
    }

    const now = new Date()
    const nowIso = now.toISOString()
    const changes: Partial<Deal> = { updatedAt: nowIso }

    if (action === 'accept') {
      changes.status = 'active'
      changes.expiresAt = null
      if (deal.kind === 'order' && deal.durationHours) changes.workDeadline = new Date(now.getTime() + deal.durationHours * 3600 * 1000).toISOString()
      if (!deal.partnerId && deal.kind !== 'order') changes.operatorId = actor.id
    } else if (action === 'finish') {
      changes.status = 'confirmation'
    } else if (action === 'dispute') {
      changes.status = 'disputed'
    } else {
      const release = ['confirm', 'verify_proof', 'release'].includes(action)
      if (action !== 'cancel' && deal.kind !== 'order') ensure(data.checked === true, 'Konfirmasi pemeriksaan mutasi bank terlebih dahulu.')
      if (deal.kind !== 'order' && release) {
        ensure(deal.proofType, 'Bukti pembayaran wajib ada.')
        changes.proofReviewedAt = nowIso
      }
      settle(tx, deal, release, accountMap)
      updatedAccounts = [...accountMap.values()]
      changes.status = release ? 'completed' : 'cancelled'
      tx.delete(activeGuardKey(deal))
    }

    if (['dispute', 'refund', 'release'].includes(action)) {
      const msgRef = firestore.collection('messages').doc(randomUUID())
      tx.set(msgRef, {
        id: msgRef.id, transactionId: deal.id, authorId: actor.id, authorName: current.name,
        body: `${action === 'dispute' ? 'Banding' : 'Keputusan'}: ${text(data.body, 1500, 8)}`, createdAt: nowIso,
      })
    }

    tx.update(firestore.collection('transactions').doc(deal.id), changes)
    const nextStatus = changes.status!
    const labels = { pending: 'menunggu', active: 'diterima', confirmation: 'menunggu konfirmasi', disputed: 'diajukan banding', completed: 'selesai', cancelled: 'dibatalkan' }
    announce(tx, [deal.requesterId, deal.partnerId, deal.operatorId, changes.operatorId || null, nextStatus === 'completed' ? deal.referrerId : null], 'transaction', `${deal.title} ${labels[nextStatus]}.`, deal.id)
    if (nextStatus === 'disputed') announce(tx, [deal.requesterId], deal.kind === 'order' ? 'staff_queue' : 'admin_queue', 'Banding transaksi menunggu peninjauan.', deal.id)
    if (nextStatus === 'completed' && deal.commission) announce(tx, [deal.referrerId], 'referral', 'Komisi referral masuk ke saldo Anda.')
  })
  await syncSqlAccountBalances(updatedAccounts)
  if (['accept', 'finish', 'dispute', 'confirm', 'cancel', 'refund', 'release'].includes(String(data.action || ''))) invalidateCatalogCache()
}

export async function sendMessage(actor: Actor, dealId: string, data: Fields) {
  if (isSqlConfigured() && await isSqlOrder(id(dealId))) {
    await sendOrderMessageSql(actor, id(dealId), data)
    return
  }
  await sweepExpiredPending()
  return locked(async tx => {
    const current = await fresh(tx, actor)
    const deal = await getDeal(dealId, current, tx)
    ensure(!finalized(deal) && (!staff(current) || deal.status === 'disputed' || deal.operatorId === current.id), 'Chat tidak tersedia untuk transaksi ini.', 403)
    const msgRef = firestore.collection('messages').doc(randomUUID())
    tx.set(msgRef, {
      id: msgRef.id, transactionId: deal.id, authorId: actor.id, authorName: current.name,
      body: text(data.body, 1500, 1), createdAt: new Date().toISOString(),
    })
    announce(tx, [deal.requesterId, deal.partnerId, deal.operatorId].filter(item => item !== actor.id), 'message', `Pesan baru · ${deal.title}`, deal.id)
  })
}

export async function uploadProof(actor: Actor, dealId: string, file: File, rawReference?: unknown) {
  ensure(file.size > 8 && file.size <= 3 * 1024 * 1024, 'Ukuran bukti maksimal 3 MB.')
  const image = Buffer.from(await file.arrayBuffer())
  const type = image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'image/png' : image[0] === 255 && image[1] === 216 && image[2] === 255 ? 'image/jpeg' : null
  ensure(type, 'Gunakan gambar PNG atau JPG.')
  const digest = createHash('sha256').update(image).digest('hex')
  const rawRefStr = typeof rawReference === 'string' ? rawReference.trim() : ''
  const reference = rawRefStr ? text(rawRefStr, 90, 5).toUpperCase().replace(/\s+/g, '') : null
  if (reference) ensure(/^[A-Z0-9-]{5,80}$/.test(reference), 'ID referensi bank tidak valid.')
  await sweepExpiredPending()

  await locked(async tx => {
    const current = await fresh(tx, actor)
    const deal = await getDeal(dealId, current, tx)
    ensure(dealActions(deal, current).includes('proof'), 'Bukti tidak dapat dikirim pada status ini.', 409)
    const digestRef = firestore.collection('proofDigests').doc(digest)
    const bankRef = reference ? firestore.collection('bankReferences').doc(reference) : null
    const [digestSnap, bankSnap] = await Promise.all([
      tx.get(digestRef),
      bankRef ? tx.get(bankRef) : Promise.resolve(null),
    ])
    ensure(!digestSnap.exists && (!bankSnap || !bankSnap.exists), 'Bukti atau referensi bank sudah pernah digunakan.', 409)

    await bucket().file(`payment-proofs/${deal.id}`).save(image, { resumable: false, metadata: { contentType: type } })

    const nowIso = new Date().toISOString()
    tx.set(digestRef, { dealId: deal.id, createdAt: nowIso })
    if (bankRef) tx.set(bankRef, { dealId: deal.id, createdAt: nowIso })
    tx.update(firestore.collection('transactions').doc(deal.id), {
      proofType: type, proofDigest: digest, bankReference: reference, status: 'confirmation', expiresAt: null, updatedAt: nowIso,
    })
    announce(tx, [deal.requesterId, deal.partnerId, deal.operatorId], 'proof', 'Bukti pembayaran dikirim untuk diperiksa.', deal.id)
    if (deal.kind === 'merchant_deposit') announce(tx, [deal.requesterId], 'admin_queue', 'Bukti deposit merchant siap diperiksa.', deal.id)
  })
}

function buildSellerOrderStats(uniqueIds: string[], counts: Map<string, { completed: number; failed: number; active: number }>) {
  const result = new Map<string, { completedOrders: number; winRate: number | null; activeOrders: number; maxActiveOrders: number; slotFull: boolean }>()
  for (const sellerId of uniqueIds) {
    const entry = counts.get(sellerId) || { completed: 0, failed: 0, active: 0 }
    const resolved = entry.completed + entry.failed
    result.set(sellerId, {
      completedOrders: entry.completed,
      winRate: resolved > 0 ? Math.round((entry.completed / resolved) * 100) : null,
      activeOrders: entry.active,
      maxActiveOrders: MAX_BOOSTER_ACTIVE_ORDERS,
      slotFull: entry.active >= MAX_BOOSTER_ACTIVE_ORDERS,
    })
  }
  return result
}

export async function computeSellerOrderStats(sellerIds: string[]) {
  const counts = new Map<string, { completed: number; failed: number; active: number }>()
  const uniqueIds = [...new Set(sellerIds.filter(Boolean))]
  if (isSqlConfigured() && uniqueIds.length) {
    const rows = await db.select({ partnerId: sqlTransactions.partnerId, status: sqlTransactions.status, workDeadline: sqlTransactions.workDeadline })
      .from(sqlTransactions)
      .where(and(inArray(sqlTransactions.partnerId, uniqueIds), eq(sqlTransactions.kind, 'order')))
    for (const row of rows) {
      if (!row.partnerId) continue
      const entry = counts.get(row.partnerId) || { completed: 0, failed: 0, active: 0 }
      if (row.status === 'completed') entry.completed += 1
      else if (row.status === 'cancelled' && !!row.workDeadline) entry.failed += 1
      if (ACTIVE_ORDER_STATUSES.includes(row.status as Deal['status'])) entry.active += 1
      counts.set(row.partnerId, entry)
    }
    return buildSellerOrderStats(uniqueIds, counts)
  }
  for (let i = 0; i < uniqueIds.length; i += 30) {
    const chunk = uniqueIds.slice(i, i + 30)
    const snap = await firestore.collection('transactions').where('partnerId', 'in', chunk).get()
    for (const doc of snap.docs) {
      const d = doc.data() as Deal
      if (d.kind !== 'order' || !d.partnerId) continue
      const entry = counts.get(d.partnerId) || { completed: 0, failed: 0, active: 0 }
      if (d.status === 'completed') entry.completed += 1
      else if (d.status === 'cancelled' && !!d.workDeadline) entry.failed += 1
      if (ACTIVE_ORDER_STATUSES.includes(d.status)) entry.active += 1
      counts.set(d.partnerId, entry)
    }
  }
  return buildSellerOrderStats(uniqueIds, counts)
}

const CATALOG_TTL_MS = 120_000
let cachedCatalog: { data: { listings: unknown[]; otherListings: unknown[]; promo: string; signupBonus?: unknown; boosterSignupBonus?: unknown; supportContact?: { email: string; phone: string; whatsapp: string; social?: Record<string, string> } }; expiresAt: number } | null = null
export function invalidateCatalogCache() { cachedCatalog = null }

export async function catalog() {
  if (cachedCatalog && Date.now() < cachedCatalog.expiresAt) return cachedCatalog.data
  const getListings = async () => {
    try {
      const snap = await firestore.collection('listings').where('active', '==', true).orderBy('createdAt', 'desc').limit(180).get()
      return snap.docs.map(doc => doc.data() as Listing)
    } catch (error) {
      if (!isMissingIndexError(error)) throw error
      const snap = await firestore.collection('listings').where('active', '==', true).get()
      return snap.docs
        .map(doc => doc.data() as Listing)
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
        .slice(0, 180)
    }
  }
  let rawListings: Listing[]
  let config: MarketSettings
  try {
    ;[rawListings, config] = await Promise.all([
      getListings(),
      configuration(),
    ])
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      return cachedCatalog?.data || { listings: [], otherListings: [], promo: cachedConfig?.data.promo || defaults.promo }
    }
    if (!isFirestoreSetupError(error)) throw error
    console.warn('[JokiHub] Cloud Firestore belum aktif — menampilkan katalog contoh.')
    return { listings: [], otherListings: [], promo: defaults.promo }
  }
  try {
    const sellerIds = [...new Set(rawListings.map(l => l.sellerId))]
    const sellers = new Map<string, Account>()
    for (let i = 0; i < sellerIds.length; i += 30) {
      const chunk = sellerIds.slice(i, i + 30)
      const snap = await firestore.collection('accounts').where('id', 'in', chunk).get()
      for (const doc of snap.docs) sellers.set(doc.id, doc.data() as Account)
    }

    const inactiveStaleListings: Listing[] = []
    const visible = rawListings.filter(l => {
      const s = sellers.get(l.sellerId)
      const isOther = l.listingType === 'other'
      const roleAllowed = isOther ? ['booster', 'merchant'].includes(s?.role || '') : s?.role === 'booster'
      if (!s || !roleAllowed || (s.role === 'merchant' && s.kyc !== 'approved')) return false
      if (isAccountInactiveTooLong(s)) {
        inactiveStaleListings.push(l)
        return false
      }
      return true
    }).slice(0, 140)
    if (inactiveStaleListings.length) autoHideInactiveBoosterListings(inactiveStaleListings)

    const visibleSellerIds = [...new Set(visible.map(l => l.sellerId))]
    const getReviewStats = async () => {
      const stats = new Map<string, { sum: number; count: number }>()
      if (isSqlConfigured() && visibleSellerIds.length) {
        const rows = await db.select({ sellerId: sqlReviews.sellerId, rating: sqlReviews.rating }).from(sqlReviews)
          .where(inArray(sqlReviews.sellerId, visibleSellerIds))
        for (const row of rows) {
          const cur = stats.get(row.sellerId) || { sum: 0, count: 0 }
          cur.sum += row.rating
          cur.count += 1
          stats.set(row.sellerId, cur)
        }
        return stats
      }
      for (let i = 0; i < visibleSellerIds.length; i += 30) {
        const chunk = visibleSellerIds.slice(i, i + 30)
        const rSnap = await firestore.collection('reviews').where('sellerId', 'in', chunk).get()
        for (const doc of rSnap.docs) {
          const r = doc.data() as { sellerId?: string; rating?: number }
          if (!r.sellerId) continue
          const cur = stats.get(r.sellerId) || { sum: 0, count: 0 }
          cur.sum += r.rating || 0
          cur.count += 1
          stats.set(r.sellerId, cur)
        }
      }
      return stats
    }
    const [reviewStats, orderStats] = await Promise.all([
      getReviewStats(),
      computeSellerOrderStats(visibleSellerIds),
    ])

    const nowMs = Date.now()
    const mappedAll = visible.map(row => {
      const seller = sellers.get(row.sellerId)!
      const stat = reviewStats.get(row.sellerId)
      const oStat = orderStats.get(row.sellerId)
      const promoted = isListingPromoted(row, nowMs)
      return {
        id: row.id,
        listingType: (row.listingType === 'other' ? 'other' : 'joki') as 'joki' | 'other',
        sellerRole: (seller.role === 'merchant' ? 'merchant' : 'booster') as 'booster' | 'merchant',
        game: row.game,
        category: row.category,
        title: row.title,
        description: row.description,
        price: row.price,
        durationHours: row.durationHours,
        seller: seller.name,
        slug: seller.slug,
        phone: seller.phone || '',
        whatsapp: seller.whatsapp || '',
        telegram: seller.telegram || '',
        online: isAccountOnline(seller),
        lastSeenAt: seller.lastSeenAt || null,
        rating: stat ? Number((stat.sum / stat.count).toFixed(1)) : undefined,
        reviews: stat?.count,
        completedOrders: oStat?.completedOrders ?? 0,
        winRate: oStat?.winRate ?? null,
        activeOrders: oStat?.activeOrders ?? 0,
        maxActiveOrders: oStat?.maxActiveOrders ?? MAX_BOOSTER_ACTIVE_ORDERS,
        slotFull: oStat?.slotFull ?? false,
        bannerUrl: row.bannerType ? `/api/listings/${row.id}/banner?v=${encodeURIComponent(row.bannerUpdatedAt || row.createdAt)}` : null,
        promoted,
        promotedUntil: promoted ? (row.promotedUntil || null) : null,
        _promotedAt: row.promotedAt || '',
        _createdAt: row.createdAt || '',
      }
    }).sort((a, b) => {
      if (b.promoted !== a.promoted) return Number(b.promoted) - Number(a.promoted)
      if (a.promoted && b.promoted) return b._promotedAt.localeCompare(a._promotedAt)
      return b._createdAt.localeCompare(a._createdAt)
    }).map(({ _promotedAt, _createdAt, ...clean }) => clean)

    const mappedListings = mappedAll.filter(item => item.listingType === 'joki')
    const mappedOtherListings = mappedAll.filter(item => item.listingType === 'other')

    const bonusInfo = getSignupBonusState(config, nowMs)
    const boosterBonusInfo = getSignupBonusState({
      signupBonusEnabled: config.boosterSignupBonusEnabled,
      signupBonusAmount: config.boosterSignupBonusAmount,
      signupBonusStartDate: config.boosterSignupBonusStartDate,
      signupBonusEndDate: config.boosterSignupBonusEndDate,
    }, nowMs)
    const result = {
      listings: mappedListings,
      otherListings: mappedOtherListings,
      promo: config.promo,
      supportContact: {
        email: typeof config.adminEmail === 'string' ? config.adminEmail.trim() : '',
        phone: typeof config.adminPhone === 'string' ? config.adminPhone.trim() : '',
        whatsapp: typeof config.adminWhatsapp === 'string' ? config.adminWhatsapp.trim() : '',
        social: {
          facebook: typeof config.socialFacebook === 'string' ? config.socialFacebook.trim() : '',
          youtube: typeof config.socialYoutube === 'string' ? config.socialYoutube.trim() : '',
          x: typeof config.socialX === 'string' ? config.socialX.trim() : '',
          tiktok: typeof config.socialTiktok === 'string' ? config.socialTiktok.trim() : '',
          telegram: typeof config.socialTelegram === 'string' ? config.socialTelegram.trim() : '',
        },
      },
      signupBonus: bonusInfo.active
        ? { active: true, amount: bonusInfo.amount, startDate: bonusInfo.startDate, endDate: bonusInfo.endDate }
        : { active: false, amount: 0, startDate: '', endDate: '' },
      boosterSignupBonus: boosterBonusInfo.active
        ? { active: true, amount: boosterBonusInfo.amount, recipientLimit: config.boosterSignupBonusRecipientLimit ?? 0, startDate: boosterBonusInfo.startDate, endDate: boosterBonusInfo.endDate }
        : { active: false, amount: 0, recipientLimit: config.boosterSignupBonusRecipientLimit ?? 0, startDate: '', endDate: '' },
    }
    cachedCatalog = { data: result, expiresAt: Date.now() + CATALOG_TTL_MS }
    return result
  } catch (error) {
    if (isFirestoreQuotaError(error)) {
      return cachedCatalog?.data || { listings: [], otherListings: [], promo: config.promo }
    }
    throw error
  }
}

async function syncSqlListingFromMarketplace(listingId: string) {
  if (!isSqlConfigured()) return
  const snapshot = await firestore.collection('listings').doc(id(listingId)).get()
  const listing = snapshot.data() as Listing | undefined
  if (!listing) return
  const asDate = (value?: string | null) => value ? new Date(value) : null
  await db.insert(sqlListings).values({
    id: listing.id,
    sellerId: listing.sellerId,
    game: listing.game,
    category: listing.category,
    title: listing.title,
    description: listing.description,
    price: listing.price,
    durationHours: listing.durationHours,
    active: listing.active,
    listingType: listing.listingType || 'joki',
    bannerType: listing.bannerType || null,
    bannerUpdatedAt: asDate(listing.bannerUpdatedAt),
    promotedAt: asDate(listing.promotedAt),
    promotedUntil: asDate(listing.promotedUntil),
    createdAt: asDate(listing.createdAt) || new Date(),
  }).onConflictDoUpdate({
    target: sqlListings.id,
    set: {
      sellerId: listing.sellerId,
      game: listing.game,
      category: listing.category,
      title: listing.title,
      description: listing.description,
      price: listing.price,
      durationHours: listing.durationHours,
      active: listing.active,
      listingType: listing.listingType || 'joki',
      bannerType: listing.bannerType || null,
      bannerUpdatedAt: asDate(listing.bannerUpdatedAt),
      promotedAt: asDate(listing.promotedAt),
      promotedUntil: asDate(listing.promotedUntil),
    },
  })
}

export async function saveListing(actor: Actor, data: Fields) {
  let savedId = ''
  let removedBanner = false
  await locked(async tx => {
    const current = await fresh(tx, actor)
    const listingType = data.listingType === 'other' ? 'other' : 'joki'
    if (listingType === 'other') {
      ensure(!staff(current) && ['booster', 'merchant'].includes(current.role), 'Hanya penjoki atau merchant yang dapat memasang layanan Jasa Lain.', 403)
    } else {
      ensure(!staff(current) && current.role === 'booster', 'Hanya penjoki yang dapat memasang layanan joki.', 403)
    }
    const category = text(data.category, 40, 1)
    let game = 'other'
    if (listingType === 'other') {
      ensure(otherCategories.includes(category), 'Kategori Jasa Lain tidak valid.')
    } else {
      game = text(data.game, 20, 1)
      ensure(games.some(item => item.id === game) && categories.includes(category), 'Game atau kategori tidak valid.')
    }
    const wantsActive = data.active === true
    if (wantsActive) {
      ensure(/^\+?[\d -]{8,23}$/.test(current.phone || '') && /^\+?[\d -]{8,23}$/.test(current.whatsapp || ''), 'Lengkapi No. HP dan WhatsApp di halaman Profil terlebih dahulu sebelum menampilkan iklan.')
    }
    const durationHours = data.durationDays != null ? integer(data.durationDays, 30, 1) * 24 : integer(data.durationHours ?? 24, 720, 1)
    const values: Partial<Listing> = {
      sellerId: actor.id,
      sellerRole: (current.role === 'merchant' ? 'merchant' : 'booster') as 'booster' | 'merchant',
      listingType: listingType as 'joki' | 'other',
      game,
      category,
      title: text(data.title, 80, 5),
      description: text(data.description, 1500, 12),
      price: integer(data.price, 100_000_000, 1000),
      durationHours,
      active: wantsActive,
    }
    if (!data.id) {
      const ref = firestore.collection('listings').doc(randomUUID())
      savedId = ref.id
      tx.set(ref, { id: ref.id, ...values, createdAt: new Date().toISOString() })
      tx.update(firestore.collection('accounts').doc(actor.id), { lastActiveAt: new Date().toISOString() })
      return
    }
    const ref = firestore.collection('listings').doc(id(data.id))
    const snap = await tx.get(ref)
    const existing = snap.data() as Listing | undefined
    ensure(existing && existing.sellerId === actor.id, 'Layanan tidak ditemukan.', 404)
    ensure((existing.listingType === 'other' ? 'other' : 'joki') === listingType, 'Tipe layanan tidak dapat diubah.')
    savedId = ref.id
    if (data.removeBanner === true && existing.bannerType) {
      values.bannerType = null
      values.bannerUpdatedAt = null
      removedBanner = true
    }
    tx.update(ref, values)
    tx.update(firestore.collection('accounts').doc(actor.id), { lastActiveAt: new Date().toISOString() })
  })
  if (removedBanner && savedId) {
    await bucket().file(`listing-banners/${savedId}`).delete({ ignoreNotFound: true }).catch(() => {})
  }
  if (savedId) await syncSqlListingFromMarketplace(savedId)
  invalidateOnboardCache(actor.id)
  invalidateCatalogCache()
  return { id: savedId }
}

export async function uploadListingBanner(actor: Actor, listingId: string, file: File) {
  ensure(file.size > 8 && file.size <= 3 * 1024 * 1024, 'Ukuran banner maksimal 3 MB.')
  const image = Buffer.from(await file.arrayBuffer())
  const isPng = image.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  const isJpg = image[0] === 255 && image[1] === 216 && image[2] === 255
  const isWebp = image.subarray(0, 4).toString('ascii') === 'RIFF' && image.subarray(8, 12).toString('ascii') === 'WEBP'
  const type = isPng ? 'image/png' : isJpg ? 'image/jpeg' : isWebp ? 'image/webp' : null
  ensure(type, 'Gunakan gambar banner berformat PNG, JPG, atau WEBP.')
  await locked(async tx => {
    const current = await fresh(tx, actor)
    ensure(!staff(current) && ['booster', 'merchant'].includes(current.role), 'Hanya penjoki atau merchant yang dapat mengunggah banner.', 403)
    const ref = firestore.collection('listings').doc(id(listingId))
    const snap = await tx.get(ref)
    const existing = snap.data() as Listing | undefined
    ensure(existing && existing.sellerId === actor.id, 'Layanan tidak ditemukan.', 404)
    ensure(existing.listingType === 'other', 'Banner kustom hanya tersedia untuk layanan Jasa Lain.')
    await bucket().file(`listing-banners/${existing.id}`).save(image, { resumable: false, metadata: { contentType: type } })
    const nowIso = new Date().toISOString()
    tx.update(ref, { bannerType: type, bannerUpdatedAt: nowIso })
    tx.update(firestore.collection('accounts').doc(actor.id), { lastActiveAt: nowIso })
  })
  await syncSqlListingFromMarketplace(listingId)
  invalidateOnboardCache(actor.id)
  invalidateCatalogCache()
}

export async function toggleListingVisibility(actor: Actor, listingId: string, active: boolean) {
  await locked(async tx => {
    const current = await fresh(tx, actor)
    ensure(!staff(current) && ['booster', 'merchant'].includes(current.role), 'Hanya penjoki atau merchant yang dapat mengelola layanan.', 403)
    const ref = firestore.collection('listings').doc(id(listingId))
    const snap = await tx.get(ref)
    const existing = snap.data() as Listing | undefined
    ensure(existing && existing.sellerId === actor.id, 'Layanan tidak ditemukan.', 404)
    const isOther = existing.listingType === 'other'
    ensure(isOther ? ['booster', 'merchant'].includes(current.role) : current.role === 'booster', 'Peran akun Anda tidak sesuai dengan tipe layanan ini.', 403)
    if (active) {
      ensure(/^\+?[\d -]{8,23}$/.test(current.phone || '') && /^\+?[\d -]{8,23}$/.test(current.whatsapp || ''), 'Lengkapi No. HP dan WhatsApp di halaman Profil terlebih dahulu sebelum menampilkan iklan.')
    }
    tx.update(ref, { active })
    tx.update(firestore.collection('accounts').doc(actor.id), { lastActiveAt: new Date().toISOString() })
  })
  await syncSqlListingFromMarketplace(listingId)
  invalidateOnboardCache(actor.id)
  invalidateCatalogCache()
}

export async function deleteListing(actor: Actor, listingId: string) {
  const safeId = id(listingId)
  await locked(async tx => {
    const current = await fresh(tx, actor)
    ensure(!staff(current) && ['booster', 'merchant'].includes(current.role), 'Hanya penjoki atau merchant yang dapat mengelola layanan.', 403)
    const ref = firestore.collection('listings').doc(safeId)
    const snap = await tx.get(ref)
    const existing = snap.data() as Listing | undefined
    ensure(existing && existing.sellerId === actor.id, 'Layanan tidak ditemukan.', 404)
    const isOther = existing.listingType === 'other'
    ensure(isOther ? ['booster', 'merchant'].includes(current.role) : current.role === 'booster', 'Peran akun Anda tidak sesuai dengan tipe layanan ini.', 403)
    tx.delete(ref)
    tx.update(firestore.collection('accounts').doc(actor.id), { lastActiveAt: new Date().toISOString() })
  })
  if (isSqlConfigured()) await db.delete(sqlListings).where(eq(sqlListings.id, safeId))
  await bucket().file(`listing-banners/${safeId}`).delete({ ignoreNotFound: true }).catch(() => {})
  invalidateOnboardCache(actor.id)
  invalidateCatalogCache()
}

export async function promoteListing(actor: Actor, listingId: string, rawKey?: unknown) {
  const requestKey = typeof rawKey === 'string' && uidPattern.test(rawKey) ? rawKey : null
  let sqlPromotion: { listingId: string; promotedAt: string; promotedUntil: Date; available: number } | null = null
  if (isSqlConfigured()) {
    const safeListingId = id(listingId)
    const marketplaceListing = await firestore.collection('listings').doc(safeListingId).get()
    const listingDocument = marketplaceListing.data() as Listing | undefined
    if (listingDocument) {
      ensure(listingDocument.sellerId === actor.id, 'Layanan tidak ditemukan.', 404)
      await syncSqlListingFromMarketplace(safeListingId)
    }
    invalidateConfigCache()
    const config = await configuration()
    await db.transaction(async tx => {
      const [current] = await tx.select().from(sqlAccounts).where(eq(sqlAccounts.id, actor.id)).for('update').limit(1)
      ensure(current, 'Akun tidak ditemukan.', 404)
      ensure(!actor.admin && current.role !== 'assistant' && ['booster', 'merchant'].includes(current.role), 'Hanya penjoki atau merchant yang dapat mempromosikan iklan.', 403)
      ensure(current.role !== 'merchant' || current.kyc === 'approved', 'Merchant harus menyelesaikan verifikasi identitas sebelum mempromosikan iklan.', 403)

      if (requestKey) {
        const [prior] = await tx.select({ id: sqlTransactions.id }).from(sqlTransactions).where(and(
          eq(sqlTransactions.requesterId, actor.id),
          eq(sqlTransactions.kind, 'promotion'),
          inArray(sqlTransactions.key, [requestKey, `promo_${requestKey}`]),
        )).limit(1)
        if (prior) return
      }

      const safeListingId = id(listingId)
      const [listing] = await tx.select().from(sqlListings).where(eq(sqlListings.id, safeListingId)).for('update').limit(1)
      ensure(config.adPromoEnabled && config.adPromoPrice > 0 && config.adPromoDurationHours >= 1, 'Fitur promosi iklan sedang tidak aktif atau belum diatur admin.', 409)
      ensure(listing && listing.sellerId === actor.id, 'Layanan tidak ditemukan.', 404)
      const isOther = listing.listingType === 'other'
      ensure(isOther ? ['booster', 'merchant'].includes(current.role) : current.role === 'booster', 'Peran akun Anda tidak sesuai dengan tipe layanan ini.', 403)
      ensure(listing.active, 'Tampilkan iklan layanan terlebih dahulu sebelum mempromosikan.', 409)

      const price = config.adPromoPrice
      const nextAvailable = current.available - price
      ensure(Number.isSafeInteger(price) && price > 0 && nextAvailable >= 0 && nextAvailable <= Number.MAX_SAFE_INTEGER,
        'Saldo tersedia tidak mencukupi untuk mempromosikan iklan. Silakan deposit terlebih dahulu.', 409)

      const now = new Date()
      const previousUntil = listing.promotedUntil?.getTime() || 0
      const baseTime = Number.isFinite(previousUntil) && previousUntil > now.getTime() ? previousUntil : now.getTime()
      const promotedUntil = new Date(baseTime + config.adPromoDurationHours * 3_600_000)
      sqlPromotion = { listingId: listing.id, promotedAt: now.toISOString(), promotedUntil, available: nextAvailable }
      const dealId = randomUUID()
      const promoDeal: Deal = {
        id: dealId,
        key: requestKey ? `promo_${requestKey}` : dealId,
        kind: 'promotion',
        status: 'completed',
        requesterId: current.id,
        listingId: listing.id,
        listingType: listing.listingType === 'other' ? 'other' : 'joki',
        title: `Promosi Iklan: ${listing.title}`,
        detail: `Durasi promosi ${config.adPromoDurationHours} jam`,
        amount: price,
        fee: price,
        commission: 0,
        bank: '',
        phone: current.phone || '',
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      }
      const [insertedDeal] = await tx.insert(sqlTransactions).values({
        id: promoDeal.id,
        key: promoDeal.key,
        kind: promoDeal.kind,
        status: promoDeal.status,
        requesterId: promoDeal.requesterId,
        listingId: promoDeal.listingId,
        listingType: promoDeal.listingType,
        title: promoDeal.title,
        detail: promoDeal.detail,
        amount: promoDeal.amount,
        fee: promoDeal.fee,
        commission: promoDeal.commission,
        bank: promoDeal.bank,
        phone: promoDeal.phone,
        createdAt: now,
        updatedAt: now,
      }).onConflictDoNothing({ target: [sqlTransactions.requesterId, sqlTransactions.key] }).returning({ id: sqlTransactions.id })
      if (!insertedDeal) return

      await tx.update(sqlAccounts).set({ available: nextAvailable, lastActiveAt: now }).where(eq(sqlAccounts.id, current.id))
      await tx.update(sqlListings).set({ promotedAt: now, promotedUntil }).where(eq(sqlListings.id, listing.id))
      await tx.insert(sqlLedger).values([
        { id: randomUUID(), transactionId: dealId, accountId: current.id, event: 'listing_promotion', available: -price, held: 0, createdAt: now },
        { id: randomUUID(), transactionId: dealId, accountId: null, event: 'promotion_fee', available: price, held: 0, createdAt: now },
      ])
      await tx.insert(sqlActivity).values({
        id: String(Date.now() * 1000 + randomInt(0, 1000)),
        accountId: current.id,
        transactionId: dealId,
        kind: 'account',
        label: `Iklan "${listing.title}" dipromosikan di urutan teratas.`,
        createdAt: now,
      })
    })
    if (sqlPromotion) {
      await firestore.collection('listings').doc(sqlPromotion.listingId).update({
        promotedAt: sqlPromotion.promotedAt,
        promotedUntil: sqlPromotion.promotedUntil.toISOString(),
      })
      await firestore.collection('accounts').doc(actor.id).update({
        available: sqlPromotion.available,
        lastActiveAt: sqlPromotion.promotedAt,
      })
    }
    invalidateOnboardCache(actor.id)
    invalidateCatalogCache()
    return
  }

  await locked(async tx => {
    const current = await fresh(tx, actor)
    ensure(!staff(current) && ['booster', 'merchant'].includes(current.role), 'Hanya penjoki atau merchant yang dapat mempromosikan iklan.', 403)
    ensure(current.role !== 'merchant' || current.kyc === 'approved', 'Merchant harus menyelesaikan verifikasi identitas sebelum mempromosikan iklan.', 403)

    const keyRef = requestKey ? firestore.collection('requestKeys').doc(`${actor.id}_promo_${requestKey}`) : null
    const listingRef = firestore.collection('listings').doc(id(listingId))
    const [keySnap, config, listingSnap] = await Promise.all([
      keyRef ? tx.get(keyRef) : Promise.resolve(null),
      configuration(tx),
      tx.get(listingRef),
    ])
    if (keySnap?.exists) return

    ensure(config.adPromoEnabled && config.adPromoPrice > 0 && config.adPromoDurationHours >= 1, 'Fitur promosi iklan sedang tidak aktif atau belum diatur admin.', 409)
    const existing = listingSnap.data() as Listing | undefined
    ensure(existing && existing.sellerId === actor.id, 'Layanan tidak ditemukan.', 404)
    const isOther = existing.listingType === 'other'
    ensure(isOther ? ['booster', 'merchant'].includes(current.role) : current.role === 'booster', 'Peran akun Anda tidak sesuai dengan tipe layanan ini.', 403)
    ensure(existing.active, 'Tampilkan iklan layanan terlebih dahulu sebelum mempromosikan.', 409)

    const price = config.adPromoPrice
    const nextAvail = current.available - price
    ensure(nextAvail >= 0 && nextAvail <= 9007199254740991, 'Saldo tersedia tidak mencukupi untuk mempromosikan iklan. Silakan deposit terlebih dahulu.', 409)

    const nowMs = Date.now()
    const nowIso = new Date(nowMs).toISOString()
    const prevUntilMs = existing.promotedUntil ? new Date(existing.promotedUntil).getTime() : 0
    const baseMs = Number.isFinite(prevUntilMs) && prevUntilMs > nowMs ? prevUntilMs : nowMs
    const nextUntilIso = new Date(baseMs + config.adPromoDurationHours * 3600 * 1000).toISOString()

    if (keyRef) tx.set(keyRef, { listingId, createdAt: nowIso })
    tx.update(firestore.collection('accounts').doc(current.id), { available: nextAvail, lastActiveAt: nowIso })
    tx.update(listingRef, { promotedAt: nowIso, promotedUntil: nextUntilIso })

    const dealId = randomUUID()
    const dealRef = firestore.collection('transactions').doc(dealId)
    const promoDeal: Deal = {
      id: dealId,
      key: requestKey || dealId,
      kind: 'promotion',
      status: 'completed',
      requesterId: current.id,
      listingId: existing.id,
      listingType: existing.listingType || 'joki',
      title: `Promosi Iklan: ${existing.title}`,
      detail: `Durasi promosi ${config.adPromoDurationHours} jam`,
      amount: price,
      fee: price,
      commission: 0,
      bank: '',
      phone: current.phone || '',
      createdAt: nowIso,
      updatedAt: nowIso,
    }
    tx.set(dealRef, promoDeal)

    const debitRef = firestore.collection('ledger').doc(randomUUID())
    tx.set(debitRef, { id: debitRef.id, transactionId: dealId, accountId: current.id, event: 'listing_promotion', available: -price, held: 0, created: nowIso })
    const feeRef = firestore.collection('ledger').doc(randomUUID())
    tx.set(feeRef, { id: feeRef.id, transactionId: dealId, accountId: null, event: 'promotion_fee', available: price, held: 0, created: nowIso })

    announce(tx, [current.id], 'account', `Iklan "${existing.title}" dipromosikan di urutan teratas.`, dealId)
  })
  invalidateOnboardCache(actor.id)
  invalidateCatalogCache()
}

const REFERRAL_GRACE_MS = 10 * 60 * 1000
const ONBOARD_CACHE_TTL_MS = 20_000
const onboardCache = new Map<string, { account: Account; expiresAt: number }>()
export function invalidateOnboardCache(accountId?: string) {
  if (accountId) onboardCache.delete(accountId)
  else onboardCache.clear()
}

export async function onboard(identity: { id: string; email: string; name?: string; provider?: string; admin: boolean }, referral: unknown): Promise<Actor> {
  const code = typeof referral === 'string' && /^[a-f\d]{10}$/i.test(referral) ? referral.toLowerCase() : null
  if (isSqlConfigured()) {
    const account = await onboardMarketplaceAccount(identity, code)
    const accountRef = firestore.collection('accounts').doc(account.id)
    const accountDocument = await accountRef.get()
    if (!accountDocument.exists) {
      await accountRef.set({
        ...account,
        lastSeenAt: account.lastSeenAt || account.createdAt,
        lastActiveAt: account.lastActiveAt || account.createdAt,
      })
    } else {
      const accountDoc = accountDocument.data() as Account | undefined
      const projectionPatch: Partial<Account> = {}
      if (accountDoc?.email !== account.email) projectionPatch.email = account.email
      if (accountDoc?.suspended) projectionPatch.suspended = false
      if (accountDoc?.referredBy !== account.referredBy && account.referredBy) projectionPatch.referredBy = account.referredBy
      const validRole = ['user', 'booster', 'merchant', 'assistant', 'admin'].includes(account.role)
        ? account.role as Account['role']
        : null
      if (validRole && accountDoc?.role !== validRole) projectionPatch.role = validRole
      if (Object.keys(projectionPatch).length) await accountRef.update(projectionPatch)
    }
    const refreshedAccount = await accountRef.get()
    const appAccount = (refreshedAccount.data() as Account | undefined) || account as Account
    onboardCache.set(identity.id, { account: appAccount, expiresAt: Date.now() + ONBOARD_CACHE_TTL_MS })
    await getOrCreateUser(account.id, account.email, account.name, account.role).catch(err => console.error('SQL user sync warning:', err))
    return { ...appAccount, admin: identity.admin } as Actor
  }
  const cached = onboardCache.get(identity.id)
  if (!code && cached && Date.now() < cached.expiresAt && cached.account.email === identity.email && !cached.account.suspended) {
    return { ...cached.account, admin: identity.admin }
  }
  const ref = firestore.collection('accounts').doc(identity.id)
  try {
    const snap = await ref.get()
    if (snap.exists) {
      const prev = snap.data() as Account
      const ageMs = Date.now() - new Date(prev.createdAt).getTime()
      const canLateAttach = !!code && !prev.referredBy && !identity.admin && Number.isFinite(ageMs) && ageMs <= REFERRAL_GRACE_MS
      if (prev.email === identity.email && !canLateAttach && !prev.suspended) {
        if (isSqlConfigured()) {
          await getOrCreateUser(prev.id, prev.email, prev.name, prev.role).catch(err => console.error('Cloud SQL user sync warning:', err))
        }
        onboardCache.set(identity.id, { account: prev, expiresAt: Date.now() + ONBOARD_CACHE_TTL_MS })
        return { ...prev, admin: identity.admin }
      }
    }
  } catch (error) {
    if (isFirestoreQuotaError(error) && cached) {
      return { ...cached.account, admin: identity.admin }
    }
    throw error
  }
  const actorAccount = await locked(async tx => {
    const existingSnap = await tx.get(ref)
    if (existingSnap.exists) {
      const existing = existingSnap.data() as Account
      const ageMs = Date.now() - new Date(existing.createdAt).getTime()
      const patch: Partial<Account> = {}
      if (existing.email !== identity.email) patch.email = identity.email
      if (existing.suspended) patch.suspended = false
      if (code && !existing.referredBy && !identity.admin && Number.isFinite(ageMs) && ageMs <= REFERRAL_GRACE_MS) {
        const refSnap = await tx.get(firestore.collection('accounts').where('referralCode', '==', code).limit(1))
        const refAcc = refSnap.docs[0]?.data() as Account | undefined
        if (refAcc && refAcc.id !== existing.id && canRefer(refAcc)) {
          patch.referredBy = refAcc.id
        }
      }
      if (Object.keys(patch).length) tx.update(ref, patch)
      const resolved = { ...existing, ...patch }
      onboardCache.set(identity.id, { account: resolved, expiresAt: Date.now() + ONBOARD_CACHE_TTL_MS })
      return { ...resolved, admin: identity.admin }
    }
    let referredBy: string | null = null
    if (code && !identity.admin) {
      const refSnap = await tx.get(firestore.collection('accounts').where('referralCode', '==', code).limit(1))
      const refAcc = refSnap.docs[0]?.data() as Account | undefined
      if (refAcc && canRefer(refAcc)) referredBy = refAcc.id
    }
    const slug = `pemain-${randomBytes(5).toString('hex')}`
    const created: Account = {
      id: identity.id, email: identity.email, name: identity.name?.trim().slice(0, 65) || 'Pemain baru',
      slug, bio: '', role: 'user', suspended: false, kyc: 'unverified',
      referralCode: randomBytes(5).toString('hex'), referredBy,
      bank: '', banks: [], phone: '', whatsapp: '', telegram: '',
      depositFeeBps: 0, withdrawalFeeBps: 0, lastAlertId: 0,
      advertised: false, merchantAdCreated: false, available: 0, held: 0,
      lastSeenAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString(),
      provider: identity.provider || 'email',
      createdAt: new Date().toISOString(),
    }
    tx.set(ref, created)
    tx.set(firestore.collection('slugs').doc(slug), { accountId: created.id })
    announce(tx, [created.id], 'account', 'Selamat datang di JokiHub!')
    onboardCache.set(identity.id, { account: created, expiresAt: Date.now() + ONBOARD_CACHE_TTL_MS })
    return { ...created, admin: identity.admin }
  })
  if (isSqlConfigured()) {
    await getOrCreateUser(actorAccount.id, actorAccount.email, actorAccount.name, actorAccount.role).catch(err => console.error('Cloud SQL user sync warning:', err))
  }
  return actorAccount
}
