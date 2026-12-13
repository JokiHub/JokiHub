let cachedUser = null
let cachedCustomDomain = ''
let cachedGoogleEnabled = false
export const getCustomDomain = () => cachedCustomDomain
export const isGoogleLoginEnabled = () => cachedGoogleEnabled

async function authRequest(endpoint, payload, failureMessage) {
  const response = await fetch(`/api/auth/${endpoint}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok || result.error) {
    const errorPayload = result.error && typeof result.error === 'object' ? result.error : result
    if (response.status === 429 && typeof errorPayload.message === 'string') {
      throw new Error(errorPayload.message)
    }
    const message = failureMessage || (endpoint === 'sign-in/email'
      ? 'Email/kata sandi tidak sesuai atau email belum diverifikasi. Akun lama? Daftar dengan email yang sama untuk menautkan data.'
      : 'Permintaan autentikasi tidak dapat diproses.')
    throw new Error(message)
  }
  return result
}

async function currentUser() {
  const response = await fetch('/api/auth/session', { credentials: 'same-origin', cache: 'no-store' })
  if (!response.ok) throw new Error('Sesi tidak dapat diperiksa.')
  const result = await response.json()
  cachedUser = result && typeof result.id === 'string' ? result : null
  return cachedUser
}

export const getCachedToken = () => null
export async function getIdToken() { return null }

export async function initAuth(onChange) {
  const [user, config] = await Promise.all([
    currentUser(),
    fetch('/api/auth/config', { credentials: 'same-origin', cache: 'no-store' }).then(response => response.ok ? response.json() : {}).catch(() => ({})),
  ])
  cachedCustomDomain = typeof config.customDomain === 'string' ? config.customDomain.trim() : ''
  cachedGoogleEnabled = config.googleEnabled === true
  onChange(user)
  return user
}

export async function emailLogin(email, password) {
  await authRequest('sign-in/email', { email, password })
  const user = await currentUser()
  if (!user) throw new Error('Sesi masuk tidak dapat dibuat.')
  return user
}

export async function emailSignup(email, password, name) {
  await authRequest(
    'sign-up/email',
    { email, password, name },
    'Pendaftaran belum dapat diselesaikan. Jika akun sudah dibuat, masuk ke halaman Masuk lalu gunakan Kirim ulang email verifikasi.',
  )
  return null
}

export async function googleLogin() {
  const response = await fetch('/api/auth/sign-in/social', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'google', callbackURL: `${location.origin}/` }),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok || typeof result.url !== 'string') {
    throw new Error('Masuk dengan Google belum dapat diproses. Coba lagi nanti.')
  }
  location.assign(result.url)
}

export async function resendVerification(email) {
  await authRequest('send-verification-email', {
    email,
    callbackURL: `${location.origin}/`,
  })
}

export async function resetPassword(email) {
  await authRequest('request-password-reset', {
    email,
    redirectTo: `${location.origin}/?reset=1`,
  })
}

export async function changePassword(currentPassword, newPassword) {
  await authRequest('change-password', { currentPassword, newPassword, revokeOtherSessions: true }, 'Kata sandi saat ini tidak sesuai atau kata sandi baru tidak memenuhi syarat.')
}

export async function changeEmail(newEmail) {
  await authRequest('change-email', {
    newEmail,
    callbackURL: `${location.origin}/dashboard/profil`,
  }, 'Email baru tidak dapat digunakan. Pastikan email belum dipakai akun lain.')
}

export async function completePasswordReset(newPassword) {
  const token = new URLSearchParams(location.search).get('token')
  if (!token) throw new Error('Tautan atur ulang kata sandi tidak valid atau sudah kedaluwarsa.')
  await authRequest('reset-password', { newPassword, token })
  cachedUser = null
}

export async function firebaseLogout() {
  await authRequest('sign-out', {})
  cachedUser = null
}
