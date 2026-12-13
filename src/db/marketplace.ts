import { randomBytes, randomInt } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { db } from './index.js'
import { accounts, activity } from './schema.js'

export type MarketplaceAccount = typeof accounts.$inferSelect

const toIso = (value: Date | string | null | undefined) =>
  value == null ? null : value instanceof Date ? value.toISOString() : new Date(value).toISOString()

export function normalizeMarketplaceAccount(row: MarketplaceAccount) {
  return {
    ...row,
    kycUpdated: toIso(row.kycUpdated),
    lastSeenAt: toIso(row.lastSeenAt),
    lastActiveAt: toIso(row.lastActiveAt),
    roleUpdatedAt: toIso(row.roleUpdatedAt),
    signupBonusPaidAt: toIso(row.signupBonusPaidAt),
    boosterSignupBonusPaidAt: toIso(row.boosterSignupBonusPaidAt),
    createdAt: toIso(row.createdAt) || new Date(0).toISOString(),
  }
}

export async function findMarketplaceAccountByEmail(email: string) {
  const [row] = await db.select().from(accounts).where(eq(accounts.email, email)).limit(2)
  return row ? normalizeMarketplaceAccount(row) : null
}

export async function getMarketplaceAccountById(id: string) {
  const [row] = await db.select().from(accounts).where(eq(accounts.id, id)).limit(1)
  return row ? normalizeMarketplaceAccount(row) : null
}

export async function onboardMarketplaceAccount(identity: {
  id: string
  email: string
  name?: string
  provider?: string
  admin: boolean
}, referral: string | null) {
  return db.transaction(async tx => {
    const [existing] = await tx.select().from(accounts).where(eq(accounts.id, identity.id)).limit(1)
    if (existing) {
      const ageMs = Date.now() - new Date(existing.createdAt).getTime()
      const canAttachReferral = Boolean(referral && !existing.referredBy && !identity.admin && Number.isFinite(ageMs) && ageMs <= 10 * 60 * 1000)
      let referredBy = existing.referredBy
      if (canAttachReferral && referral) {
        const [referrer] = await tx.select({ id: accounts.id, role: accounts.role, suspended: accounts.suspended })
          .from(accounts)
          .where(eq(accounts.referralCode, referral))
          .limit(1)
        if (referrer && ['user', 'booster', 'merchant'].includes(referrer.role) && referrer.id !== existing.id) {
          referredBy = referrer.id
        }
      }
      const patch = {
        email: identity.email,
        ...(existing.suspended ? { suspended: false } : {}),
        ...(referredBy !== existing.referredBy ? { referredBy } : {}),
      }
      const [updated] = await tx.update(accounts).set(patch).where(eq(accounts.id, existing.id)).returning()
      return normalizeMarketplaceAccount(updated || { ...existing, ...patch })
    }

    let referredBy: string | null = null
    if (referral && !identity.admin) {
      const [referrer] = await tx.select({ id: accounts.id, role: accounts.role, suspended: accounts.suspended })
        .from(accounts)
        .where(eq(accounts.referralCode, referral))
        .limit(1)
      if (referrer && ['user', 'booster', 'merchant'].includes(referrer.role)) referredBy = referrer.id
    }

    const createdAt = new Date()
    const [created] = await tx.insert(accounts).values({
      id: identity.id,
      email: identity.email,
      name: identity.name?.trim().slice(0, 65) || 'Pemain baru',
      slug: `pemain-${randomBytes(5).toString('hex')}`,
      bio: '',
      role: 'user',
      suspended: false,
      kyc: 'unverified',
      referralCode: randomBytes(5).toString('hex'),
      referredBy,
      bank: '',
      banks: [],
      phone: '',
      whatsapp: '',
      telegram: '',
      depositFeeBps: 0,
      withdrawalFeeBps: 0,
      lastAlertId: 0,
      advertised: false,
      merchantAdCreated: false,
      available: 0,
      held: 0,
      provider: identity.provider || 'email',
      lastSeenAt: createdAt,
      lastActiveAt: createdAt,
      createdAt,
    }).onConflictDoNothing({ target: accounts.id }).returning()

    if (!created) {
      const [winner] = await tx.select().from(accounts).where(eq(accounts.id, identity.id)).limit(1)
      if (!winner) throw new Error('Akun relasional gagal dibuat.')
      return normalizeMarketplaceAccount(winner)
    }

    await tx.insert(activity).values({
      id: String(Date.now() * 1000 + randomInt(0, 1000)),
      accountId: created.id,
      kind: 'account',
      label: 'Selamat datang di JokiHub!',
      createdAt,
    })
    return normalizeMarketplaceAccount(created)
  })
}
