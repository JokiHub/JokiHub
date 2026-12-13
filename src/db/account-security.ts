import { createHmac } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { db } from './index.js'

export type SecurityCooldown = 'displayName' | 'password' | 'email'

const cooldownColumns: Record<SecurityCooldown, string> = {
  displayName: 'display_name_changed_at',
  password: 'password_changed_at',
  email: 'email_changed_at',
}

export async function reserveAccountCooldown(userId: string, action: SecurityCooldown, days: number) {
  const column = sql.raw(`"${cooldownColumns[action]}"`)
  const tableColumn = sql.raw(`public.account_security_policy."${cooldownColumns[action]}"`)
  const result = await db.execute(sql`
    INSERT INTO public.account_security_policy (user_id, ${column}, updated_at)
    VALUES (${userId}, now(), now())
    ON CONFLICT (user_id) DO UPDATE
      SET ${column} = now(), updated_at = now()
      WHERE ${tableColumn} IS NULL
         OR ${tableColumn} <= now() - (${days} * interval '1 day')
    RETURNING user_id
  `)
  return result.rows.length > 0
}

export async function consumePasswordResetAllowance(email: string) {
  const secret = process.env.BETTER_AUTH_SECRET
  if (!secret || secret.length < 32) throw new Error('Account security policy is unavailable.')
  const key = `reset:${createHmac('sha256', secret).update(email.trim().toLowerCase()).digest('hex')}`
  const result = await db.execute(sql`
    INSERT INTO public.account_security_policy (
      user_id, password_reset_day, password_reset_count, updated_at
    ) VALUES (
      ${key}, (now() AT TIME ZONE 'UTC')::date, 1, now()
    )
    ON CONFLICT (user_id) DO UPDATE SET
      password_reset_count = CASE
        WHEN public.account_security_policy.password_reset_day = (now() AT TIME ZONE 'UTC')::date
          THEN LEAST(public.account_security_policy.password_reset_count + 1, 4)
        ELSE 1
      END,
      password_reset_day = (now() AT TIME ZONE 'UTC')::date,
      updated_at = now()
    RETURNING password_reset_count
  `)
  return Number(result.rows[0]?.password_reset_count) <= 3
}
