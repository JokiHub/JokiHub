import { sql } from 'drizzle-orm'
import { bigint, boolean, check, index, integer, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

export const roles = pgEnum('account_role', ['user', 'booster', 'merchant', 'assistant'])
export const verification = pgEnum('verification', ['unverified', 'pending', 'approved', 'rejected'])
export const kinds = pgEnum('transaction_kind', ['order', 'deposit', 'withdrawal', 'merchant_deposit', 'merchant_withdrawal'])
export const statuses = pgEnum('transaction_status', ['pending', 'active', 'confirmation', 'disputed', 'completed', 'cancelled'])
const money = (name: string, initial = 0) => bigint(name, { mode: 'number' }).notNull().default(initial)
const date = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow()

export const accounts = pgTable('accounts', {
  id: uuid().primaryKey(), email: text().notNull().unique(), name: text().notNull(), slug: text().notNull().unique(),
  bio: text().notNull().default(''), role: roles().notNull().default('user'), suspended: boolean().notNull().default(false),
  kyc: verification().notNull().default('unverified'), kycUpdated: timestamp('kyc_updated', { withTimezone: true }),
  kycFullName: text('kyc_full_name'), kycAddress: text('kyc_address'), kycPostalCode: text('kyc_postal_code'), kycNik: text('kyc_nik'),
  kycDocument: uuid('kyc_document'), kycDocumentType: text('kyc_document_type'),
  kycRejection: text('kyc_rejection'), kycReviewerId: uuid('kyc_reviewer_id'),
  referralCode: text('referral_code').notNull().unique(), referredBy: uuid('referred_by'),
  bank: text().notNull().default(''), phone: text().notNull().default(''),
  whatsapp: text().notNull().default(''), telegram: text().notNull().default(''),
  depositFeeBps: integer('deposit_fee_bps').notNull().default(0), withdrawalFeeBps: integer('withdrawal_fee_bps').notNull().default(0),
  merchantMinDeposit: money('merchant_min_deposit', 10000), merchantMinWithdrawal: money('merchant_min_withdrawal', 10000),
  lastAlertId: bigint('last_alert_id', { mode: 'number' }).notNull().default(0),
  advertised: boolean().notNull().default(false),
  available: money('available'), held: money('held'), created: date('created_at'),
}, table => [
  check('account_positive_money', sql`${table.available} >= 0 and ${table.held} >= 0`),
  check('account_merchant_fees_valid', sql`${table.depositFeeBps} between 0 and 5000 and ${table.withdrawalFeeBps} between 0 and 5000`),
  check('account_merchant_minimums_valid', sql`${table.merchantMinDeposit} >= 10000 and ${table.merchantMinWithdrawal} >= 10000`),
  index('account_referrer_idx').on(table.referredBy),
  uniqueIndex('account_kyc_nik_unique').on(table.kycNik).where(sql`${table.kycNik} is not null`),
  index('account_kyc_queue_idx').on(table.kycUpdated).where(sql`${table.kyc} = 'pending' and ${table.kycDocument} is not null`),
])

export const listings = pgTable('listings', {
  id: uuid().primaryKey().defaultRandom(), sellerId: uuid('seller_id').notNull().references(() => accounts.id),
  game: text().notNull(), category: text().notNull(), title: text().notNull(), description: text().notNull(),
  price: money('price'), durationHours: integer('duration_hours').notNull().default(24), active: boolean().notNull().default(true), created: date('created_at'),
}, table => [check('listing_positive_price', sql`${table.price} > 0`), check('listing_valid_duration', sql`${table.durationHours} between 1 and 720`), index('listings_seller_idx').on(table.sellerId)])

export const settings = pgTable('market_settings', {
  id: integer().primaryKey().default(1), feeBps: integer('fee_bps').notNull().default(1000), referralBps: integer('referral_bps').notNull().default(500),
  cashEnabled: boolean('cash_enabled').notNull().default(false), merchantMinDeposit: money('merchant_min_deposit', 10000), bank: text().notNull().default(''),
  promo: text().notNull().default('Ajak teman, dapatkan komisi referral hingga 5%.'),
}, table => [check('settings_rates_valid', sql`${table.id} = 1 and ${table.referralBps} between 0 and ${table.feeBps} and ${table.feeBps} between 0 and 10000 and ${table.merchantMinDeposit} >= 0`)])

export const transactions = pgTable('transactions', {
  id: uuid().primaryKey().defaultRandom(), key: uuid('request_key').notNull(),
  kind: kinds().notNull(), status: statuses().notNull().default('pending'),
  requesterId: uuid('requester_id').notNull().references(() => accounts.id), partnerId: uuid('partner_id').references(() => accounts.id),
  operatorId: uuid('operator_id').references(() => accounts.id),
  listingId: uuid('listing_id').references(() => listings.id), title: text().notNull(), detail: text().notNull().default(''),
  amount: money('amount'), holderId: uuid('holder_id').references(() => accounts.id), beneficiaryId: uuid('beneficiary_id').references(() => accounts.id),
  fee: money('fee'), commission: money('commission'), referrerId: uuid('referrer_id').references(() => accounts.id),
  bank: text().notNull().default(''), phone: text().notNull().default(''),
  proofType: text('proof_type'), proofDigest: text('proof_digest'), proofReviewedAt: timestamp('proof_reviewed_at', { withTimezone: true }),
  bankReference: text('bank_reference'),
  durationHours: integer('duration_hours'),
  workDeadline: timestamp('work_deadline', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  created: date('created_at'), updated: date('updated_at'),
}, table => [
  check('transaction_money_valid', sql`${table.amount} > 0 and ${table.fee} between 0 and ${table.amount} and ${table.commission} between 0 and ${table.fee}`),
  uniqueIndex('transaction_request_unique').on(table.requesterId, table.key),
  uniqueIndex('transaction_order_active_unique').on(table.requesterId, table.listingId).where(sql`${table.kind} = 'order' and ${table.status} not in ('completed', 'cancelled')`),
  uniqueIndex('transaction_cash_active_unique').on(table.requesterId, table.kind).where(sql`${table.kind} <> 'order' and ${table.status} not in ('completed', 'cancelled')`),
  uniqueIndex('transaction_proof_unique').on(table.proofDigest), uniqueIndex('transaction_bank_reference_unique').on(table.bankReference),
  index('transaction_partner_idx').on(table.partnerId),
  index('transaction_pending_expiry_idx').on(table.expiresAt).where(sql`${table.status} = 'pending'`),
])

export const ledger = pgTable('ledger', {
  id: uuid().primaryKey().defaultRandom(), transactionId: uuid('transaction_id').notNull().references(() => transactions.id),
  accountId: uuid('account_id').references(() => accounts.id), event: text().notNull(),
  available: money('available_delta'), held: money('held_delta'), created: date('created_at'),
}, table => [index('ledger_account_idx').on(table.accountId), index('ledger_transaction_idx').on(table.transactionId)])

export const activity = pgTable('activity', {
  id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(), accountId: uuid('account_id').notNull().references(() => accounts.id),
  transactionId: uuid('transaction_id').references(() => transactions.id), kind: text().notNull(), label: text().notNull(), created: date('created_at'),
}, table => [index('activity_recipient_idx').on(table.accountId, table.id)])

export const messages = pgTable('messages', {
  id: uuid().primaryKey().defaultRandom(), transactionId: uuid('transaction_id').notNull().references(() => transactions.id),
  authorId: uuid('author_id').notNull().references(() => accounts.id), body: text().notNull(), created: date('created_at'),
}, table => [index('messages_transaction_idx').on(table.transactionId, table.created)])

export const reviews = pgTable('reviews', {
  transactionId: uuid('transaction_id').primaryKey().references(() => transactions.id), buyerId: uuid('buyer_id').notNull().references(() => accounts.id),
  sellerId: uuid('seller_id').notNull().references(() => accounts.id), rating: integer().notNull(), body: text().notNull(), created: date('created_at'),
}, table => [check('review_rating_valid', sql`${table.rating} between 1 and 5`), index('review_seller_idx').on(table.sellerId)])

export const tickets = pgTable('tickets', {
  id: uuid().primaryKey().defaultRandom(), accountId: uuid('account_id').notNull().references(() => accounts.id),
  subject: text().notNull(), body: text().notNull(), reply: text().notNull().default(''), closed: boolean().notNull().default(false), created: date('created_at'),
}, table => [index('ticket_account_idx').on(table.accountId)])
