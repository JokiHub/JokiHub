import { betterAuth } from 'better-auth'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { Resend } from 'resend'
import { pool } from '../db/index.js'
import { consumePasswordResetAllowance, reserveAccountCooldown } from '../db/account-security.js'

const resend = new Resend(process.env.RESEND_API_KEY)
const sender = process.env.RESEND_EMAIL_DOMAIN?.trim()
  ? (process.env.RESEND_EMAIL_DOMAIN.includes('@')
      ? `JokiHub <${process.env.RESEND_EMAIL_DOMAIN.trim()}>`
      : `JokiHub <noreply@${process.env.RESEND_EMAIL_DOMAIN.trim()}>`)
  : 'JokiHub <onboarding@resend.dev>'

const baseURL =
  process.env.BETTER_AUTH_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined) ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined) ||
  process.env.V0_RUNTIME_URL ||
  'http://localhost:3000'

const deploymentOrigins = [
  process.env.BETTER_AUTH_TRUSTED_ORIGINS,
  ...(process.env.NODE_ENV === 'development'
    ? [process.env.V0_RUNTIME_URL, process.env.V0_DEV_APP_URL, process.env.V0_BUILD_URL, process.env.V0_SANDBOX_URL]
    : [
        process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
        process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined,
      ]),
]
  .flatMap(value => value?.split(',') || [])
  .map(value => value.trim())
  .filter(Boolean)

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)
}

async function sendEmail(to: string, subject: string, content: string) {
  const result = await resend.emails.send({
    from: sender,
    to,
    subject,
    html: `<main style="font-family:Arial,sans-serif;line-height:1.6;color:#17212b"><h1 style="font-size:22px">JokiHub</h1><p>${content}</p><p>Jika Anda tidak meminta email ini, abaikan pesan ini.</p></main>`, 
  })
  if (result.error) {
    console.error('[auth] Resend rejected an auth email:', result.error.name)
    throw new Error('Email could not be sent.')
  }
}

export const auth = betterAuth({
  database: pool,
  baseURL,
  trustedOrigins: [...new Set([baseURL, 'http://localhost:3000', ...deploymentOrigins])],
  socialProviders: process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim()
    ? {
        google: {
          clientId: process.env.GOOGLE_CLIENT_ID.trim(),
          clientSecret: process.env.GOOGLE_CLIENT_SECRET.trim(),
        },
      }
    : {},
  emailAndPassword: {
    enabled: true,
    autoSignIn: true,
    requireEmailVerification: true,
    sendResetPassword: async ({ user, url }) => {
      const safeUrl = escapeHtml(url)
      const content = `Gunakan tautan ini untuk mengatur ulang kata sandi akun ${escapeHtml(user.name)}: <a href="${safeUrl}">Atur ulang kata sandi</a>. Tautan ini hanya dapat digunakan sekali.`
      await sendEmail(user.email, 'Atur ulang kata sandi JokiHub', content)
    },
  },
  user: {
    changeEmail: { enabled: true },
  },
  rateLimit: {
    enabled: true,
  },
  hooks: {
    before: createAuthMiddleware(async context => {
      if (context.path === '/request-password-reset') {
        const requestBody = context.body as { email?: unknown } | undefined
        const email = typeof requestBody?.email === 'string' ? requestBody.email.trim().toLowerCase() : ''
        if (!email) return
        try {
          const allowed = await consumePasswordResetAllowance(email)
          if (!allowed) return context.json({ status: true })
        } catch {
          return context.json({ status: true })
        }
      }
      if (context.path === '/change-email') {
        const userId = context.context.session?.user.id
        if (!userId) return
        const allowed = await reserveAccountCooldown(userId, 'email', 7)
        if (!allowed) {
          throw new APIError('TOO_MANY_REQUESTS', { message: 'Email hanya dapat diubah satu kali setiap 7 hari.' })
        }
      }
      if (context.path === '/reset-password') {
        const requestBody = context.body as { token?: unknown; newPassword?: unknown } | undefined
        const requestQuery = context.query as { token?: unknown } | undefined
        const token = typeof requestBody?.token === 'string'
          ? requestBody.token
          : typeof requestQuery?.token === 'string' ? requestQuery.token : ''
        const newPassword = typeof requestBody?.newPassword === 'string' ? requestBody.newPassword : ''
        if (!token || newPassword.length < 8 || newPassword.length > 128) return
        const verification = await context.context.internalAdapter.findVerificationValue(`reset-password:${token}`)
        if (!verification || verification.expiresAt < new Date() || typeof verification.value !== 'string') return
        const allowed = await reserveAccountCooldown(verification.value, 'password', 7)
        if (!allowed) {
          throw new APIError('TOO_MANY_REQUESTS', { message: 'Kata sandi hanya dapat diubah satu kali setiap 7 hari, termasuk melalui tautan reset.' })
        }
      }
    }),
  },
  databaseHooks: {
    user: {
      update: {
        before: async (data, context) => {
          const sessionUser = context.context.session?.user
          if (!sessionUser || typeof data.name !== 'string' || data.name === sessionUser.name) return { data }
          const adminEmail = (process.env.JOKIHUB_ADMIN_EMAIL || process.env.RANKFORGE_ADMIN_EMAIL || '').trim().toLowerCase()
          if (sessionUser.email.trim().toLowerCase() !== adminEmail) {
            const allowed = await reserveAccountCooldown(sessionUser.id, 'displayName', 30)
            if (!allowed) {
              throw new APIError('TOO_MANY_REQUESTS', { message: 'Nama panggilan hanya dapat diubah satu kali setiap 30 hari.' })
            }
          }
          return { data }
        },
      },
    },
    account: {
      update: {
        before: async (data, context) => {
          const userId = context.context.session?.user.id
          if (!userId || typeof data.password !== 'string') return { data }
          const allowed = await reserveAccountCooldown(userId, 'password', 7)
          if (!allowed) {
            throw new APIError('TOO_MANY_REQUESTS', { message: 'Kata sandi hanya dapat diubah satu kali setiap 7 hari.' })
          }
          return { data }
        },
      },
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      const safeUrl = escapeHtml(url)
      const content = `Halo ${escapeHtml(user.name)}, verifikasi email Anda untuk mengaktifkan akun JokiHub: <a href="${safeUrl}">Verifikasi email</a>. Tautan ini hanya dapat digunakan sekali.`
      await sendEmail(user.email, 'Verifikasi email JokiHub', content)
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
  },
  ...(process.env.NODE_ENV === 'development'
    ? {
        advanced: {
          defaultCookieAttributes: {
            sameSite: 'none' as const,
            secure: true,
          },
        },
      }
    : {}),
})
