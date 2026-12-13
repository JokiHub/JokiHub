import { sql } from 'drizzle-orm'
import { bigint, boolean, check, date as pgDate, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'

const money = (name: string) => bigint(name, { mode: 'number' }).notNull().default(0)
const date = (name: string) => timestamp(name, { withTimezone: true })
const created = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()

export const users = pgTable('users', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  uid: text().notNull().unique(),
  email: text().notNull(),
  name: text().notNull().default(''),
  role: text().notNull().default('user'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
})

export const authUsers = pgTable('user', {
  id: text().primaryKey(),
  email: text().notNull(),
})

export const authSessions = pgTable('session', {
  id: text().primaryKey(),
  userId: text().notNull(),
})

export const authAccounts = pgTable('account', {
  id: text().primaryKey(),
  userId: text().notNull(),
})

export const authVerifications = pgTable('verification', {
  id: text().primaryKey(),
  identifier: text().notNull(),
})

export const accountSecurityPolicy = pgTable('account_security_policy', {
  userId: text('user_id').primaryKey(),
  displayNameChangedAt: timestamp('display_name_changed_at', { withTimezone: true }),
  passwordChangedAt: timestamp('password_changed_at', { withTimezone: true }),
  emailChangedAt: timestamp('email_changed_at', { withTimezone: true }),
  passwordResetDay: pgDate('password_reset_day'),
  passwordResetCount: integer('password_reset_count').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const accounts = pgTable('accounts', {
  id: text().primaryKey(),
  email: text().notNull(),
  name: text().notNull().default(''),
  slug: text().notNull(),
  bio: text().notNull().default(''),
  role: text().notNull().default('user'),
  suspended: boolean().notNull().default(false),
  kyc: text().notNull().default('unverified'),
  kycUpdated: date('kyc_updated'),
  kycFullName: text('kyc_full_name'),
  kycAddress: text('kyc_address'),
  kycPostalCode: text('kyc_postal_code'),
  kycNik: text('kyc_nik'),
  kycDocument: text('kyc_document'),
  kycDocumentType: text('kyc_document_type'),
  kycRejection: text('kyc_rejection'),
  kycReviewerId: text('kyc_reviewer_id'),
  referralCode: text('referral_code').notNull().default(''),
  referredBy: text('referred_by'),
  bank: text().notNull().default(''),
  banks: jsonb().$type<string[]>().notNull().default([]),
  phone: text().notNull().default(''),
  whatsapp: text().notNull().default(''),
  telegram: text().notNull().default(''),
  depositFeeBps: integer('deposit_fee_bps').notNull().default(0),
  withdrawalFeeBps: integer('withdrawal_fee_bps').notNull().default(0),
  lastAlertId: bigint('last_alert_id', { mode: 'number' }).notNull().default(0),
  advertised: boolean().notNull().default(false),
  merchantAdCreated: boolean('merchant_ad_created').notNull().default(false),
  merchantMinDeposit: money('merchant_min_deposit'),
  merchantMinWithdrawal: money('merchant_min_withdrawal'),
  available: money('available'),
  held: money('held'),
  lastSeenAt: date('last_seen_at'),
  lastActiveAt: date('last_active_at'),
  roleUpdatedAt: date('role_updated_at'),
  provider: text(),
  signupBonusPaid: boolean('signup_bonus_paid').notNull().default(false),
  signupBonusAmount: money('signup_bonus_amount'),
  signupBonusPaidAt: date('signup_bonus_paid_at'),
  boosterSignupBonusPaid: boolean('booster_signup_bonus_paid').notNull().default(false),
  boosterSignupBonusAmount: money('booster_signup_bonus_amount'),
  boosterSignupBonusPaidAt: date('booster_signup_bonus_paid_at'),
  createdAt: created(),
  metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
}, table => [
  uniqueIndex('accounts_email_unique').on(table.email),
  uniqueIndex('accounts_slug_unique').on(table.slug),
  uniqueIndex('accounts_referral_code_unique').on(table.referralCode),
  uniqueIndex('accounts_kyc_nik_unique').on(table.kycNik).where(sql`${table.kycNik} is not null`),
  index('accounts_referrer_idx').on(table.referredBy),
  index('accounts_kyc_queue_idx').on(table.kyc, table.kycUpdated),
])

export const listings = pgTable('listings', {
  id: text().primaryKey(),
  sellerId: text('seller_id').notNull(),
  game: text().notNull().default(''),
  category: text().notNull().default(''),
  title: text().notNull().default(''),
  description: text().notNull().default(''),
  price: money('price'),
  durationHours: integer('duration_hours').notNull().default(24),
  active: boolean().notNull().default(true),
  listingType: text('listing_type'),
  bannerType: text('banner_type'),
  bannerUpdatedAt: date('banner_updated_at'),
  promotedAt: date('promoted_at'),
  promotedUntil: date('promoted_until'),
  createdAt: created(),
  metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
}, table => [index('listings_seller_idx').on(table.sellerId), index('listings_active_created_idx').on(table.active, table.createdAt)])

export const settings = pgTable('market_settings', {
  id: integer().primaryKey().default(1),
  feeBps: integer('fee_bps').notNull().default(1000),
  referralBps: integer('referral_bps').notNull().default(500),
  cashEnabled: boolean('cash_enabled').notNull().default(false),
  merchantMinDeposit: money('merchant_min_deposit'),
  roleSwitchDays: integer('role_switch_days').notNull().default(1),
  bank: text().notNull().default(''),
  banks: jsonb().$type<string[]>().notNull().default([]),
  adminAccountId: text('admin_account_id'),
  adminPhone: text('admin_phone'),
  adminWhatsapp: text('admin_whatsapp'),
  adminTelegram: text('admin_telegram'),
  adminEmail: text('admin_email'),
  signupBonusEnabled: boolean('signup_bonus_enabled').notNull().default(false),
  signupBonusAmount: money('signup_bonus_amount'),
  signupBonusStartDate: text('signup_bonus_start_date').notNull().default(''),
  signupBonusEndDate: text('signup_bonus_end_date').notNull().default(''),
  boosterSignupBonusEnabled: boolean('booster_signup_bonus_enabled').notNull().default(false),
  boosterSignupBonusAmount: money('booster_signup_bonus_amount'),
  boosterSignupBonusStartDate: text('booster_signup_bonus_start_date').notNull().default(''),
  boosterSignupBonusEndDate: text('booster_signup_bonus_end_date').notNull().default(''),
  adPromoEnabled: boolean('ad_promo_enabled').notNull().default(false),
  adPromoPrice: money('ad_promo_price'),
  adPromoDurationHours: integer('ad_promo_duration_hours').notNull().default(24),
  promo: text().notNull().default(''),
  customDomain: text('custom_domain'),
  customAuthDomain: text('custom_auth_domain'),
  androidPackageName: text('android_package_name'),
  androidSha256: text('android_sha256'),
  metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
})

export const transactions = pgTable('transactions', {
  id: text().primaryKey(),
  key: text('request_key').notNull().default(''),
  kind: text().notNull(),
  status: text().notNull().default('pending'),
  requesterId: text('requester_id').notNull(),
  partnerId: text('partner_id'),
  operatorId: text('operator_id'),
  listingId: text('listing_id'),
  listingType: text('listing_type'),
  title: text().notNull().default(''),
  detail: text().notNull().default(''),
  amount: money('amount'),
  holderId: text('holder_id'),
  beneficiaryId: text('beneficiary_id'),
  fee: money('fee'),
  commission: money('commission'),
  referrerId: text('referrer_id'),
  bank: text().notNull().default(''),
  banks: jsonb().$type<string[]>().notNull().default([]),
  phone: text().notNull().default(''),
  durationHours: integer('duration_hours'),
  workDeadline: date('work_deadline'),
  proofType: text('proof_type'),
  proofDigest: text('proof_digest'),
  proofReviewedAt: date('proof_reviewed_at'),
  bankReference: text('bank_reference'),
  expiresAt: date('expires_at'),
  createdAt: created(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
}, table => [
  uniqueIndex('transaction_request_unique').on(table.requesterId, table.key),
  uniqueIndex('transaction_order_active_unique').on(table.requesterId, table.listingId).where(sql`${table.kind} = 'order' and ${table.status} not in ('completed', 'cancelled')`),
  uniqueIndex('transaction_cash_active_unique').on(table.requesterId, table.kind).where(sql`${table.kind} <> 'order' and ${table.status} not in ('completed', 'cancelled')`),
  uniqueIndex('transaction_proof_unique').on(table.proofDigest).where(sql`${table.proofDigest} is not null`),
  uniqueIndex('transaction_bank_reference_unique').on(table.bankReference).where(sql`${table.bankReference} is not null`),
  index('transaction_requester_idx').on(table.requesterId, table.createdAt),
  index('transaction_partner_idx').on(table.partnerId),
  index('transaction_status_idx').on(table.status, table.updatedAt),
])

export const ledger = pgTable('ledger', {
  id: text().primaryKey(),
  transactionId: text('transaction_id'),
  accountId: text('account_id'),
  event: text().notNull(),
  available: bigint('available_delta', { mode: 'number' }).notNull().default(0),
  held: bigint('held_delta', { mode: 'number' }).notNull().default(0),
  createdAt: created(),
  metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
}, table => [index('ledger_account_idx').on(table.accountId, table.createdAt), index('ledger_transaction_idx').on(table.transactionId)])

export const activity = pgTable('activity', {
  id: text().primaryKey(),
  accountId: text('account_id').notNull(),
  transactionId: text('transaction_id'),
  kind: text().notNull(),
  label: text().notNull().default(''),
  createdAt: created(),
  metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
}, table => [index('activity_recipient_idx').on(table.accountId, table.id)])

export const messages = pgTable('messages', {
  id: text().primaryKey(),
  transactionId: text('transaction_id').notNull(),
  authorId: text('author_id').notNull(),
  body: text().notNull().default(''),
  createdAt: created(),
  metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
}, table => [index('messages_transaction_idx').on(table.transactionId, table.createdAt)])

export const reviews = pgTable('reviews', {
  transactionId: text('transaction_id').primaryKey(),
  buyerId: text('buyer_id').notNull(),
  sellerId: text('seller_id').notNull(),
  rating: integer().notNull().default(5),
  body: text().notNull().default(''),
  createdAt: created(),
  metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
}, table => [index('review_seller_idx').on(table.sellerId, table.createdAt)])

export const testimonials = pgTable('testimonials', {
  id: text().primaryKey(),
  accountId: text('account_id').notNull().unique(),
  body: text().notNull(),
  createdAt: created(),
}, table => [
  check('testimonials_body_length_check', sql`char_length(${table.body}) between 20 and 800`),
  index('testimonials_created_at_idx').on(table.createdAt.desc()),
])

export const tickets = pgTable('tickets', {
  id: text().primaryKey(),
  accountId: text('account_id').notNull(),
  subject: text().notNull().default(''),
  body: text().notNull().default(''),
  reply: text().notNull().default(''),
  closed: boolean().notNull().default(false),
  createdAt: created(),
  metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
}, table => [index('ticket_account_idx').on(table.accountId, table.createdAt)])

export const marketplaceKeys = pgTable('marketplace_keys', {
  namespace: text().notNull(),
  key: text().notNull(),
  data: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.namespace, table.key] }), index('marketplace_keys_namespace_idx').on(table.namespace)])

export const marketplaceDocs = pgTable('marketplace_docs', {
  collection: text().notNull(),
  docId: text('doc_id').notNull(),
  data: jsonb().$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.collection, table.docId] }), index('marketplace_docs_collection_idx').on(table.collection)])

export const marketplaceBlobs = pgTable('marketplace_blobs', {
  name: text().primaryKey(),
  contentType: text('content_type').notNull().default('application/octet-stream'),
  dataBase64: text('data_base64').notNull(),
  size: integer().notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})
