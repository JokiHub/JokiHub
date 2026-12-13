import { completePasswordReset, emailLogin, emailSignup, firebaseLogout, getCachedToken, googleLogin, initAuth, isGoogleLoginEnabled, resendVerification, resetPassword } from './firebase'
import { categories, games, otherCategories, otherSamples, samples } from './games'
import { legalPage } from './legal'
import { initPWA, installNavButton, promptInstallApp, subscribePWA } from './pwa'
import { api, bindForms, boxEmpty, button, date, esc, field, formatDuration, icon, input, modal, picture, presenceBadge, rupiah, submit, textarea, toast } from './ui'
import './styles.css'
import './legal.css'
import { inject } from '@vercel/analytics'

inject()

const root = document.querySelector('#app')
const dialog = document.querySelector('#modal')
const navRole = { admin: 'Admin', assistant: 'Asisten', merchant: 'Merchant', booster: 'Penjoki', user: 'Pemain' }
function getSavedTheme() {
  try {
    const savedTheme = localStorage.getItem('jokihub-theme')
    if (savedTheme === 'light' || savedTheme === 'dark') return savedTheme
  } catch {}
  return null
}
function applyTheme(theme, persist = true) {
  const next = theme === 'light' ? 'light' : 'dark'
  document.documentElement.dataset.theme = next
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', next === 'light' ? '#eff3f5' : '#0a0e14')
  try {
    if (persist) localStorage.setItem('jokihub-theme', next)
    else localStorage.removeItem('jokihub-theme')
  } catch {}
  return next
}
const savedTheme = getSavedTheme()
const systemTheme = window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
const model = { listings: samples, otherListings: otherSamples, game: 'all', category: 'all', otherCategory: 'all', onlyAvailable: true, search: '', sort: 'new', theme: applyTheme(savedTheme || systemTheme, savedTheme !== null), user: null, actor: null, actorId: null, promo: '', signupBonus: null, boosterSignupBonus: null, supportContact: null, showAll: false, otherShowAll: false, mobile: false, ready: false, alerts: [], unreadAlerts: 0 }
function extractReferralCode(raw) {
  const trimmed = String(raw || '').trim()
  if (!trimmed) return ''
  let candidate = trimmed
  try {
    if (trimmed.includes('://') || trimmed.includes('ref=')) {
      const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://jokihub.local/${trimmed.replace(/^\/+/, '')}`)
      candidate = parsed.searchParams.get('ref') || ''
    }
  } catch {}
  return /^[a-f\d]{10}$/i.test(candidate) ? candidate.toLowerCase() : ''
}
function getStoredReferral() {
  return extractReferralCode(localStorage.getItem('jokihub-referral') || sessionStorage.getItem('rankforge-referral') || '')
}
function setStoredReferral(raw) {
  const code = extractReferralCode(raw)
  if (code) {
    localStorage.setItem('jokihub-referral', code)
    sessionStorage.setItem('rankforge-referral', code)
  } else {
    localStorage.removeItem('jokihub-referral')
    sessionStorage.removeItem('rankforge-referral')
  }
  return code
}
const referral = new URLSearchParams(location.search).get('ref')
if (referral) setStoredReferral(referral)
let collection = 0
let selectedOrder = null
let intendedRoute = null
let dashboardModule
let globalStream = null

export function navigate(path) {
  if (location.pathname !== path || location.search) history.pushState({}, '', path)
  model.mobile = false
  window.scrollTo(0, 0)
  void drawRoute()
}

function updateBell() {
  const bell = document.querySelector('.bell')
  if (!bell) return
  bell.classList.toggle('unread', model.unreadAlerts > 0)
  const badge = bell.querySelector('.bell-count')
  if (model.unreadAlerts > 0) {
    const text = model.unreadAlerts > 99 ? '99+' : String(model.unreadAlerts)
    if (badge) badge.textContent = text
    else bell.insertAdjacentHTML('beforeend', `<span class="bell-count">${text}</span>`)
  } else if (badge) {
    badge.remove()
  }
}

export function pushNotifications(events) {
  if (!Array.isArray(events) || !events.length) return
  const existingIds = new Set(model.alerts.map(item => item.id))
  const fresh = events.filter(item => !existingIds.has(item.id))
  if (!fresh.length) return
  model.alerts = [...fresh.reverse(), ...model.alerts].slice(0, 60)
  model.unreadAlerts += fresh.length
  updateBell()
  const latest = fresh[fresh.length - 1]
  toast(latest.label)
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden) {
    try { new Notification('JokiHub', { body: latest.label }) } catch {}
  }
}

function stopGlobalStream() {
  globalStream?.close()
  globalStream = null
}

function startGlobalStream() {
  stopGlobalStream()
  if (!model.user || location.pathname.startsWith('/dashboard')) return
  const cursor = model.alerts[0]?.id || 0
  globalStream = new EventSource(`/api/events?after=${cursor}`)
  globalStream.addEventListener('update', event => {
    try {
      const events = JSON.parse(event.data)
      pushNotifications(events)
    } catch {}
  })
}

let heartbeatTimer = null

function pingPresence() {
  if (!model.user || document.visibilityState === 'hidden') return
  void api('presence', { status: 'ping' }).catch(() => {})
}

function sendOfflineKeepalive() {
  if (!model.user) return
  const token = getCachedToken()
  const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }
  void fetch('/api/presence', {
    method: 'POST',
    headers,
    body: JSON.stringify({ status: 'offline' }),
    keepalive: true,
    credentials: 'same-origin',
  }).catch(() => {})
}

function stopHeartbeat() {
  clearInterval(heartbeatTimer)
  heartbeatTimer = null
}

function startHeartbeat(skipImmediate = false) {
  stopHeartbeat()
  if (!model.user) return
  if (!skipImmediate) pingPresence()
  heartbeatTimer = setInterval(pingPresence, 120000)
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') pingPresence()
})
window.addEventListener('pagehide', sendOfflineKeepalive)

async function syncAlerts() {
  if (!model.user) return
  try {
    const snap = await api('dashboard')
    model.actor = snap.actor
    renderSignupBonusBanner()
    model.alerts = snap.alerts || []
    model.unreadAlerts = snap.unreadAlerts ?? 0
    updateBell()
    startGlobalStream()
    startHeartbeat(true)
  } catch {}
}

const sidebarLink = (label, glyph, action, active = false) => `<button class="nav-item ${active ? 'selected' : ''}" data-action="${action}" ${active ? 'aria-current="page"' : ''}>${icon(glyph)}<span>${label}</span>${active ? icon('chevron-right') : ''}</button>`

const bottomTab = (label, glyph, action, active = false) => `<button class="mobile-tab ${active ? 'active' : ''}" data-action="${action}" ${active ? 'aria-current="page"' : ''}>${icon(glyph)}<span>${label}</span></button>`

function shell() {
  const path = location.pathname
  const count = model.unreadAlerts > 0 ? `<span class="bell-count">${model.unreadAlerts > 99 ? '99+' : model.unreadAlerts}</span>` : ''
  const isHome = path === '/' || path.startsWith('/joki/')
  const isJokiPage = path === '/jasa-joki'
  const isOtherPage = path === '/jasa-lain'
  const isOrders = path.includes('/pesanan')
  const isWallet = path.includes('/dompet')
  const isRef = path.includes('/referral')
  const isAccount = path.startsWith('/dashboard') && !isOrders && !isWallet && !isRef
  const isLight = model.theme === 'light'
  const themeBtn = `<button class="icon-btn theme-toggle" data-action="toggle-theme" aria-label="${isLight ? 'Ganti ke tema gelap' : 'Ganti ke tema terang'}" title="${isLight ? 'Tema Gelap' : 'Tema Terang'}">${icon(isLight ? 'moon' : 'sun')}</button>`
  const memberNav = model.user ? `<a class="nav-item ${path === '/dashboard/member' ? 'selected' : ''}" href="/dashboard/member" data-link ${path === '/dashboard/member' ? 'aria-current="page"' : ''}>${icon('user')}<span>Member Area</span>${path === '/dashboard/member' ? icon('chevron-right') : ''}</a>${sidebarLink('Jasa Joki', 'swords', 'joki-page', isJokiPage)}${sidebarLink('Jasa Lain', 'briefcase', 'other-page', isOtherPage)}${sidebarLink('Pesanan', 'package', 'orders', isOrders)}${sidebarLink('Dompet', 'wallet', 'wallet', isWallet)}${sidebarLink('Referral', 'gift', 'referral', isRef)}` : `${sidebarLink('Masuk', 'user', 'login')}${sidebarLink('Daftar', 'plus', 'signup')}`
  root.innerHTML = `<header class="topbar"><div class="brand-wrap"><button class="icon-btn mobile-toggle" data-action="mobile" aria-label="Buka menu">${icon('menu')}</button><a class="brand" href="/" data-link><img src="/forge.svg" alt="" width="36" height="36"><span>JOKI<span>HUB</span><i>.</i></span></a></div>
    <div class="top-content"><label class="global-search">${icon('search')}<input id="global-search" value="${esc(model.search)}" placeholder="Cari game, joki, atau jasa lain..." aria-label="Cari game atau jasa"><kbd>/</kbd></label>
    <div class="top-actions"><span class="region"><span></span> ID</span>${themeBtn}${installNavButton('topbar')}<button class="icon-btn bell ${model.unreadAlerts > 0 ? 'unread' : ''}" data-action="notifications" aria-label="Notifikasi">${icon('bell')}${count}</button><span class="top-divider"></span>${model.user ? `<button class="btn secondary account-btn" data-action="dashboard">${icon('user')} ${esc(model.actor?.name || model.user.name || 'Akun Saya')}</button>` : `${button('Masuk', 'login', 'text-btn')}${button('Daftar', 'signup', 'primary compact', 'arrow-up-right')}`}</div></div></header>
    <aside class="sidebar ${model.mobile ? 'sidebar-open' : ''}"><div class="nav-groups"><div class="nav-group"><div class="nav-caption">MARKETPLACE</div>${sidebarLink('Beranda', 'grid', 'home', path === '/')}${memberNav}</div>
    <div class="nav-group"><div class="nav-caption">DUKUNGAN</div>${sidebarLink('Cara Kerja', 'message', 'how')}${sidebarLink('Pusat Bantuan', 'circle-help', 'support', path.includes('/bantuan'))}${model.user ? installNavButton('sidebar') : ''}${model.user ? sidebarLink('Keluar', 'logout', 'logout') : ''}</div></div>
    <div class="sidebar-lower"><div class="join-card"><div class="join-icon">${icon('zap')}</div><strong>Skill jadi cuan.</strong><p>Ubah kemampuan gaming kamu jadi penghasilan.</p><button data-action="join">Jadi Penjoki ${icon('arrow-up-right')}</button></div>${sidebarLink(isLight ? 'Tema Gelap' : 'Tema Terang', isLight ? 'moon' : 'sun', 'toggle-theme')}<div class="sidebar-foot"><i></i> JOKIHUB NETWORK <span>v.01</span></div></div></aside><main id="content" tabindex="-1"><div id="route-content"></div><div id="site-footer"></div></main>
    <nav class="mobile-bottom-nav" aria-label="Navigasi Mobile">${bottomTab('Beranda', 'grid', 'home', isHome)}${model.user ? `${bottomTab('Jasa Joki', 'swords', 'joki-page', isJokiPage)}${bottomTab('Jasa Lain', 'briefcase', 'other-page', isOtherPage)}${bottomTab('Pesanan', 'package', 'orders', isOrders)}${bottomTab('Akun', 'user', 'dashboard', isAccount)}` : ''}</nav>`
  renderSiteFooter(path)
}

const isServicePromoted = service => !!service?.promoted && (!service.promotedUntil || new Date(service.promotedUntil).getTime() > Date.now())

function serviceCard(service, variant = 'row') {
  const isOther = service.listingType === 'other'
  const game = games.find(item => item.id === service.game) || { id: 'other', name: 'Jasa Lain', category: service.category, image: 'game-3', color: '#38bdf8', emblem: 'briefcase' }
  const completed = Number(service.completedOrders || 0)
  const wrText = service.winRate != null ? `${esc(service.winRate)}%` : 'Baru'
  const activeCount = Number(service.activeOrders || 0)
  const maxActive = Number(service.maxActiveOrders || 5)
  const full = !!service.slotFull || activeCount >= maxActive
  const promoted = isServicePromoted(service)
  const roleTag = isOther ? (service.sellerRole === 'merchant' ? 'Merchant' : 'Penjoki') : game.name
  const sellerDisplay = (!isOther && service.slug)
    ? `<a href="/joki/${esc(service.slug)}" data-link>${esc(service.seller)}</a>`
    : `<span>${esc(service.seller)}${isOther ? ` · ${esc(roleTag)}` : ''}</span>`
  if (!isOther && variant === 'row') return `<article class="service-row ${promoted ? 'service-promoted' : ''} ${full ? 'service-full' : ''}" style="--game-color:${game.color}"><div class="service-row-main"><div class="service-meta-row"><span class="service-game">${esc(game.name)}</span><span class="service-duration">${icon('clock')} ${esc(formatDuration(service.durationHours || 24))}</span></div><button class="service-title" data-action="service:${esc(service.id)}">${esc(service.title)}</button><div class="seller-line"><span class="mini-avatar">${icon(game.emblem)}</span>${sellerDisplay}${!service.sample ? '<span class="verified-mark" title="Identitas terverifikasi">' + icon('shield') + '</span>' : ''}${service.rating ? `<span class="rating">${icon('star')}${esc(service.rating)} (${esc(service.reviews)})</span>` : ''}${!service.sample ? presenceBadge(!!service.online) : ''}</div></div><div class="service-stats"><span>${icon('check')} <strong>${esc(completed)}</strong> selesai</span><span>${icon('trophy')} WR <strong>${wrText}</strong></span><span class="${full ? 'slot-stat-full' : ''}">${icon('users')} <strong>${esc(activeCount)}/${esc(maxActive)}</strong> aktif</span></div><div class="service-row-price"><span>Mulai dari</span><strong>${rupiah(service.price)}</strong></div><button class="row-action" data-action="service:${esc(service.id)}" aria-label="Lihat ${esc(service.title)}">Lihat ${icon('arrow-up-right')}</button></article>`
  return `<article class="service-card ${promoted ? 'service-promoted' : ''} ${full ? 'service-full' : ''}" style="--game-color:${game.color}">${isOther ? `<button class="service-art other-service-art" data-action="service:${esc(service.id)}" aria-label="Lihat ${esc(service.title)}">${service.bannerUrl ? `<img src="${esc(service.bannerUrl)}" loading="lazy" alt="">` : `<div class="other-art-bg">${icon('briefcase')}</div>`}<span class="service-pill">${esc(service.category)}</span>${promoted ? `<span class="promo-badge">${icon('sparkles')} UNGGULAN</span>` : ''}${full ? `<span class="slot-full-label">SLOT PENUH (${esc(maxActive)}/${esc(maxActive)})</span>` : ''}</button>` : ''}<div class="service-info"><div class="service-meta-row"><span class="service-game">${esc(isOther ? roleTag : game.name)}</span><span class="service-duration">${icon('clock')} ${esc(formatDuration(service.durationHours || 24))}</span></div><button class="service-title" data-action="service:${esc(service.id)}">${esc(service.title)}</button><div class="seller-line"><span class="mini-avatar">${icon(game.emblem)}</span>${sellerDisplay}${!service.sample ? '<span class="verified-mark" title="Identitas terverifikasi">' + icon('shield') + '</span>' : ''}${service.rating ? `<span class="rating">${icon('star')}${esc(service.rating)} (${esc(service.reviews)})</span>` : ''}${!service.sample ? presenceBadge(!!service.online) : ''}</div><div class="service-stats"><span>${icon('check')} <strong>${esc(completed)}</strong> selesai</span><span>${icon('trophy')} WR <strong>${wrText}</strong></span><span class="${full ? 'slot-stat-full' : ''}">${icon('users')} <strong>${esc(activeCount)}/${esc(maxActive)}</strong> aktif</span></div><div class="service-price"><div><span>Mulai dari</span><strong>${rupiah(service.price)}</strong></div><button class="icon-btn" data-action="service:${esc(service.id)}" aria-label="Lihat layanan">${icon('arrow-up-right')}</button></div></div></article>`
}

function gameCard(game, index) {
  return `<button class="game-card ${model.game === game.id ? 'active' : ''}" style="--game-color:${game.color};--card-index:${index}" data-action="game:${game.id}" aria-pressed="${model.game === game.id}">${picture(game.image, 560, 'loading="eager"')}<div class="game-card-copy"><div class="game-emblem">${icon(game.emblem)}</div><small>${game.category}</small><strong>${game.name}</strong></div><span class="game-arrow">${icon('arrow-up-right')}</span></button>`
}

function listingRows() {
  const query = model.search.trim().toLowerCase()
  const filtered = model.listings.filter(service => {
    const game = games.find(item => item.id === service.game)
    const full = !!service.slotFull || Number(service.activeOrders || 0) >= Number(service.maxActiveOrders || 5)
    return (model.game === 'all' || model.game === service.game)
      && (model.category === 'all' || model.category === service.category)
      && (!model.onlyAvailable || service.sample || !full)
      && (!query || [service.title, service.seller, service.category, game?.name, game?.short].some(value => value?.toLowerCase().includes(query)))
  })
  filtered.sort((left, right) => {
    const promoDiff = Number(isServicePromoted(right)) - Number(isServicePromoted(left))
    if (promoDiff) return promoDiff
    if (model.sort === 'low') return left.price - right.price
    if (model.sort === 'high') return right.price - left.price
    if (model.sort === 'rating') return (right.rating || 0) - (left.rating || 0)
    return 0
  })
  return filtered
}

function otherListingRows() {
  const query = model.search.trim().toLowerCase()
  const filtered = model.otherListings.filter(service => {
    const full = !!service.slotFull || Number(service.activeOrders || 0) >= Number(service.maxActiveOrders || 5)
    return (model.otherCategory === 'all' || model.otherCategory === service.category)
      && (!model.onlyAvailable || service.sample || !full)
      && (!query || [service.title, service.seller, service.category, service.description].some(value => value?.toLowerCase().includes(query)))
  })
  filtered.sort((left, right) => {
    const promoDiff = Number(isServicePromoted(right)) - Number(isServicePromoted(left))
    if (promoDiff) return promoDiff
    if (model.sort === 'low') return left.price - right.price
    if (model.sort === 'high') return right.price - left.price
    if (model.sort === 'rating') return (right.rating || 0) - (left.rating || 0)
    return 0
  })
  return filtered
}

function renderListings() {
  const results = document.querySelector('#results')
  if (!results) return
  const rows = listingRows()
  const note = document.querySelector('#results-note')
  const hasFilter = model.search || model.game !== 'all' || model.category !== 'all'
  note.textContent = hasFilter
    ? `${rows.length} layanan ditemukan${model.onlyAvailable ? ' (hanya penjoki dengan slot tersedia)' : ''}`
    : model.onlyAvailable
      ? 'Menampilkan penjoki dengan slot pesanan aktif tersedia (maks. 5 pesanan aktif).'
      : 'Pilih layanan yang cocok dengan target bermainmu.'
  const searchQuery = model.search.trim()
  const hasSearchFilters = model.game !== 'all' || model.category !== 'all'
  results.innerHTML = rows.length
    ? rows.slice(0, model.showAll ? 100 : 8).map(service => serviceCard(service, 'card')).join('')
    : searchQuery
      ? boxEmpty('Tidak ada hasil pencarian', `Tidak ada layanan yang cocok dengan “${searchQuery}”. Coba kata kunci lain atau atur ulang filter.`, 'search')
      : hasSearchFilters
        ? boxEmpty('Layanan belum ditemukan', 'Tidak ada layanan yang cocok dengan filter ini. Coba ubah atau atur ulang filter.', 'search')
        : boxEmpty(
            model.onlyAvailable ? 'Belum ada penjoki dengan slot tersedia' : 'Layanan belum ditemukan',
            model.onlyAvailable ? 'Penjoki yang aktif saat ini sudah mencapai batas maksimal 5 pesanan aktif, atau coba ubah filter.' : 'Coba kata kunci lain atau atur ulang filter.',
            'search',
          )
  document.querySelector('#all-listings').hidden = rows.length <= 8
}

function renderOtherPreview() {
  const host = document.querySelector('#other-preview-results')
  if (!host) return
  const rows = otherListingRows()
  host.innerHTML = rows.length
    ? rows.slice(0, 6).map(serviceCard).join('')
    : boxEmpty('Belum ada layanan Jasa Lain', 'Penjoki dapat menawarkan jasa lain tanpa KYC; merchant wajib terverifikasi.', 'briefcase')
}

function renderOtherPageResults() {
  const host = document.querySelector('#other-page-results')
  if (!host) return
  const rows = otherListingRows()
  const note = document.querySelector('#other-results-note')
  if (note) {
    note.textContent = `${rows.length} layanan Jasa Lain tersedia dari Penjoki dan Merchant.`
  }
  const searchQuery = model.search.trim()
  host.innerHTML = rows.length
    ? rows.slice(0, model.otherShowAll ? 100 : 12).map(serviceCard).join('')
    : searchQuery
      ? boxEmpty('Tidak ada hasil pencarian', `Tidak ada Jasa Lain yang cocok dengan “${searchQuery}”. Coba kata kunci lain.`, 'search')
      : boxEmpty('Layanan Jasa Lain belum ditemukan', 'Coba ubah kategori atau kata kunci pencarian.', 'search')
}

function renderJokiPageResults() {
  const host = document.querySelector('#joki-page-results')
  if (!host) return
  const rows = listingRows()
  const note = document.querySelector('#joki-results-note')
  if (note) {
    note.textContent = `${rows.length} iklan jasa joki tersedia dari Penjoki.`
  }
  const searchQuery = model.search.trim()
  host.innerHTML = rows.length
    ? rows.slice(0, model.showAll ? 100 : 12).map(service => serviceCard(service, 'row')).join('')
    : searchQuery
      ? boxEmpty('Tidak ada hasil pencarian', `Tidak ada iklan joki yang cocok dengan “${searchQuery}”. Coba kata kunci atau game lain.`, 'search')
      : boxEmpty('Iklan jasa joki belum ditemukan', 'Coba ubah game atau kata kunci pencarian.', 'search')
  const more = document.querySelector('#all-joki-listings')
  if (more) more.hidden = rows.length <= 12 || model.showAll
}

function formatPromoDate(isoDate) {
  if (!isoDate) return ''
  const parsed = new Date(`${isoDate}T00:00:00+07:00`)
  return Number.isFinite(parsed.getTime())
    ? new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }).format(parsed)
    : isoDate
}

function renderSignupBonusBanner() {
  const host = document.querySelector('#signup-bonus-banner')
  if (!host) return
  const isBoosterOrMerchant = model.actor?.role === 'booster' || model.actor?.role === 'merchant'
  const memberBonus = !model.actor || model.actor.signupBonusEligible ? model.signupBonus : null
  const boosterBonus = !isBoosterOrMerchant && (!model.actor || model.actor.boosterSignupBonusEligible)
    ? model.boosterSignupBonus
    : null
  const banners = []
  if (memberBonus?.active && memberBonus.amount) {
    const cta = model.user
      ? `<a href="/dashboard/profil" data-link class="btn primary compact">Lengkapi Profil ${icon('arrow-right')}</a>`
      : button('Daftar & Lengkapi Profil', 'signup', 'primary compact', 'arrow-up-right')
    banners.push(`<section class="promo-banner signup-bonus-banner"><div class="feature-icon">${icon('sparkles')}</div><div><h2>Bonus ${rupiah(memberBonus.amount)} Untuk Member Baru!</h2><p>Daftar dan lengkapi profil selama periode <strong>${esc(formatPromoDate(memberBonus.startDate))} – ${esc(formatPromoDate(memberBonus.endDate))}</strong>. Tidak perlu verifikasi identitas untuk mendapatkan bonus saldo.</p></div>${cta}</section>`)
  }
  if (boosterBonus?.active && boosterBonus.amount) {
    const cta = model.user
      ? `<a href="/dashboard/profil" data-link class="btn primary compact">Lihat Profil ${icon('arrow-right')}</a>`
      : button('Daftar Jadi Penjoki', 'signup', 'primary compact', 'arrow-up-right')
    const recipientText = boosterBonus.recipientLimit > 0 ? ` Untuk ${boosterBonus.recipientLimit} Penjoki Tercepat` : ' Untuk Penjoki Tercepat'
    banners.push(`<section class="promo-banner signup-bonus-banner"><div class="feature-icon">${icon('sparkles')}</div><div><h2>Bonus ${rupiah(boosterBonus.amount)}${recipientText} Tanpa Verifikasi Identitas!</h2><p>Daftar selama periode <strong>${esc(formatPromoDate(boosterBonus.startDate))} – ${esc(formatPromoDate(boosterBonus.endDate))}</strong>, lalu pilih peran Penjoki di profil. Bonus diberikan sesuai urutan tercepat selama promo berlangsung.</p></div>${cta}</section>`)
  }
  host.innerHTML = banners.join('')
  host.hidden = banners.length === 0
}

const faqItems = [
  ['Bagaimana cara kerja keamanan saldo (Escrow) di JokiHub?', 'Saat pemain memesan jasa joki atau Jasa Lain, saldo otomatis ditahan oleh sistem escrow JokiHub. Saldo baru diteruskan ke penyedia jasa setelah pesanan diselesaikan dan dikonfirmasi pemain. Jika terjadi kendala, Anda dapat mengajukan banding untuk ditinjau staf.'],
  ['Bagaimana proses deposit saldo melalui Merchant?', 'Buka menu Dompet → pilih merchant yang terdaftar (Anda bisa melihat saldo tersedia merchant dan kontak langsungnya) → isi nominal deposit. Rekening tujuan merchant, kontak yang bisa dihubungi, dan form Upload Bukti langsung tampil tanpa menunggu merchant klik konfirmasi terlebih dahulu. Setelah transfer dan unggah bukti, merchant memeriksa mutasi dan menekan Konfirmasi Selesai.'],
  ['Berapa batas pesanan aktif untuk Penjoki dan Pemain?', 'Untuk menjaga kualitas pengerjaan, setiap pemain dapat memiliki maksimal 3 pesanan aktif secara bersamaan, sedangkan penjoki/penyedia layanan dapat menangani maksimal 5 pesanan aktif secara bersamaan.'],
  ['Apa perbedaan Layanan Joki dan Jasa Lain?', 'Halaman Layanan Joki khusus untuk jasa push rank, duo queue, coaching, dan farming game dari Penjoki. Jasa Lain berada di halaman terpisah dan dapat diisi Penjoki tanpa KYC wajib atau Merchant yang sudah terverifikasi.'],
  ['Bagaimana cara menjadi Penjoki atau Merchant?', 'Daftar akun lalu buka Dashboard → Profil untuk melengkapi data diri, No. HP, WhatsApp (wajib), dan daftar rekening bank (maksimal 5 rekening). Penjoki dapat menawarkan layanan tanpa verifikasi identitas. Merchant wajib menyelesaikan verifikasi identitas sebelum menggunakan fitur merchant, dan semua akun wajib terverifikasi sebelum mengajukan penarikan saldo.'],
  ['Bagaimana cara kerja bonus pendaftaran dan program referral?', 'Bagikan tautan referral dari menu Referral untuk memperoleh komisi dari pesanan yang diselesaikan oleh teman undangan Anda. Jika promo sedang aktif, pengguna baru dapat menerima bonus member setelah melengkapi profil, dan bonus penjoki setelah memilih peran Penjoki. Verifikasi identitas tidak diperlukan untuk kedua bonus ini. Setiap bonus hanya dapat diterima satu kali per akun dan mengikuti periode serta batas penerima promo; bonus member dan penjoki dapat diterima bersamaan.']
]

function marketplaceGuideHtml() {
  return `<section class="marketplace-guide" aria-labelledby="marketplace-guide-title">
    <div class="guide-section"><h2 id="marketplace-guide-title">JokiHub Indonesia — Marketplace Joki Game dan Jasa Digital</h2><p>JokiHub membantu pemain menemukan layanan gaming dari Penjoki tanpa KYC wajib, serta jasa digital dari Penjoki atau Merchant. Jelajahi penawaran, baca detail layanan, lalu pilih penyedia yang sesuai dengan kebutuhan dan anggaranmu.</p></div>
    <div class="guide-section"><h3>Transaksi Layanan dengan Perlindungan Escrow</h3><p>Pembayaran pesanan ditahan dalam sistem escrow JokiHub selama layanan dikerjakan. Dana diteruskan kepada penyedia setelah pesanan diselesaikan dan dikonfirmasi sesuai alur yang berlaku. Jika ada kendala, gunakan fitur banding agar tim dapat meninjau pesanan. Periksa detail, durasi, dan kesepakatan layanan sebelum melakukan pemesanan.</p></div>
    <div class="guide-section"><h3>Pilihan Layanan Joki untuk Berbagai Game</h3><p>Temukan layanan <a href="/jasa-joki" data-link>joki game</a> seperti rank boost, duo queue, coaching, dan farming. Gunakan filter game untuk mempersempit pilihan, lalu tinjau harga, rating, serta ketersediaan slot sebelum memilih layanan.</p></div>
    <div class="guide-section"><h3>Jasa Kreatif dan Digital dari Penyedia</h3><p>Di <a href="/jasa-lain" data-link>halaman Jasa Lain</a>, kamu dapat menjelajahi lima kategori: Desain &amp; Editing, Jasa Digital, Top Up &amp; Item, Joki Tugas &amp; Konten, dan Lainnya. Penjoki dapat menawarkan jasa tanpa KYC wajib; Merchant harus terverifikasi.</p></div>
    <div class="guide-section"><h3>Mulai Menjelajahi JokiHub</h3><p>Buat akun untuk mengelola pesanan dan berkomunikasi melalui fitur yang tersedia. Penyedia layanan dapat melengkapi profil dan mengajukan verifikasi melalui dashboard. Baca <a href="/faq" data-link>FAQ</a>, <a href="/syarat-ketentuan" data-link>Syarat &amp; Ketentuan</a>, dan <a href="/kebijakan-privasi" data-link>Kebijakan Privasi</a> sebelum menggunakan platform.</p></div>
  </section>`
}

function homepageTestimonialsHtml() {
  return `<section class="homepage-testimonials" aria-labelledby="homepage-testimonials-title"><div class="testimonials-heading"><div><p class="eyebrow">CERITA PENGGUNA</p><h2 id="homepage-testimonials-title">Dipercaya pemain<span>.</span></h2><p>Pengalaman dari pengguna JokiHub yang sudah terverifikasi.</p></div><div id="testimonial-action"></div></div><div id="testimonial-grid" class="testimonial-grid" aria-live="polite"><div class="testimonial-loading">Memuat testimoni...</div></div><p id="testimonial-note" class="testimonial-note" role="status"></p></section>`
}

async function renderHomepageTestimonials() {
  const grid = document.querySelector('#testimonial-grid')
  const action = document.querySelector('#testimonial-action')
  const note = document.querySelector('#testimonial-note')
  if (!grid || !action || !note) return

  try {
    const result = await api('testimonials')
    grid.innerHTML = result.items.length
      ? result.items.map(item => `<article class="testimonial-card"><span class="testimonial-mark" aria-hidden="true">“</span><blockquote>${esc(item.body)}</blockquote><div class="testimonial-byline"><span class="testimonial-author">${esc(item.name)}</span><span class="testimonial-verified">${icon('shield')} Terverifikasi</span></div><time datetime="${esc(item.createdAt)}">${esc(date(item.createdAt))}</time></article>`).join('')
      : `<div class="testimonial-empty">Belum ada testimoni. Jadilah pengguna pertama yang berbagi pengalaman.</div>`
    action.innerHTML = result.canSubmit
      ? button('Tulis testimoni', 'write-testimonial', 'primary compact')
      : result.hasSubmitted
        ? '<span class="testimonial-submitted">Testimoni terkirim</span>'
        : !model.user
          ? button('Masuk untuk menulis', 'testimonial-login', 'secondary compact')
          : ''
    note.textContent = model.user && !result.canSubmit && !result.hasSubmitted
      ? 'Akun harus menyelesaikan verifikasi identitas sebelum dapat mengirim testimoni.'
      : ''
  } catch {
    grid.innerHTML = '<div class="testimonial-empty">Testimoni belum dapat dimuat. Silakan coba lagi nanti.</div>'
    action.innerHTML = ''
  }
}

function openTestimonialForm() {
  const element = modal('Bagikan pengalamanmu', `<form class="form" data-form="testimonial">${field('Testimoni', '<textarea name="body" rows="4" minlength="20" maxlength="800" placeholder="Ceritakan pengalamanmu menggunakan JokiHub..." required></textarea>', '20–800 karakter. Jangan sertakan kata sandi atau informasi pribadi.')}${submit('Kirim testimoni')}</form>`, 'PENGGUNA TERVERIFIKASI')
  bindForms(element, { testimonial: async data => {
    await api('testimonials', { body: data.body })
    element.close()
    await renderHomepageTestimonials()
    toast('Testimoni berhasil dikirim.')
  } })
}

function homepageCategoryTablesHtml() {
  const panel = (title, id, items, href, linkLabel) => `<section class="home-category-panel" aria-labelledby="${id}"><div class="home-category-panel-heading"><p class="eyebrow">KATEGORI LAYANAN</p><h2 id="${id}">${title}</h2></div><table class="home-category-table"><thead><tr><th scope="col">Kategori</th></tr></thead><tbody>${items.map(category => `<tr><td>${esc(category)}</td></tr>`).join('')}</tbody></table><a class="link-btn home-category-link" href="${href}" data-link>${linkLabel} ${icon('arrow-right')}</a></section>`

  return `<section class="home-category-directory" aria-label="Kategori layanan JokiHub">${panel('Layanan Joki', 'home-joki-categories-title', categories, '/jasa-joki', 'Jelajahi Layanan Joki')}${panel('Jasa Lain', 'home-other-categories-title', otherCategories, '/jasa-lain', 'Jelajahi Jasa Lain')}</section>`
}

function faqPageHtml() {
  document.title = 'FAQ — JokiHub'
  return `<div class="page-wrap legal-wrap faq-wrap"><article class="legal-page faq-page" aria-labelledby="faq-title"><a class="link-btn legal-back" href="/" data-link>← Kembali ke JokiHub</a><p class="legal-eyebrow">JOKIHUB · PUSAT BANTUAN</p><h1 id="faq-title">Pertanyaan Umum</h1><p class="legal-intro">Jawaban seputar pesanan, escrow, deposit, dan layanan di JokiHub.</p><div class="faq-list">${faqItems.map(([q, a], idx) => `<details class="faq-item" ${idx === 0 ? 'open' : ''}><summary><span>${esc(q)}</span>${icon('chevron-down')}</summary><p>${esc(a)}</p></details>`).join('')}</div><p class="legal-contact-note">Belum menemukan jawaban? Hubungi tim kami melalui kontak resmi di footer.</p></article></div>`
}

function pageFooter() {
  const contact = model.supportContact || {}
  const email = typeof contact.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email.trim()) ? contact.email.trim() : ''
  const phone = typeof contact.phone === 'string' ? contact.phone.replace(/[^\d+]/g, '') : ''
  let whatsapp = typeof contact.whatsapp === 'string' ? contact.whatsapp.replace(/\D/g, '') : ''
  if (whatsapp.startsWith('0')) whatsapp = `62${whatsapp.slice(1)}`
  const links = `<nav aria-label="Informasi JokiHub"><a href="/faq" data-link>FAQ</a><a href="/syarat-ketentuan" data-link>Syarat &amp; Ketentuan</a><a href="/kebijakan-privasi" data-link>Kebijakan Privasi</a><a href="/kebijakan-pengembalian" data-link>Pengembalian Dana</a></nav>`
  const contacts = `${email ? `<a href="mailto:${esc(email)}">${icon('mail')} ${esc(email)}</a>` : ''}${phone ? `<a href="tel:${esc(phone)}">${icon('phone')} ${esc(contact.phone)}</a>` : ''}${whatsapp ? `<a href="https://wa.me/${esc(whatsapp)}" target="_blank" rel="noopener noreferrer">${icon('message')} WhatsApp</a>` : ''}`
  const social = contact.social || {}
  const socialHosts = { Facebook: ['facebook.com'], YouTube: ['youtube.com', 'youtu.be'], X: ['x.com', 'twitter.com'], TikTok: ['tiktok.com'], Telegram: ['t.me', 'telegram.me'] }
  const socialLinks = Object.entries(socialHosts).map(([name, hosts]) => {
    const value = social[name.toLowerCase()]
    try {
      const url = new URL(value)
      if (url.protocol !== 'https:' || !hosts.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))) return ''
      return `<a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${name}</a>`
    } catch { return '' }
  }).join('')
  const socials = socialLinks ? `<nav class="footer-social" aria-label="Media sosial JokiHub">${socialLinks}</nav>` : ''
  return `<footer class="page-footer"><div class="footer-information"><div class="footer-brand"><strong>JOKIHUB<span>.</span></strong><small class="footer-copyright">© 2026 JokiHub. Hak cipta dilindungi.</small></div><div class="footer-links"><span>Marketplace joki &amp; jasa digital Indonesia</span>${links}</div></div><div class="footer-contacts"><div class="footer-contact">${contacts}</div>${socials}<button class="link-btn" data-action="support">Pusat Bantuan ${icon('arrow-up-right')}</button></div></footer>`
}

function renderSiteFooter(path) {
  const footer = document.querySelector('#site-footer')
  if (!footer) return
  footer.innerHTML = `<div class="page-wrap site-footer-wrap">${pageFooter()}</div>`
}

function browse() {
  document.title = 'JokiHub — Marketplace Joki Game'
  document.querySelector('#route-content').innerHTML = `<div class="page-wrap home-page">
    <section class="hero" aria-labelledby="hero-heading">${picture('arena', 1584, 'class="hero-art" fetchpriority="high"')}
      <div class="hero-grid"></div><div class="hero-copy"><span class="hero-kicker">MARKETPLACE GAMING INDONESIA <i></i> AMAN & TERPANTAU</span><h1 id="hero-heading">UBAH SKILL<br><em>JADI CUAN</em></h1><p>Temukan layanan penjoki tanpa syarat KYC, pilih target rank, lalu pantau progres pesananmu dalam satu tempat.</p><div class="hero-buttons">${button('Jelajahi Layanan', 'explore', 'primary', 'gamepad')}${button('Cara Kerja', 'how', 'glass', 'arrow-right')}</div></div>
      <div class="hero-coordinate"><i></i><span>JOKIHUB ARENA</span><b>01 / SEASON</b></div>
    </section>
    <div class="trust-strip"><div><span class="feature-icon">${icon('shield')}</span><span><strong>Perlindungan Escrow</strong><small>Saldo ditahan hingga order selesai</small></span></div><div><span class="feature-icon">${icon('swords')}</span><span><strong>Merchant Terverifikasi</strong><small>KYC wajib bagi merchant dan penarikan</small></span></div><div><span class="feature-icon">${icon('message')}</span><span><strong>Chat Langsung</strong><small>Koordinasi dalam satu dashboard</small></span></div></div>
    <div id="signup-bonus-banner" hidden></div>
    <section id="games" class="market-section"><div class="section-head"><div><h2>Game Populer<span>.</span></h2></div><button class="link-btn" data-action="game:all">Semua Game ${icon('arrow-right')}</button></div><div class="game-grid" id="game-grid">${games.map(gameCard).join('')}</div></section>
    <section id="market" class="market-section"><div class="section-head"><div><h2>Layanan Joki<span>.</span></h2><p id="results-note" aria-live="polite"></p></div><button class="link-btn" id="all-listings" data-action="all-listings" hidden>Lihat Semua ${icon('arrow-right')}</button></div><div class="filters"><div class="pills">${[['all','Semua Layanan'], ...categories.map(category => [category, category])].map(([value, label]) => `<button class="pill ${model.category === value ? 'active' : ''}" data-action="category:${value}" aria-pressed="${model.category === value}">${label}</button>`).join('')}</div><div class="filter-actions"><button type="button" class="pill slot-pill ${model.onlyAvailable ? 'active' : ''}" data-action="toggle-available" aria-pressed="${model.onlyAvailable}" title="Sembunyikan penjoki yang sudah menangani 5 pesanan aktif">${icon('users')} Slot Tersedia (&lt; 5)</button><label class="sort-control">${icon('filters')}<select id="sort" aria-label="Urutkan layanan"><option value="new">Terbaru</option><option value="low">Harga terendah</option><option value="high">Harga tertinggi</option><option value="rating">Rating</option></select></label></div></div><div class="service-grid" id="results"></div></section>
    <section id="jasa-lain-home" class="market-section jasa-lain-section"><div class="section-head"><div><h2>Jasa Lain<span>.</span></h2><p>Layanan non-rank seperti desain, editing, top up, bot Discord, dan jasa digital dari Penjoki maupun Merchant terverifikasi.</p></div><a href="/jasa-lain" data-link class="link-btn">Buka Halaman Jasa Lain ${icon('arrow-right')}</a></div><div class="service-grid" id="other-preview-results"></div></section>
    <section class="promo-banner"><div class="feature-icon">${icon('gift')}</div><div><h2>Main bareng, cuan bareng.</h2><p id="promo-copy">${esc(model.promo || 'Ajak teman, dapatkan komisi referral hingga 5%.')}</p></div>${button('Lihat Referral', 'referral', 'glass', 'arrow-up-right')}</section>
    ${marketplaceGuideHtml()}
    ${homepageTestimonialsHtml()}
    ${homepageCategoryTablesHtml()}
  </div>`
  document.querySelector('#sort').value = model.sort
  renderSignupBonusBanner()
  renderListings()
  renderOtherPreview()
  void renderHomepageTestimonials()
}

function jokiServicesPage() {
  model.category = 'all'
  document.title = 'Jasa Joki — JokiHub'
  document.querySelector('#route-content').innerHTML = `<div class="page-wrap other-page joki-page">
    <div class="profile-hero other-hero">
      <div class="big-avatar">${icon('swords')}</div>
      <div>
        <h1>Jasa Joki<span>.</span></h1>
        <p>Temukan Penjoki terverifikasi untuk push rank, coaching, duo queue, dan farming game dengan pembayaran escrow yang aman.</p>
        <div class="action-row" style="margin-top:10px">
          <a href="/" data-link class="btn secondary compact">${icon('chevron-left')} Beranda</a>
          ${model.user ? `<a href="/dashboard/layanan" data-link class="btn primary compact">${icon('plus')} Pasang Jasa Joki</a>` : button('Masuk untuk Pasang Jasa', 'login', 'primary compact', 'plus')}
        </div>
      </div>
    </div>
    <section class="market-section">
      <div class="section-head"><div><h2>Semua Penawaran<span>.</span></h2><p id="joki-results-note" aria-live="polite"></p></div><button class="link-btn" id="all-joki-listings" data-action="all-joki-listings" hidden>Lihat Semua ${icon('arrow-right')}</button></div>
      <div class="filters service-category-filters">
        <div class="category-filter-group"><span class="eyebrow">PILIH GAME</span><div class="pills joki-game-filters" aria-label="Filter game">${[['all', 'Semua Game'], ...games.map(game => [game.id, game.name])].map(([value, label]) => `<button class="pill ${model.game === value ? 'active' : ''}" data-action="joki-game:${value}" aria-pressed="${model.game === value}">${label}</button>`).join('')}</div></div>
        <div class="filter-actions"><button type="button" class="pill slot-pill ${model.onlyAvailable ? 'active' : ''}" data-action="toggle-available" aria-pressed="${model.onlyAvailable}">${icon('users')} Slot Tersedia (&lt; 5)</button><label class="sort-control">${icon('filters')}<select id="joki-sort" aria-label="Urutkan Jasa Joki"><option value="new">Terbaru</option><option value="low">Harga terendah</option><option value="high">Harga tertinggi</option><option value="rating">Rating</option></select></label></div>
      </div>
      <div class="service-grid" id="joki-page-results"></div>
    </section>
  </div>`
  document.querySelector('#joki-sort').value = model.sort
  renderJokiPageResults()
}

function otherServicesPage() {
  model.otherCategory = 'all'
  document.title = 'Jasa Lain — JokiHub'
  document.querySelector('#route-content').innerHTML = `<div class="page-wrap other-page">
    <div class="profile-hero other-hero">
      <div class="big-avatar">${icon('briefcase')}</div>
      <div>
        <h1>Jasa Lain<span>.</span></h1>
        <p>Beragam layanan kreatif &amp; digital yang dapat ditawarkan oleh <strong>Penjoki</strong> maupun <strong>Merchant</strong> terverifikasi dengan sistem pembayaran escrow yang aman.</p>
        <div class="action-row" style="margin-top:10px">
          <a href="/" data-link class="btn secondary compact">${icon('chevron-left')} Beranda</a>
          ${model.user ? `<a href="/dashboard/jasa-lain" data-link class="btn primary compact">${icon('plus')} Pasang Jasa Lain</a>` : button('Daftar / Pasang Jasa', 'join-other', 'primary compact', 'plus')}
        </div>
      </div>
    </div>
    <section class="market-section">
      <div class="section-head"><div><h2>Semua Penawaran<span>.</span></h2><p id="other-results-note" aria-live="polite"></p></div></div>
      <div class="filters service-category-filters">
        <div class="filter-actions"><button type="button" class="pill slot-pill ${model.onlyAvailable ? 'active' : ''}" data-action="toggle-available" aria-pressed="${model.onlyAvailable}">${icon('users')} Slot Tersedia (&lt; 5)</button><label class="sort-control">${icon('filters')}<select id="other-sort" aria-label="Urutkan Jasa Lain"><option value="new">Terbaru</option><option value="low">Harga terendah</option><option value="high">Harga tertinggi</option><option value="rating">Rating</option></select></label></div>
      </div>
      <div class="service-grid" id="other-page-results"></div>
    </section>
  </div>`
  document.querySelector('#other-sort').value = model.sort
  renderOtherPageResults()
}

function contactLinks(profile) {
  const items = []
  if (profile.phone) {
    const clean = profile.phone.replace(/[^\d+]/g, '')
    items.push(`<a class="contact-chip" href="tel:${esc(clean)}">${icon('message')} No. HP: ${esc(profile.phone)}</a>`)
  }
  if (profile.whatsapp) {
    let digits = profile.whatsapp.replace(/\D/g, '')
    if (digits.startsWith('0')) digits = `62${digits.slice(1)}`
    items.push(`<a class="contact-chip wa" href="https://wa.me/${esc(digits)}" target="_blank" rel="noopener noreferrer">${icon('external')} WhatsApp: ${esc(profile.whatsapp)}</a>`)
  }
  if (profile.telegram) {
    const handle = profile.telegram.replace(/^@/, '')
    items.push(`<a class="contact-chip tg" href="https://t.me/${esc(handle)}" target="_blank" rel="noopener noreferrer">${icon('external')} Telegram: @${esc(handle)}</a>`)
  }
  return items.length ? `<div class="contact-chips">${items.join('')}</div>` : ''
}

async function publicProfile(path, sequence) {
  document.querySelector('#route-content').innerHTML = '<div class="page-wrap"><div class="skeleton"></div></div>'
  try {
    const profile = await api(`joki/${encodeURIComponent(path.split('/')[2] || '')}`)
    if (sequence !== collection) return
    document.title = `${profile.name} — JokiHub`
    model.listings = [...model.listings.filter(item => !profile.listings.some(service => service.id === item.id)), ...profile.listings]
    const profileStats = `<div class="profile-stats"><span>${icon('check')} <strong>${esc(profile.completedOrders ?? 0)}</strong> pesanan selesai</span><span>${icon('trophy')} Win Rate <strong>${profile.winRate != null ? `${esc(profile.winRate)}%` : 'Baru'}</strong></span><span class="${profile.slotFull ? 'slot-stat-full' : ''}">${icon('users')} <strong>${esc(profile.activeOrders ?? 0)}/${esc(profile.maxActiveOrders ?? 5)}</strong> pesanan aktif</span></div>`
    document.querySelector('#route-content').innerHTML = `<div class="page-wrap"><button class="link-btn" data-action="home">${icon('chevron-left')} Kembali ke marketplace</button><div class="profile-hero"><div class="big-avatar">${icon('swords')}</div><div><div class="eyebrow profile-eyebrow">PENJOKI TERVERIFIKASI ${presenceBadge(!!profile.online)}</div><h1>${esc(profile.name)}</h1><p>${esc(profile.bio || 'Profil penjoki JokiHub.')}</p>${profileStats}${contactLinks(profile)}</div></div><div class="section-head"><h2>Layanan<span>.</span></h2></div><div class="service-grid">${profile.listings.map(serviceCard).join('') || boxEmpty('Belum ada layanan', 'Penjoki ini belum memublikasikan jasa.')}</div><div class="section-head market-section"><h2>Ulasan<span>.</span></h2></div><div class="dash-stack">${profile.reviews.map(review => `<article class="dash-panel"><b class="rating">${icon('star')} ${esc(review.rating)} / 5</b><p>${esc(review.body)}</p></article>`).join('') || boxEmpty('Belum ada ulasan', 'Ulasan dibuat setelah pesanan selesai.', 'star')}</div></div>`
  } catch (error) {
    if (sequence === collection) document.querySelector('#route-content').innerHTML = `<div class="page-wrap">${boxEmpty('Profil belum tersedia', error.message, 'user')}${button('Ke Marketplace', 'home', 'primary')}</div>`
  }
}

async function drawRoute() {
  const sequence = ++collection
  dashboardModule?.pause()
  stopGlobalStream()
  shell()
  const path = location.pathname
  if (path.startsWith('/dashboard')) {
    document.title = 'Dashboard — JokiHub'
    if (!model.ready) { document.querySelector('#route-content').innerHTML = '<div class="page-wrap"><div class="skeleton"></div></div>'; return }
    if (!model.user) {
      document.querySelector('#route-content').innerHTML = `<div class="page-wrap">${boxEmpty('Masuk ke dashboard', 'Kelola layanan, pesanan, saldo, dan pesan di akun JokiHub.', 'user')}${button('Masuk', 'login', 'primary')}</div>`
      return
    }
    document.querySelector('#route-content').innerHTML = '<div class="page-wrap"><div class="skeleton"></div></div>'
    dashboardModule ||= await import('./dashboard')
    if (sequence === collection) await dashboardModule.start(path, {
      model, navigate, navRole,
      onAccount: actor => { model.actor = actor },
      onAlerts: (alerts, unreadAlerts) => { model.alerts = alerts; model.unreadAlerts = unreadAlerts; updateBell() },
      onPush: pushNotifications,
    })
  } else {
    if (path.startsWith('/joki/')) void publicProfile(path, sequence)
    else if (path === '/jasa-joki') jokiServicesPage()
    else if (path === '/jasa-lain') otherServicesPage()
    else if (path === '/faq') document.querySelector('#route-content').innerHTML = faqPageHtml()
    else if (['/syarat-ketentuan', '/kebijakan-privasi', '/kebijakan-pengembalian'].includes(path)) {
      document.querySelector('#route-content').innerHTML = `<div class="page-wrap legal-wrap">${legalPage(path)}</div>`
    } else browse()
    if (model.ready && model.user) startGlobalStream()
  }
}

function how() {
  modal('Cara Kerja', `<div class="steps"><div><span>01</span><div><h3>Pilih game dan layanan</h3><p>Cari penjoki, baca profil dan ulasan, lalu pilih layanan yang sesuai. Utamakan duo atau coaching jika aturan game melarang berbagi akun.</p></div></div><div><span>02</span><div><h3>Saldo ditahan saat membuat pesanan</h3><p>Isi saldo lewat merchant. Penjoki perlu menerima pesanan dalam 15 menit sebelum batal otomatis, dan kamu bisa memantau progres melalui chat.</p></div></div><div><span>03</span><div><h3>Konfirmasi hasil</h3><p>Setelah penjoki menandai selesai, periksa hasilnya. Konfirmasi melepaskan saldo ke penjoki. Jika bermasalah, ajukan banding.</p></div></div></div>`)
}

function openNotifications() {
  if (!model.user) { intendedRoute = '/dashboard/aktivitas'; openAuth('login'); return }
  const browserPerm = typeof Notification !== 'undefined' ? Notification.permission : 'denied'
  const items = model.alerts.slice(0, 20)
  const list = items.length ? `<div class="notif-list">${items.map(item => {
    const dest = item.transactionId ? `/dashboard/${item.label.toLowerCase().includes('deposit') || item.label.toLowerCase().includes('penarikan') ? 'dompet' : 'pesanan'}/${esc(item.transactionId)}` : '/dashboard/aktivitas'
    const unread = model.actor && item.id > (model.actor.lastAlertId || 0)
    return `<a href="${dest}" data-link class="notif-item ${unread ? 'unread' : ''}"><span class="feature-icon">${icon(item.kind === 'message' ? 'message' : 'bell')}</span><div><strong>${esc(item.label)}</strong><small>${date(item.created)}</small></div></a>`
  }).join('')}</div>` : boxEmpty('Belum ada notifikasi', 'Pemberitahuan pesanan, pesan, dan saldo muncul di sini.', 'bell')
  const controls = `<div class="action-row">${model.unreadAlerts > 0 ? button('Tandai Semua Dibaca', 'mark-read', 'secondary', 'check') : ''}${browserPerm === 'default' ? button('Aktifkan Notifikasi Browser', 'enable-notif', 'secondary', 'bell') : ''}<a href="/dashboard/aktivitas" data-link class="btn primary">Semua Aktivitas ${icon('arrow-right')}</a></div>`
  modal('Notifikasi', `${list}${controls}`, 'PUSAT NOTIFIKASI')
}

function showService(serviceId) {
  const service = model.listings.find(item => item.id === serviceId) || model.otherListings.find(item => item.id === serviceId)
  if (!service) return
  const isOther = service.listingType === 'other'
  const game = games.find(item => item.id === service.game) || { id: 'other', name: service.sellerRole === 'merchant' ? 'Merchant Resmi' : 'Penjoki', image: 'game-3' }
  const completed = Number(service.completedOrders || 0)
  const wrText = service.winRate != null ? `${esc(service.winRate)}%` : 'Baru'
  const activeCount = Number(service.activeOrders || 0)
  const maxActive = Number(service.maxActiveOrders || 5)
  const full = !!service.slotFull || activeCount >= maxActive
  const buyerActiveCount = Number(model.actor?.activeBuyerOrders || 0)
  const sellerContactHtml = !service.sample ? contactLinks(service) : ''
  const contactBox = sellerContactHtml
    ? `<div class="service-contact-box"><strong>${icon('message')} Kontak ${isOther && service.sellerRole === 'merchant' ? 'Merchant' : 'Penjoki'} yang Bisa Dihubungi</strong>${sellerContactHtml}</div>`
    : ''
  const artHtml = isOther
    ? (service.bannerUrl
      ? `<div class="dialog-art"><img src="${esc(service.bannerUrl)}" alt=""></div>`
      : `<div class="dialog-art other-dialog-art">${icon('briefcase')}<span>${esc(service.category)}</span></div>`)
    : `<div class="dialog-art">${picture(game.image, 760)}</div>`
  const sellerLink = (!isOther && service.slug)
    ? `<a href="/joki/${esc(service.slug)}" data-link>${esc(service.seller)} ${icon('external')}</a>`
    : `${esc(service.seller)}${isOther ? ` (${service.sellerRole === 'merchant' ? 'Merchant' : 'Penjoki'})` : ''}`
  const details = `${artHtml}<div class="eyebrow">${esc(isOther ? 'JASA LAIN' : game.name)} / ${esc(service.category)}</div><p>${esc(service.description)}</p><div class="service-duration-line">${icon('clock')} Estimasi pengerjaan: <strong>${esc(formatDuration(service.durationHours || 24))}</strong></div><div class="service-stats modal-stats"><span>${icon('check')} <strong>${esc(completed)}</strong> pesanan selesai</span><span>${icon('trophy')} Win Rate <strong>${wrText}</strong></span><span class="${full ? 'slot-stat-full' : ''}">${icon('users')} <strong>${esc(activeCount)}/${esc(maxActive)}</strong> pesanan aktif</span></div><div class="price-line"><span class="seller-status-inline">${sellerLink} ${!service.sample ? presenceBadge(!!service.online) : ''}</span><strong>${rupiah(service.price)}</strong></div>${contactBox}`
  if (service.sample) {
    modal(service.title, `${details}<div class="callout">${icon('alert')} Ini contoh katalog, bukan penawaran yang dapat dipesan.</div>${button('Jelajahi Layanan', 'close', 'primary')}`, 'DETAIL LAYANAN')
    return
  }
  if (full) {
    modal(service.title, `${details}<div class="callout">${icon('alert')} Penyedia layanan ini sedang menangani maksimal ${maxActive} pesanan aktif. Silakan pilih penyedia lain yang masih memiliki slot kosong.</div>${button('Pilih Penyedia Lain', 'close', 'primary')}`, 'DETAIL LAYANAN')
    return
  }
  if (!model.user) {
    modal(service.title, `${details}${button('Masuk untuk Memesan', `order-login:${service.id}`, 'primary')}`, 'DETAIL LAYANAN')
    return
  }
  if (buyerActiveCount >= 3) {
    modal(service.title, `${details}<div class="callout">${icon('alert')} Anda sudah memiliki ${buyerActiveCount} pesanan aktif. Pemain hanya dapat melakukan maksimal 3 pesanan aktif dalam satu waktu.</div><a href="/dashboard/pesanan" data-link class="btn primary">Lihat Pesanan Aktif ${icon('arrow-right')}</a>`, 'DETAIL LAYANAN')
    return
  }
  const key = crypto.randomUUID()
  const element = modal(service.title, `${details}<form class="form" data-form="order">${field('Detail kebutuhan dan jadwal', textarea('detail', '', isOther ? 'Jelaskan detail pesanan jasa dan kontak/waktu yang diinginkan.' : 'Contoh: dari Epic I ke Mythic, tersedia malam hari.', false), 'Jangan masukkan kata sandi atau kode OTP. Penyedia jasa harus mengonfirmasi dalam 15 menit.')}${submit('Pesan & Tahan Saldo')}</form>`, 'DETAIL LAYANAN')
  bindForms(element, { order: async data => {
    const result = await api('transactions', { ...data, key, kind: 'order', listingId: service.id })
    if (model.actor) model.actor.activeBuyerOrders = (model.actor.activeBuyerOrders || 0) + 1
    dialog.close()
    toast('Pesanan dibuat dan saldo ditahan.')
    navigate(`/dashboard/pesanan/${result.id}`)
  } })
}

function openAuth(mode, inviteToken) {
  const modes = { login: ['Masuk ke Arena', 'Masuk'], signup: ['Buat Akun', 'Daftar'], forgot: ['Reset Kata Sandi', 'Kirim Tautan Reset'], reset: ['Buat Kata Sandi Baru', 'Simpan Kata Sandi'], invite: ['Terima Undangan', 'Aktifkan Akun'] }
  const [title, label] = modes[mode]
  const hasEmail = ['login', 'signup', 'forgot'].includes(mode)
  const storedCode = mode === 'signup' ? getStoredReferral() : ''
  const referralField = mode === 'signup'
    ? `${field('Kode referral (opsional)', input('referral', { value: storedCode, length: 120, required: false, placeholder: 'Kosongkan jika tanpa referral' }), '<div class="referral-lookup" id="referral-lookup" aria-live="polite"></div>')}`
    : ''
  const copy = mode === 'forgot'
    ? 'Masukkan email akunmu untuk meminta tautan pemulihan (maksimal 3 kali per hari). Jika akun berasal dari sistem lama, gunakan Daftar dengan email yang sama untuk menyambungkan data dan membuat kata sandi baru.'
    : mode === 'reset'
      ? 'Buat kata sandi baru untuk melanjutkan ke akun JokiHub.'
      : ''
  const verificationLink = '<button type="button" class="link-btn" data-action="resend-verification">Belum menerima email verifikasi? Kirim ulang</button>'
  const links = mode === 'login'
    ? `<div class="auth-links"><button type="button" class="link-btn" data-action="forgot">Lupa kata sandi?</button><button type="button" class="link-btn" data-action="signup">Buat akun baru</button>${verificationLink}</div>`
    : mode === 'signup'
      ? `<div class="auth-links"><button type="button" class="link-btn" data-action="login">Sudah punya akun? Masuk</button>${verificationLink}</div>`
      : mode === 'forgot'
        ? '<div class="auth-links"><button class="link-btn" data-action="login">Kembali ke masuk</button></div>'
        : ''
  const googleButton = ['login', 'signup'].includes(mode) && isGoogleLoginEnabled()
    ? '<button type="button" class="btn secondary" data-action="google-login" style="width:100%;justify-content:center"><span aria-hidden="true">G</span> Lanjutkan dengan Google</button>'
    : ''
  const element = modal(title, `${copy ? `<p>${copy}</p>` : ''}
  <form class="form" data-form="auth">${mode === 'signup' ? field('Nama panggilan', input('name', { length: 65, placeholder: 'Nama di JokiHub', extra: 'autocomplete="nickname"' })) : ''}${hasEmail ? field('Email', input('email', { type: 'email', placeholder: 'nama@email.com', extra: 'autocomplete="email"' })) : ''}${mode !== 'forgot' ? field('Kata sandi', input('password', { type: 'password', placeholder: 'Minimal 8 karakter', extra: `minlength="8" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}"` })) : ''}${referralField}${submit(label)}</form>${googleButton}${links}`, 'AKUN JOKIHUB')
  if (mode === 'signup') {
    const refInput = element.querySelector('input[name="referral"]')
    const refLookupBox = element.querySelector('#referral-lookup')
    let lookupTimer = null
    let lookupSeq = 0
    const refreshLookup = rawVal => {
      clearTimeout(lookupTimer)
      const trimmed = String(rawVal || '').trim()
      if (!trimmed) {
        setStoredReferral('')
        if (refLookupBox) refLookupBox.innerHTML = ''
        return
      }
      const code = extractReferralCode(trimmed)
      if (!code) {
        if (refLookupBox) refLookupBox.innerHTML = '<span class="referral-lookup-miss">Masukkan 10 karakter kode referral atau tempel tautan undangan.</span>'
        return
      }
      setStoredReferral(code)
      const seq = ++lookupSeq
      if (refLookupBox) refLookupBox.innerHTML = '<span class="referral-lookup-miss">Memeriksa referral...</span>'
      lookupTimer = setTimeout(() => {
        void api(`referral/lookup?code=${encodeURIComponent(code)}`).then(res => {
          if (seq !== lookupSeq || !refLookupBox) return
          if (res.valid && res.name) {
            refLookupBox.innerHTML = `<span class="referral-name-badge">Diundang oleh: <strong>${esc(res.name)}</strong></span>`
          } else {
            refLookupBox.innerHTML = '<span class="referral-lookup-miss">Kode referral tidak ditemukan.</span>'
          }
        }).catch(() => {
          if (seq === lookupSeq && refLookupBox) refLookupBox.innerHTML = ''
        })
      }, 220)
    }
    if (refInput) {
      refInput.addEventListener('input', () => refreshLookup(refInput.value))
      if (storedCode) refreshLookup(storedCode)
    }
  }
  bindForms(element, { auth: async data => {
    if (mode === 'signup') setStoredReferral(data.referral)
    if (mode === 'login') model.user = await emailLogin(data.email, data.password)
    else if (mode === 'signup') {
      await emailSignup(data.email, data.password, data.name)
      toast('Pendaftaran berhasil. Periksa kotak masuk dan folder spam. Jika email belum tiba, gunakan opsi kirim ulang di bawah.'); return
    } else if (mode === 'forgot') {
      await resetPassword(data.email)
      element.close(); toast('Jika email terdaftar, tautan pemulihan akan dikirim.'); return
    } else if (mode === 'reset') {
      await completePasswordReset(data.password)
      element.close(); history.replaceState({}, '', location.pathname); toast('Kata sandi berhasil diatur ulang. Silakan masuk.'); openAuth('login'); return
    }
    await afterLogin()
  } })
}

async function afterLogin() {
  if (!model.user) return
  const key = getStoredReferral()
  if (key) {
    try { await api('dashboard', { referral: key }); setStoredReferral('') } catch {}
  }
  dialog.close()
  const storedRoute = sessionStorage.getItem('rankforge-route')
  sessionStorage.removeItem('rankforge-route')
  const route = intendedRoute || (storedRoute?.startsWith('/dashboard/') ? storedRoute : '/dashboard/beranda')
  const service = selectedOrder
  selectedOrder = null
  intendedRoute = null
  if (service) { shell(); browse(); showService(service); void syncAlerts() }
  else {
    startHeartbeat(!!key)
    navigate(route)
  }
}

function dashboardAt(tab) {
  const path = `/dashboard/${tab}`
  if (model.user) navigate(path)
  else { intendedRoute = path; openAuth('login') }
}

document.addEventListener('error', event => {
  if (event.target instanceof HTMLImageElement && event.target.dataset.fallback) {
    event.target.src = event.target.dataset.fallback
    delete event.target.dataset.fallback
  }
}, true)

document.addEventListener('click', event => {
  const link = event.target.closest('a[data-link]')
  if (link && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
    event.preventDefault(); dialog.close(); navigate(link.getAttribute('href')); return
  }
  const target = event.target.closest('[data-action]')
  if (!target) return
  const [action, item] = target.dataset.action.split(':')
  if (action === 'home') navigate('/')
  else if (action === 'joki-page') navigate('/jasa-joki')
  else if (action === 'other-page') navigate('/jasa-lain')
  else if (action === 'toggle-theme') {
    model.theme = applyTheme(model.theme === 'light' ? 'dark' : 'light')
    const isLight = model.theme === 'light'
    const topBtn = document.querySelector('.theme-toggle')
    if (topBtn) {
      topBtn.innerHTML = icon(isLight ? 'moon' : 'sun')
      topBtn.setAttribute('aria-label', isLight ? 'Ganti ke tema gelap' : 'Ganti ke tema terang')
      topBtn.setAttribute('title', isLight ? 'Tema Gelap' : 'Tema Terang')
    }
    const sideBtn = document.querySelector('.sidebar [data-action="toggle-theme"]')
    if (sideBtn) {
      sideBtn.innerHTML = `${icon(isLight ? 'moon' : 'sun')}<span>${isLight ? 'Tema Gelap' : 'Tema Terang'}</span>`
    }
    toast(isLight ? 'Tema terang diaktifkan.' : 'Tema gelap diaktifkan.')
  }
  else if (action === 'mobile') { model.mobile = !model.mobile; document.querySelector('.sidebar')?.classList.toggle('sidebar-open', model.mobile) }
  else if (action === 'explore') document.querySelector('#market')?.scrollIntoView({ behavior: 'smooth' })
  else if (action === 'write-testimonial') openTestimonialForm()
  else if (action === 'testimonial-login') openAuth('login')
  else if (action === 'all-listings') { model.showAll = true; target.textContent = 'Semua Layanan'; renderListings() }
  else if (action === 'all-joki-listings') { model.showAll = true; renderJokiPageResults() }
  else if (action === 'joki-game') {
    model.game = item
    model.showAll = false
    document.querySelectorAll('.joki-game-filters .pill').forEach(pill => {
      const active = pill.dataset.action === `joki-game:${item}`
      pill.classList.toggle('active', active)
      pill.setAttribute('aria-pressed', String(active))
    })
    renderJokiPageResults()
  } else if (action === 'game') {
    model.game = model.game === item ? 'all' : item; model.showAll = false
    document.querySelector('#game-grid').innerHTML = games.map(gameCard).join(''); renderListings()
    document.querySelector(item === 'all' ? '#games' : '#market')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  } else if (action === 'category') {
    model.category = item; model.showAll = false
    for (const pill of document.querySelectorAll('.pills .pill')) { pill.classList.toggle('active', pill === target); pill.setAttribute('aria-pressed', String(pill === target)) }
    renderListings()
  } else if (action === 'toggle-available') {
    model.onlyAvailable = !model.onlyAvailable; model.showAll = false; model.otherShowAll = false
    target.classList.toggle('active', model.onlyAvailable)
    target.setAttribute('aria-pressed', String(model.onlyAvailable))
    renderListings()
    renderOtherPageResults()
    renderJokiPageResults()
  } else if (action === 'service') showService(item)
  else if (action === 'order-login') { selectedOrder = item; openAuth('login') }
  else if (action === 'google-login') {
    target.disabled = true
    void googleLogin().catch(error => toast(error.message || 'Masuk dengan Google belum dapat diproses.')).finally(() => { target.disabled = false })
  }
  else if (action === 'resend-verification') {
    const emailInput = dialog.querySelector('input[name="email"]')
    if (!emailInput?.checkValidity()) { emailInput?.reportValidity(); return }
    target.disabled = true
    void resendVerification(emailInput.value.trim())
      .then(() => toast('Jika akun belum terverifikasi, tautan akan dikirim. Periksa kotak masuk dan folder spam.'))
      .catch(error => toast(error.message || 'Email verifikasi belum dapat dikirim. Coba lagi nanti.'))
      .finally(() => { target.disabled = false })
  }
  else if (['login', 'signup', 'forgot'].includes(action)) openAuth(action)
  else if (action === 'logout') { stopHeartbeat(); void api('presence', { status: 'logout' }).catch(() => {}).finally(() => firebaseLogout().catch(() => {})).finally(() => { model.user = null; model.actor = null; model.actorId = null; model.alerts = []; model.unreadAlerts = 0; stopGlobalStream(); dashboardModule?.pause(true); navigate('/') }) }
  else if (action === 'install-app') void promptInstallApp()
  else if (action === 'how') how()
  else if (action === 'notifications') openNotifications()
  else if (action === 'mark-read') {
    void api('notifications/read', { lastAlertId: model.alerts[0]?.id || 0 }).then(() => {
      if (model.actor) model.actor.lastAlertId = model.alerts[0]?.id || 0
      model.unreadAlerts = 0
      updateBell()
      dialog.close()
      toast('Semua notifikasi ditandai terbaca.')
    }).catch(error => toast(error.message))
  }
  else if (action === 'enable-notif') {
    if (typeof Notification !== 'undefined') {
      void Notification.requestPermission().then(perm => {
        toast(perm === 'granted' ? 'Notifikasi browser diaktifkan.' : 'Izin notifikasi browser tidak diberikan.')
        if (dialog.open) openNotifications()
      })
    }
  }
  else if (action === 'close') dialog.close()
  else if (action === 'join') {
    if (model.user) dashboardAt('profil')
    else { intendedRoute = '/dashboard/profil'; openAuth('signup') }
  } else if (action === 'join-other') {
    if (model.user) dashboardAt('jasa-lain')
    else { intendedRoute = '/dashboard/jasa-lain'; openAuth('signup') }
  } else {
    const tabs = { dashboard: 'beranda', orders: 'pesanan', wallet: 'dompet', referral: 'referral', support: 'bantuan' }
    if (tabs[action]) dashboardAt(tabs[action])
  }
})

document.addEventListener('input', event => {
  if (event.target.id !== 'global-search') return
  model.search = event.target.value
  model.showAll = false
  model.otherShowAll = false
  renderListings()
  renderOtherPreview()
  renderOtherPageResults()
  renderJokiPageResults()
})
document.addEventListener('change', event => {
  if (event.target.id === 'sort') { model.sort = event.target.value; renderListings() }
  if (event.target.id === 'other-sort') { model.sort = event.target.value; renderOtherPageResults() }
  if (event.target.id === 'joki-sort') { model.sort = event.target.value; renderJokiPageResults() }
})
document.addEventListener('keydown', event => {
  if (event.key === '/' && !event.target.matches('input, textarea, select, [contenteditable]') && !dialog.open) {
    event.preventDefault(); document.querySelector('#global-search')?.focus()
  }
  if (event.key === 'Enter' && event.target.id === 'global-search') {
    const currentPath = location.pathname
    if (!['/', '/jasa-lain', '/jasa-joki'].includes(currentPath)) navigate('/')
    requestAnimationFrame(() => {
      const target = currentPath === '/jasa-lain' ? '#other-page-results' : currentPath === '/jasa-joki' ? '#joki-page-results' : '#market'
      document.querySelector(target)?.scrollIntoView({ behavior: 'smooth' })
    })
  }
})
window.addEventListener('popstate', () => { dialog.close(); void drawRoute() })

initPWA()
subscribePWA(state => {
  for (const btn of document.querySelectorAll('.install-top-btn, .install-nav-btn')) {
    btn.hidden = state.installed
    btn.classList.toggle('ready', state.installable)
  }
})
void drawRoute()
void api('catalog').then(result => {
  if (result.listings?.length) model.listings = result.listings
  if (result.otherListings?.length) model.otherListings = result.otherListings
  model.promo = result.promo
  model.supportContact = result.supportContact || null
  const footer = document.querySelector('.page-footer')
  if (footer) footer.outerHTML = pageFooter()
  model.signupBonus = result.signupBonus || null
  model.boosterSignupBonus = result.boosterSignupBonus || null
  const label = document.querySelector('#promo-copy')
  if (label) label.textContent = model.promo
  renderSignupBonusBanner()
  renderListings()
  renderOtherPreview()
  renderOtherPageResults()
}).catch(() => {})
const SPLASH_MIN_MS = 1100
const splashShownAt = performance.now()
function hideSplash() {
  const splash = document.querySelector('#splash')
  if (!splash) return
  const remaining = Math.max(0, SPLASH_MIN_MS - (performance.now() - splashShownAt))
  setTimeout(() => {
    splash.classList.add('is-hidden')
    setTimeout(() => splash.remove(), 600)
  }, remaining)
}
void (async () => {
  const params = new URLSearchParams(location.search)
  const resetRequested = params.get('reset') === '1' || !!params.get('token')
  try {
    await initAuth(user => { model.user = user })
  } catch (error) {
    toast(error.message || 'Gagal memproses sesi masuk.')
  }
  model.ready = true
  hideSplash()
  if (resetRequested) {
    if (params.get('token')) openAuth('reset')
    else { history.replaceState({}, '', location.pathname); openAuth('forgot') }
  } else if (model.user && getStoredReferral()) await afterLogin()
  else {
    await drawRoute()
    if (model.user) {
      if (!location.pathname.startsWith('/dashboard')) void syncAlerts()
      else startHeartbeat(true)
    }
  }
})()
