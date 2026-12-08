import { registerSW } from 'virtual:pwa-register'
import { button, icon, modal, toast } from './ui'

let deferredPrompt = null
let installed = false
let online = typeof navigator !== 'undefined' ? navigator.onLine : true
let listeners = new Set()
let swRegistered = false

export function isStandalone() {
  if (typeof window === 'undefined') return false
  return window.matchMedia('(display-mode: standalone)').matches
    || window.navigator.standalone === true
    || document.referrer.startsWith('android-app://')
}

export function isIOS() {
  if (typeof navigator === 'undefined') return false
  return /iphone|ipad|ipod/i.test(navigator.userAgent)
}

export function getPWAState() {
  return {
    installed: installed || isStandalone(),
    installable: !!deferredPrompt,
    ios: isIOS(),
    online,
  }
}

function notify() {
  const state = getPWAState()
  updateOfflineBanner(state.online)
  for (const fn of listeners) fn(state)
}

export function subscribePWA(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function updateOfflineBanner(isOnline) {
  let banner = document.querySelector('#offline-banner')
  if (isOnline) {
    if (banner) banner.hidden = true
    return
  }
  if (!banner) {
    banner = document.createElement('div')
    banner.id = 'offline-banner'
    banner.className = 'offline-banner'
    banner.setAttribute('role', 'status')
    banner.innerHTML = '<i></i><span>Mode Offline — Menampilkan data tersimpan</span>'
    document.body.append(banner)
  }
  banner.hidden = false
}

export function initPWA() {
  if (!swRegistered) {
    swRegistered = true
    if (import.meta.env.DEV) {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistrations().then(regs => {
          for (const reg of regs) void reg.unregister()
        }).catch(() => {})
      }
    } else {
      const hadController = !!navigator.serviceWorker?.controller
      let refreshing = false
      navigator.serviceWorker?.addEventListener?.('controllerchange', () => {
        if (!hadController || refreshing) return
        refreshing = true
        window.location.reload()
      })
      try { registerSW({ immediate: true }) } catch {}
    }
  }
  installed = isStandalone()
  online = typeof navigator !== 'undefined' ? navigator.onLine : true
  updateOfflineBanner(online)

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault()
    deferredPrompt = event
    notify()
  })

  window.addEventListener('appinstalled', () => {
    installed = true
    deferredPrompt = null
    toast('Aplikasi JokiHub berhasil dipasang.')
    notify()
  })

  window.addEventListener('online', () => {
    online = true
    notify()
    toast('Kembali online.')
  })

  window.addEventListener('offline', () => {
    online = false
    notify()
  })

  const mq = window.matchMedia?.('(display-mode: standalone)')
  mq?.addEventListener?.('change', () => {
    installed = isStandalone()
    notify()
  })
}

export async function promptInstallApp() {
  if (isStandalone()) {
    toast('Aplikasi JokiHub sudah terpasang.')
    return
  }
  if (deferredPrompt) {
    await deferredPrompt.prompt()
    const choice = await deferredPrompt.userChoice.catch(() => ({ outcome: 'dismissed' }))
    if (choice.outcome === 'accepted') {
      installed = true
      deferredPrompt = null
      notify()
    }
    return
  }
  if (isIOS()) {
    modal(
      'Pasang di iPhone / iPad',
      `<div class="steps">
        <div><span>01</span><div><h3>Buka menu Bagikan Safari</h3><p>Ketuk ikon <strong>Bagikan</strong> (kotak dengan panah ke atas) pada bilah bawah Safari.</p></div></div>
        <div><span>02</span><div><h3>Tambahkan ke Layar Utama</h3><p>Gulir ke bawah lalu pilih <strong>Tambah ke Layar Utama (Add to Home Screen)</strong> dan ketuk <strong>Tambah</strong>.</p></div></div>
      </div>${button('Mengerti', 'close', 'primary')}`,
      'APLIKASI MOBILE',
    )
    return
  }
  const inIframe = window.self !== window.top
  modal(
    'Pasang Aplikasi JokiHub',
    `<div class="steps">
      ${inIframe ? '<div><span>01</span><div><h3>Buka di tab browser utama</h3><p>Pratinjau tersemat membatasi dialog pemasangan langsung. Buka URL aplikasi di tab baru Chrome / Edge Android.</p></div></div>' : ''}
      <div><span>${inIframe ? '02' : '01'}</span><div><h3>Instal sebagai Aplikasi HP</h3><p>Ketuk menu browser (titik tiga di pojok kanan atas) lalu pilih <strong>Tambahkan ke layar utama</strong> atau <strong>Instal aplikasi</strong>.</p></div></div>
      <div><span>${inIframe ? '03' : '02'}</span><div><h3>Siap Layar Penuh</h3><p>Ikon JokiHub akan muncul di layar beranda HP dengan mode layar penuh seperti aplikasi Play Store.</p></div></div>
    </div>${button('Tutup', 'close', 'primary')}`,
    'APLIKASI MOBILE',
  )
}

export function installNavButton(variant = 'topbar') {
  const { installed: isAppInstalled } = getPWAState()
  if (isAppInstalled) return ''
  if (variant === 'sidebar') {
    return `<button class="nav-item install-nav-btn" data-action="install-app">${icon('smartphone')}<span>Pasang Aplikasi</span></button>`
  }
  return `<button class="btn secondary compact install-top-btn" data-action="install-app" aria-label="Pasang aplikasi di HP">${icon('smartphone')}<span>Pasang App</span></button>`
}
