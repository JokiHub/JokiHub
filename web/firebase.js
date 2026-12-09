import { initializeApp } from 'firebase/app'
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth'

let auth = null
let tiktokEnabled = false
let customDomain = ''

function readEnvConfig() {
  const env = import.meta.env || {}
  return {
    apiKey: env.VITE_FIREBASE_API_KEY || '',
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || '',
    projectId: env.VITE_FIREBASE_PROJECT_ID || '',
    storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || '',
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
    appId: env.VITE_FIREBASE_APP_ID || '',
  }
}

async function ensureAuth() {
  if (auth) return auth
  let config = readEnvConfig()
  try {
    const res = await fetch('/api/auth/config')
    if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
      const data = await res.json()
      tiktokEnabled = !!data.tiktokEnabled
      customDomain = typeof data.customDomain === 'string' ? data.customDomain.trim() : ''
      if (data.firebase?.apiKey) {
        config = {
          ...config,
          ...data.firebase,
          apiKey: config.apiKey || data.firebase.apiKey,
          projectId: config.projectId || data.firebase.projectId,
        }
      }
    }
  } catch {}
  if (!config.apiKey || !config.projectId) return null
  const app = initializeApp(config)
  auth = getAuth(app)
  return auth
}

export const isTikTokEnabled = () => tiktokEnabled
export const getCustomDomain = () => customDomain
export const isAuthReady = () => !!auth

let cachedToken = null
export const getCachedToken = () => cachedToken

export async function getIdToken() {
  const instance = await ensureAuth()
  if (!instance?.currentUser) {
    cachedToken = null
    return null
  }
  cachedToken = await instance.currentUser.getIdToken()
  return cachedToken
}

async function syncSessionCookie(user) {
  try {
    const token = user ? await user.getIdToken() : null
    cachedToken = token
    await fetch('/api/auth/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    })
  } catch {}
}

export async function initAuth(onChange) {
  const instance = await ensureAuth()
  if (!instance) {
    onChange(null)
    return null
  }
  return new Promise(resolve => {
    let settled = false
    onAuthStateChanged(instance, async user => {
      await syncSessionCookie(user)
      const mapped = user ? {
        id: user.uid,
        email: user.email,
        name: user.displayName || user.email?.split('@')[0] || 'Pemain',
        emailVerified: user.emailVerified || user.providerData.some(p => p.providerId === 'google.com') || user.uid.startsWith('tiktok_'),
      } : null
      onChange(mapped)
      if (!settled) {
        settled = true
        resolve(mapped)
      }
    })
  })
}

function authError(err) {
  const code = err?.code || ''
  if (code === 'auth/unauthorized-domain') {
    const hosts = [
      location.hostname,
      ...Array.from(location.ancestorOrigins || []).map(origin => {
        try { return new URL(origin).hostname } catch { return origin }
      }),
    ]
    const unique = [...new Set(hosts.filter(Boolean))].join(', ')
    return new Error(`Tambahkan domain ini ke Authorized domains Firebase: ${unique} — atau buka aplikasi di tab baru.`)
  }
  const messages = {
    'auth/configuration-not-found': 'Firebase Authentication belum diaktifkan di Firebase Console (Security → Authentication → Get started).',
    'auth/operation-not-allowed': 'Metode login ini belum diaktifkan di Firebase Authentication.',
    'auth/popup-closed-by-user': 'Login dibatalkan karena jendela pop-up ditutup.',
    'auth/popup-blocked': 'Pop-up login diblokir browser. Izinkan pop-up lalu coba lagi.',
    'auth/invalid-credential': 'Email atau kata sandi tidak sesuai.',
    'auth/wrong-password': 'Email atau kata sandi tidak sesuai.',
    'auth/user-not-found': 'Akun dengan email ini tidak ditemukan.',
    'auth/email-already-in-use': 'Email sudah terdaftar. Silakan masuk.',
    'auth/weak-password': 'Kata sandi terlalu lemah (minimal 6–8 karakter).',
    'auth/too-many-requests': 'Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.',
  }
  return new Error(messages[code] || err?.message || 'Gagal memproses autentikasi.')
}

export async function emailLogin(email, password) {
  const instance = await ensureAuth()
  if (!instance) throw new Error('Konfigurasi Firebase belum diatur.')
  let cred
  try {
    cred = await signInWithEmailAndPassword(instance, email, password)
  } catch (err) {
    throw authError(err)
  }
  if (!cred.user.emailVerified) {
    await sendEmailVerification(cred.user).catch(() => {})
    await signOut(instance)
    throw new Error('Email belum diverifikasi. Periksa kotak masuk email Anda.')
  }
  await syncSessionCookie(cred.user)
  return { id: cred.user.uid, email: cred.user.email, name: cred.user.displayName }
}

export async function emailSignup(email, password, name) {
  const instance = await ensureAuth()
  if (!instance) throw new Error('Konfigurasi Firebase belum diatur.')
  let cred
  try {
    cred = await createUserWithEmailAndPassword(instance, email, password)
  } catch (err) {
    throw authError(err)
  }
  if (name) await updateProfile(cred.user, { displayName: name })
  await sendEmailVerification(cred.user)
  await signOut(instance)
  return null
}

export async function googleLogin() {
  const instance = await ensureAuth()
  if (!instance) throw new Error('Konfigurasi Firebase belum diatur.')
  const provider = new GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  let cred
  try {
    cred = await signInWithPopup(instance, provider)
  } catch (err) {
    throw authError(err)
  }
  await syncSessionCookie(cred.user)
  return { id: cred.user.uid, email: cred.user.email, name: cred.user.displayName }
}

export async function tiktokLogin(customToken) {
  const instance = await ensureAuth()
  if (!instance) throw new Error('Konfigurasi Firebase belum diatur.')
  try {
    const cred = await signInWithCustomToken(instance, customToken)
    await syncSessionCookie(cred.user)
    return { id: cred.user.uid, email: cred.user.email, name: cred.user.displayName }
  } catch (err) {
    throw authError(err)
  }
}

export async function resetPassword(email) {
  const instance = await ensureAuth()
  if (!instance) throw new Error('Konfigurasi Firebase belum diatur.')
  try {
    await sendPasswordResetEmail(instance, email)
  } catch (err) {
    throw authError(err)
  }
}

export async function firebaseLogout() {
  const instance = await ensureAuth()
  if (instance) await signOut(instance)
  await syncSessionCookie(null)
}
