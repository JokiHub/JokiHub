import { emailLogin, emailSignup, firebaseLogout, getCachedToken, googleLogin, initAuth, isTikTokEnabled, resetPassword, tiktokLogin } from './firebase'
import { categories, games, otherCategories, otherSamples, samples } from './games'
import { initPWA, installNavButton, promptInstallApp, subscribePWA } from './pwa'
import { api, bindForms, boxEmpty, button, date, esc, field, formatDuration, googleSvg, icon, input, modal, picture, presenceBadge, rupiah, submit, textarea, tiktokSvg, toast } from './ui'
import './styles.css'

const root = document.querySelector('#app')
const dialog = document.querySelector('#modal')
const navRole = { admin: 'Admin', assistant: 'Asisten', merchant: 'Merchant', booster: 'Penjoki', user: 'Pemain' }
function getSavedTheme() {
  try { return localStorage.getItem('jokihub-theme') === 'light' ? 'light' : 'dark' } catch { return 'dark' }
}
function applyTheme(theme) {
  const next = theme === 'light' ? 'light' : 'dark'
  document.documentElement.dataset.theme = next
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', next === 'light' ? '#f4f7f9' : '#0a0e14')
  try { localStorage.setItem('jokihub-theme', next) } catch {}
  return next
}
const model = { listings: samples, otherListings: otherSamples, game: 'all', category: 'all', otherCategory: 'all', onlyAvailable: true, search: '', sort: 'new', theme: applyTheme(getSavedTheme()), user: null, actor: null, actorId: null, promo: '', signupBonus: null, showAll: false, otherShowAll: false, mobile: false, ready: false, alerts: [], unreadAlerts: 0 }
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
  const isOtherPage = path === '/jasa-lain'
  const isOrders = path.includes('/pesanan')
  const isWallet = path.includes('/dompet')
  const isRef = path.includes('/referral')
  const isAccount = path.startsWith('/dashboard') && !isOrders && !isWallet && !isRef
  const isLight = model.theme === 'light'
  const themeBtn = `<button class="icon-btn theme-toggle" data-action="toggle-theme" aria-label="${isLight ? 'Ganti ke tema gelap' : 'Ganti ke tema terang'}" title="${isLight ? 'Tema Gelap' : 'Tema Terang'}">${icon(isLight ? 'moon' : 'sun')}</button>`
  root.innerHTML = `<header class="topbar"><div class="brand-wrap"><button class="icon-btn mobile-toggle" data-action="mobile" aria-label="Buka menu">${icon('menu')}</button><a class="brand" href="/" data-link><img src="/forge.svg" alt="" width="36" height="36"><span>JOKI<span>HUB</span><i>.</i></span></a></div>
    <div class="top-content"><label class="global-search">${icon('search')}<input id="global-search" value="${esc(model.search)}" placeholder="Cari game, joki, atau jasa lain..." aria-label="Cari game atau jasa"><kbd>/</kbd></label>
    <div class="top-actions"><span class="region"><span></span> ID</span>${themeBtn}${installNavButton('topbar')}<button class="icon-btn bell ${model.unreadAlerts > 0 ? 'unread' : ''}" data-action="notifications" aria-label="Notifikasi">${icon('bell')}${count}</button><span class="top-divider"></span>${model.user ? `<button class="btn secondary account-btn" data-action="dashboard">${icon('user')} ${esc(model.actor?.name || model.user.name || 'Akun Saya')}</button>` : `${button('Masuk', 'login', 'text-btn')}${button('Daftar', 'signup', 'primary compact', 'arrow-up-right')}`}</div></div></header>
    <aside class="sidebar ${model.mobile ? 'sidebar-open' : ''}"><div class="nav-groups"><div class="nav-group"><div class="nav-caption">MARKETPLACE</div>${sidebarLink('Jelajahi', 'grid', 'home', path === '/')}${sidebarLink('Jasa Lain', 'briefcase', 'other-page', isOtherPage)}${sidebarLink('Pesanan Saya', 'package', 'orders', isOrders)}${sidebarLink('Dompet', 'wallet', 'wallet', isWallet)}${sidebarLink('Referral', 'gift', 'referral', isRef)}</div>
    <div class="nav-group"><div class="nav-caption">DUKUNGAN</div>${sidebarLink('Pusat Bantuan', 'circle-help', 'support', path.includes('/bantuan'))}${sidebarLink('Cara Kerja', 'message', 'how')}${sidebarLink(isLight ? 'Tema Gelap' : 'Tema Terang', isLight ? 'moon' : 'sun', 'toggle-theme')}${installNavButton('sidebar')}${model.user ? sidebarLink('Keluar', 'logout', 'logout') : ''}</div></div>
    <div class="sidebar-lower"><div class="join-card"><div class="join-icon">${icon('zap')}</div><strong>Skill jadi cuan.</strong><p>Ubah kemampuan gaming kamu jadi penghasilan.</p><button data-action="join">Jadi Penjoki ${icon('arrow-up-right')}</button></div><div class="sidebar-foot"><i></i> JOKIHUB NETWORK <span>v.01</span></div></div></aside><main id="content" tabindex="-1"></main>
    <nav class="mobile-bottom-nav" aria-label="Navigasi Mobile">${bottomTab('Jelajahi', 'grid', 'home', isHome)}${bottomTab('Jasa Lain', 'briefcase', 'other-page', isOtherPage)}${bottomTab('Pesanan', 'package', 'orders', isOrders)}${bottomTab('Dompet', 'wallet', 'wallet', isWallet)}${bottomTab('Akun', 'user', 'dashboard', isAccount)}</nav>`
}

const isServicePromoted = service => !!service?.promoted && (!service.promotedUntil || new Date(service.promotedUntil).getTime() > Date.now())

function serviceCard(service) {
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
  return `<article class="service-card ${promoted ? 'service-promoted' : ''} ${full ? 'service-full' : ''}" style="--game-color:${game.color}"><button class="service-art ${isOther ? 'other-service-art' : ''}" data-action="service:${esc(service.id)}" aria-label="Lihat ${esc(service.title)}">${isOther ? (service.bannerUrl ? `<img src="${esc(service.bannerUrl)}" loading="lazy" alt="">` : `<div class="other-art-bg">${icon('briefcase')}</div>`) : picture(game.image, 576, 'loading="lazy"')}<span class="service-pill">${esc(service.category)}</span>${promoted ? `<span class="promo-badge">${icon('sparkles')} UNGGULAN</span>` : ''}${full ? `<span class="slot-full-label">SLOT PENUH (${esc(maxActive)}/${esc(maxActive)})</span>` : ''}${service.sample ? '<span class="sample-label">CONTOH</span>' : ''}</button><div class="service-info"><div class="service-meta-row"><span class="service-game">${esc(isOther ? roleTag : game.name)}</span><span class="service-duration">${icon('clock')} ${esc(formatDuration(service.durationHours || 24))}</span></div><button class="service-title" data-action="service:${esc(service.id)}">${esc(service.title)}</button><div class="seller-line"><span class="mini-avatar">${icon(game.emblem)}</span>${sellerDisplay}${!service.sample ? '<span class="verified-mark" title="Identitas terverifikasi">' + icon('shield') + '</span>' : ''}${service.rating ? `<span class="rating">${icon('star')}${esc(service.rating)} (${esc(service.reviews)})</span>` : ''}${!service.sample ? presenceBadge(!!service.online) : ''}</div><div class="service-stats"><span>${icon('check')} <strong>${esc(completed)}</strong> selesai</span><span>${icon('trophy')} WR <strong>${wrText}</strong></span><span class="${full ? 'slot-stat-full' : ''}">${icon('users')} <strong>${esc(activeCount)}/${esc(maxActive)}</strong> aktif</span></div><div class="service-price"><div><span>Mulai dari</span><strong>${rupiah(service.price)}</strong></div><button class="icon-btn" data-action="service:${esc(service.id)}" aria-label="Lihat layanan">${icon('arrow-up-right')}</button></div></div></article>`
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
    : model.listings[0]?.sample
      ? 'Contoh layanan untuk menjelajahi marketplace.'
      : model.onlyAvailable
        ? 'Menampilkan penjoki dengan slot pesanan aktif tersedia (maks. 5 pesanan aktif).'
        : 'Pilih layanan yang cocok dengan target bermainmu.'
  results.innerHTML = rows.length
    ? rows.slice(0, model.showAll ? 100 : 8).map(serviceCard).join('')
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
    ? rows.slice(0, 4).map(serviceCard).join('')
    : boxEmpty('Belum ada layanan Jasa Lain', 'Penjoki atau merchant terverifikasi dapat menambahkan jasa lain dari dashboard.', 'briefcase')
}

function renderOtherPageResults() {
  const host = document.querySelector('#other-page-results')
  if (!host) return
  const rows = otherListingRows()
  const note = document.querySelector('#other-results-note')
  if (note) {
    note.textContent = model.otherListings[0]?.sample
      ? 'Contoh layanan Jasa Lain yang dapat ditawarkan oleh Penjoki maupun Merchant.'
      : `${rows.length} layanan Jasa Lain tersedia dari Penjoki dan Merchant terverifikasi.`
  }
  host.innerHTML = rows.length
    ? rows.slice(0, model.otherShowAll ? 100 : 12).map(serviceCard).join('')
    : boxEmpty('Layanan Jasa Lain belum ditemukan', 'Coba ubah kategori atau kata kunci pencarian.', 'search')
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
  const b = model.signupBonus
  if (!b?.active || !b.amount) { host.innerHTML = ''; host.hidden = true; return }
  host.hidden = false
  const cta = model.user
    ? `<a href="/dashboard/verifikasi" data-link class="btn primary compact">Verifikasi Identitas ${icon('arrow-right')}</a>`
    : button('Daftar & Verifikasi', 'signup', 'primary compact', 'arrow-up-right')
  host.innerHTML = `<section class="promo-banner signup-bonus-banner"><div class="feature-icon">${icon('sparkles')}</div><div><div class="eyebrow">// BONUS MEMBER BARU</div><h2>Bonus ${rupiah(b.amount)} Member Terverifikasi!</h2><p>Daftar dan selesaikan verifikasi identitas selama periode <strong>${esc(formatPromoDate(b.startDate))} – ${esc(formatPromoDate(b.endDate))}</strong> untuk mendapatkan bonus saldo otomatis.</p></div>${cta}</section>`
}

const faqItems = [
  ['Bagaimana cara kerja keamanan saldo (Escrow) di JokiHub?', 'Saat pemain memesan jasa joki atau Jasa Lain, saldo otomatis ditahan oleh sistem escrow JokiHub. Saldo baru diteruskan ke penyedia jasa setelah pesanan diselesaikan dan dikonfirmasi pemain. Jika terjadi kendala, Anda dapat mengajukan banding untuk ditinjau staf.'],
  ['Bagaimana proses deposit saldo melalui Merchant?', 'Buka menu Dompet → pilih merchant yang terdaftar (Anda bisa melihat saldo tersedia merchant dan kontak langsungnya) → isi nominal deposit. Rekening tujuan merchant, kontak yang bisa dihubungi, dan form Upload Bukti langsung tampil tanpa menunggu merchant klik konfirmasi terlebih dahulu. Setelah transfer dan unggah bukti, merchant memeriksa mutasi dan menekan Konfirmasi Selesai.'],
  ['Berapa batas pesanan aktif untuk Penjoki dan Pemain?', 'Untuk menjaga kualitas pengerjaan, setiap pemain dapat memiliki maksimal 3 pesanan aktif secara bersamaan, sedangkan penjoki/penyedia layanan dapat menangani maksimal 5 pesanan aktif secara bersamaan.'],
  ['Apa perbedaan Layanan Joki dan Jasa Lain?', 'Halaman Layanan Joki khusus untuk jasa push rank, duo queue, coaching, dan farming game dari Penjoki terverifikasi. Sedangkan Jasa Lain berada di halaman terpisah dan dapat diisi oleh Penjoki maupun Merchant terverifikasi untuk layanan seperti desain, editing, top up, bot, atau jasa digital lainnya.'],
  ['Bagaimana cara menjadi Penjoki atau Merchant?', 'Daftar akun lalu buka Dashboard → Profil untuk melengkapi data diri, No. HP, WhatsApp (wajib), dan daftar rekening bank (maksimal 5 rekening). Setelah itu ajukan verifikasi KTP di menu Verifikasi. Setelah disetujui admin, Anda bisa mengubah peran akun menjadi Penjoki atau Merchant.'],
  ['Bagaimana cara kerja Bonus Member Baru dan Program Referral?', 'Bagikan tautan referral dari menu Referral untuk memperoleh komisi dari pesanan yang diselesaikan oleh teman undangan Anda. Bila promo Bonus Member Baru sedang aktif, pengguna baru yang mendaftar dan terverifikasi pada tanggal promo otomatis mendapat bonus saldo ke dompetnya.'],
]

function faqSectionHtml() {
  return `<section id="faq" class="market-section faq-section">
    <div class="section-head"><div><div class="eyebrow">// TANYA JAWAB</div><h2>FAQ<span>.</span></h2><p>Pertanyaan yang sering diajukan seputar transaksi, deposit merchant, dan layanan JokiHub.</p></div><button class="link-btn" data-action="support">Hubungi Bantuan ${icon('arrow-up-right')}</button></div>
    <div class="faq-list">${faqItems.map(([q, a], idx) => `<details class="faq-item" ${idx === 0 ? 'open' : ''}><summary><span>${esc(q)}</span>${icon('chevron-down')}</summary><p>${esc(a)}</p></details>`).join('')}</div>
  </section>`
}

function browse() {
  document.title = 'JokiHub — Marketplace Joki Game'
  document.querySelector('#content').innerHTML = `<div class="page-wrap home-page">
    <section class="hero" aria-labelledby="hero-heading">${picture('arena', 1584, 'class="hero-art" fetchpriority="high"')}
      <div class="hero-grid"></div><div class="hero-copy"><div class="hero-kicker"><span></span> MARKETPLACE JOKI GAME <b>// 01</b></div><h1 id="hero-heading">NAIK RANK.<br><em>TANPA RIBET.</em></h1><p>Temukan penjoki untuk target rank-mu. Pilih game, pesan jasa, dan pantau progres langsung dari dashboard.</p><div class="hero-buttons">${button('Jelajahi Layanan', 'explore', 'primary', 'gamepad')}${button('Cara Kerja', 'how', 'glass', 'arrow-right')}</div></div>
      <div class="hero-coordinate"><i></i><span>JOKIHUB ARENA</span><b>01 / SEASON</b></div>
    </section>
    <div class="trust-strip"><div><span class="feature-icon">${icon('shield')}</span><span><strong>Perlindungan Escrow</strong><small>Saldo ditahan hingga order selesai</small></span></div><div><span class="feature-icon">${icon('swords')}</span><span><strong>Penjoki Terverifikasi</strong><small>Identitas penjoki diperiksa</small></span></div><div><span class="feature-icon">${icon('message')}</span><span><strong>Chat Langsung</strong><small>Koordinasi dalam satu dashboard</small></span></div></div>
    <div id="signup-bonus-banner" hidden></div>
    <section id="games" class="market-section"><div class="section-head"><div><div class="eyebrow">// PILIH ARENA</div><h2>Game Populer<span>.</span></h2></div><button class="link-btn" data-action="game:all">Semua Game ${icon('arrow-right')}</button></div><div class="game-grid" id="game-grid">${games.map(gameCard).join('')}</div></section>
    <section id="market" class="market-section"><div class="section-head"><div><div class="eyebrow">// TEMUKAN BOOSTER</div><h2>Layanan Joki<span>.</span></h2><p id="results-note" aria-live="polite"></p></div><button class="link-btn" id="all-listings" data-action="all-listings" hidden>Lihat Semua ${icon('arrow-right')}</button></div><div class="filters"><div class="pills">${[['all','Semua Layanan'], ...categories.map(category => [category, category])].map(([value, label]) => `<button class="pill ${model.category === value ? 'active' : ''}" data-action="category:${value}" aria-pressed="${model.category === value}">${label}</button>`).join('')}</div><div class="filter-actions"><button type="button" class="pill slot-pill ${model.onlyAvailable ? 'active' : ''}" data-action="toggle-available" aria-pressed="${model.onlyAvailable}" title="Sembunyikan penjoki yang sudah menangani 5 pesanan aktif">${icon('users')} Slot Tersedia (&lt; 5)</button><label class="sort-control">${icon('filters')}<select id="sort" aria-label="Urutkan layanan"><option value="new">Terbaru</option><option value="low">Harga terendah</option><option value="high">Harga tertinggi</option><option value="rating">Rating</option></select></label></div></div><div class="service-grid" id="results"></div></section>
    <section id="jasa-lain-home" class="market-section jasa-lain-section"><div class="section-head"><div><div class="eyebrow">// PENJOKI &amp; MERCHANT</div><h2>Jasa Lain<span>.</span></h2><p>Layanan non-rank seperti desain, editing, top up, bot Discord, dan jasa digital dari Penjoki maupun Merchant terverifikasi.</p></div><a href="/jasa-lain" data-link class="link-btn">Buka Halaman Jasa Lain ${icon('arrow-right')}</a></div><div class="service-grid" id="other-preview-results"></div></section>
    <section class="promo-banner"><div class="feature-icon">${icon('gift')}</div><div><div class="eyebrow">// PROGRAM REFERRAL</div><h2>Main bareng, cuan bareng.</h2><p id="promo-copy">${esc(model.promo || 'Ajak teman, dapatkan komisi referral hingga 5%.')}</p></div>${button('Lihat Referral', 'referral', 'glass', 'arrow-up-right')}</section>
    ${faqSectionHtml()}
    <footer class="page-footer"><strong>JOKIHUB<span>.</span></strong><span>Marketplace joki &amp; jasa digital Indonesia</span><button class="link-btn" data-action="support">Bantuan ${icon('arrow-up-right')}</button></footer>
  </div>`
  document.querySelector('#sort').value = model.sort
  renderSignupBonusBanner()
  renderListings()
  renderOtherPreview()
}

function otherServicesPage() {
  document.title = 'Jasa Lain — JokiHub'
  document.querySelector('#content').innerHTML = `<div class="page-wrap other-page">
    <div class="profile-hero other-hero">
      <div class="big-avatar">${icon('briefcase')}</div>
      <div>
        <div class="eyebrow profile-eyebrow">// HALAMAN KHUSUS JASA LAIN</div>
        <h1>Jasa Lain<span>.</span></h1>
        <p>Beragam layanan kreatif &amp; digital yang dapat ditawarkan oleh <strong>Penjoki</strong> maupun <strong>Merchant</strong> terverifikasi dengan sistem pembayaran escrow yang aman.</p>
        <div class="action-row" style="margin-top:10px">
          <a href="/" data-link class="btn secondary compact">${icon('chevron-left')} Layanan Joki</a>
          ${model.user ? `<a href="/dashboard/jasa-lain" data-link class="btn primary compact">${icon('plus')} Pasang Jasa Lain</a>` : button('Daftar / Pasang Jasa', 'join-other', 'primary compact', 'plus')}
        </div>
      </div>
    </div>
    <section class="market-section">
      <div class="section-head"><div><div class="eyebrow">// KATALOG JASA LAIN</div><h2>Semua Penawaran<span>.</span></h2><p id="other-results-note" aria-live="polite"></p></div></div>
      <div class="filters">
        <div class="pills">${[['all','Semua Kategori'], ...otherCategories.map(category => [category, category])].map(([value, label]) => `<button class="pill ${model.otherCategory === value ? 'active' : ''}" data-action="other-cat:${value}" aria-pressed="${model.otherCategory === value}">${label}</button>`).join('')}</div>
        <div class="filter-actions"><button type="button" class="pill slot-pill ${model.onlyAvailable ? 'active' : ''}" data-action="toggle-available" aria-pressed="${model.onlyAvailable}">${icon('users')} Slot Tersedia (&lt; 5)</button><label class="sort-control">${icon('filters')}<select id="other-sort" aria-label="Urutkan Jasa Lain"><option value="new">Terbaru</option><option value="low">Harga terendah</option><option value="high">Harga tertinggi</option><option value="rating">Rating</option></select></label></div>
      </div>
      <div class="service-grid" id="other-page-results"></div>
    </section>
    <footer class="page-footer"><strong>JOKIHUB<span>.</span></strong><span>Marketplace joki &amp; jasa digital Indonesia</span><button class="link-btn" data-action="support">Bantuan ${icon('arrow-up-right')}</button></footer>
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
  document.querySelector('#content').innerHTML = '<div class="page-wrap"><div class="skeleton"></div></div>'
  try {
    const profile = await api(`joki/${encodeURIComponent(path.split('/')[2] || '')}`)
    if (sequence !== collection) return
    document.title = `${profile.name} — JokiHub`
    model.listings = [...model.listings.filter(item => !profile.listings.some(service => service.id === item.id)), ...profile.listings]
    const profileStats = `<div class="profile-stats"><span>${icon('check')} <strong>${esc(profile.completedOrders ?? 0)}</strong> pesanan selesai</span><span>${icon('trophy')} Win Rate <strong>${profile.winRate != null ? `${esc(profile.winRate)}%` : 'Baru'}</strong></span><span class="${profile.slotFull ? 'slot-stat-full' : ''}">${icon('users')} <strong>${esc(profile.activeOrders ?? 0)}/${esc(profile.maxActiveOrders ?? 5)}</strong> pesanan aktif</span></div>`
    document.querySelector('#content').innerHTML = `<div class="page-wrap"><button class="link-btn" data-action="home">${icon('chevron-left')} Kembali ke marketplace</button><div class="profile-hero"><div class="big-avatar">${icon('swords')}</div><div><div class="eyebrow profile-eyebrow">PENJOKI TERVERIFIKASI ${presenceBadge(!!profile.online)}</div><h1>${esc(profile.name)}</h1><p>${esc(profile.bio || 'Profil penjoki JokiHub.')}</p>${profileStats}${contactLinks(profile)}</div></div><div class="section-head"><h2>Layanan<span>.</span></h2></div><div class="service-grid">${profile.listings.map(serviceCard).join('') || boxEmpty('Belum ada layanan', 'Penjoki ini belum memublikasikan jasa.')}</div><div class="section-head market-section"><h2>Ulasan<span>.</span></h2></div><div class="dash-stack">${profile.reviews.map(review => `<article class="dash-panel"><b class="rating">${icon('star')} ${esc(review.rating)} / 5</b><p>${esc(review.body)}</p></article>`).join('') || boxEmpty('Belum ada ulasan', 'Ulasan dibuat setelah pesanan selesai.', 'star')}</div></div>`
  } catch (error) {
    if (sequence === collection) document.querySelector('#content').innerHTML = `<div class="page-wrap">${boxEmpty('Profil belum tersedia', error.message, 'user')}${button('Ke Marketplace', 'home', 'primary')}</div>`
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
    if (!model.ready) { document.querySelector('#content').innerHTML = '<div class="page-wrap"><div class="skeleton"></div></div>'; return }
    if (!model.user) {
      document.querySelector('#content').innerHTML = `<div class="page-wrap">${boxEmpty('Masuk ke dashboard', 'Kelola layanan, pesanan, saldo, dan pesan di akun JokiHub.', 'user')}${button('Masuk', 'login', 'primary')}</div>`
      return
    }
    document.querySelector('#content').innerHTML = '<div class="page-wrap"><div class="skeleton"></div></div>'
    dashboardModule ||= await import('./dashboard')
    if (sequence === collection) await dashboardModule.start(path, {
      model, navigate, navRole,
      onAccount: actor => { model.actor = actor },
      onAlerts: (alerts, unreadAlerts) => { model.alerts = alerts; model.unreadAlerts = unreadAlerts; updateBell() },
      onPush: pushNotifications,
    })
  } else {
    if (path.startsWith('/joki/')) void publicProfile(path, sequence)
    else if (path === '/jasa-lain') otherServicesPage()
    else browse()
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
  const email = ['login', 'signup', 'forgot'].includes(mode)
  const social = ['login', 'signup'].includes(mode)
  const storedCode = social ? getStoredReferral() : ''
  const referralField = mode === 'signup'
    ? `${field('Kode referral (opsional)', input('referral', { value: storedCode, length: 120, required: false, placeholder: 'Kosongkan jika tanpa referral' }), '<div class="referral-lookup" id="referral-lookup" aria-live="polite"></div>')}`
    : ''
  const element = modal(title, `<p>${mode === 'forgot' ? 'Masukkan email akunmu untuk meminta tautan pemulihan.' : 'Satu akun untuk menjelajah, memesan, dan mengelola layanan.'}</p>
  ${social ? `<div class="social-auth"><div class="social-buttons" id="social-buttons"></div><div class="auth-divider"><span>atau dengan email</span></div></div>` : ''}
  <form class="form" data-form="auth">${mode === 'signup' ? field('Nama panggilan', input('name', { length: 65, placeholder: 'Nama di JokiHub', extra: 'autocomplete="nickname"' })) : ''}${email ? field('Email', input('email', { type: 'email', placeholder: 'nama@email.com', extra: 'autocomplete="email"' })) : ''}${mode !== 'forgot' ? field('Kata sandi', input('password', { type: 'password', placeholder: 'Minimal 8 karakter', extra: `minlength="8" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}"` })) : ''}${referralField}${submit(label)}</form>
  ${social ? `<div class="auth-links">${mode === 'login' ? '<button class="link-btn" data-action="forgot">Lupa kata sandi?</button><button class="link-btn" data-action="signup">Buat akun baru</button>' : '<button class="link-btn" data-action="login">Sudah punya akun? Masuk</button>'}</div>` : ''}`, 'AKUN JOKIHUB')
  if (social) {
    const socialBox = element.querySelector('#social-buttons')
    const verb = mode === 'signup' ? 'Daftar' : 'Masuk'
    socialBox.innerHTML = `<button type="button" class="btn secondary social-btn" data-action="oauth:google">${googleSvg} ${verb} dengan Google</button>${isTikTokEnabled() ? `<button type="button" class="btn secondary social-btn tiktok" data-action="oauth:tiktok">${tiktokSvg} ${verb} dengan TikTok</button>` : ''}`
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
    if (social) setStoredReferral(data.referral)
    if (mode === 'login') model.user = await emailLogin(data.email, data.password)
    else if (mode === 'signup') {
      await emailSignup(data.email, data.password, data.name)
      element.close(); toast('Periksa email untuk mengonfirmasi akunmu.'); return
    } else if (mode === 'forgot') {
      await resetPassword(data.email)
      element.close(); toast('Jika email terdaftar, tautan pemulihan akan dikirim.'); return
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
  else if (action === 'all-listings') { model.showAll = true; target.textContent = 'Semua Layanan'; renderListings() }
  else if (action === 'game') {
    model.game = model.game === item ? 'all' : item; model.showAll = false
    document.querySelector('#game-grid').innerHTML = games.map(gameCard).join(''); renderListings()
    document.querySelector(item === 'all' ? '#games' : '#market')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  } else if (action === 'category') {
    model.category = item; model.showAll = false
    for (const pill of document.querySelectorAll('.pills .pill')) { pill.classList.toggle('active', pill === target); pill.setAttribute('aria-pressed', String(pill === target)) }
    renderListings()
  } else if (action === 'other-cat') {
    model.otherCategory = item; model.otherShowAll = false
    for (const pill of document.querySelectorAll('.other-page .pills .pill')) { pill.classList.toggle('active', pill === target); pill.setAttribute('aria-pressed', String(pill === target)) }
    renderOtherPageResults()
  } else if (action === 'toggle-available') {
    model.onlyAvailable = !model.onlyAvailable; model.showAll = false; model.otherShowAll = false
    target.classList.toggle('active', model.onlyAvailable)
    target.setAttribute('aria-pressed', String(model.onlyAvailable))
    renderListings()
    renderOtherPageResults()
  } else if (action === 'service') showService(item)
  else if (action === 'order-login') { selectedOrder = item; openAuth('login') }
  else if (['login', 'signup', 'forgot'].includes(action)) openAuth(action)
  else if (action === 'oauth') {
    const refInput = dialog.querySelector('input[name="referral"]')
    if (refInput) setStoredReferral(refInput.value)
    if (item === 'google') {
      target.disabled = true
      const formErr = dialog.querySelector('.form-error')
      if (formErr) formErr.textContent = ''
      void googleLogin().then(user => { model.user = user; return afterLogin() }).catch(error => {
        const msg = error.message || 'Gagal masuk dengan Google.'
        if (formErr) formErr.textContent = msg
        toast(msg)
      }).finally(() => { target.disabled = false })
    } else if (item === 'tiktok') {
      if (intendedRoute) sessionStorage.setItem('rankforge-route', intendedRoute)
      location.href = '/api/auth/tiktok'
    }
  }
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
})
document.addEventListener('change', event => {
  if (event.target.id === 'sort') { model.sort = event.target.value; renderListings() }
  if (event.target.id === 'other-sort') { model.sort = event.target.value; renderOtherPageResults() }
})
document.addEventListener('keydown', event => {
  if (event.key === '/' && !event.target.matches('input, textarea, select, [contenteditable]') && !dialog.open) {
    event.preventDefault(); document.querySelector('#global-search')?.focus()
  }
  if (event.key === 'Enter' && event.target.id === 'global-search') {
    if (location.pathname !== '/' && location.pathname !== '/jasa-lain') navigate('/')
    requestAnimationFrame(() => document.querySelector(location.pathname === '/jasa-lain' ? '#other-page-results' : '#market')?.scrollIntoView({ behavior: 'smooth' }))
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
  model.signupBonus = result.signupBonus || null
  const label = document.querySelector('#promo-copy')
  if (label) label.textContent = model.promo
  renderSignupBonusBanner()
  renderListings()
  renderOtherPreview()
  renderOtherPageResults()
}).catch(() => {})
void (async () => {
  const params = new URLSearchParams(location.search)
  const tiktokToken = params.get('tiktok_token')
  const authError = params.get('auth_error')
  if (tiktokToken || authError) history.replaceState({}, '', location.pathname)
  try {
    await initAuth(user => { model.user = user })
    if (tiktokToken) model.user = await tiktokLogin(tiktokToken)
  } catch (error) {
    toast(error.message || 'Gagal memproses sesi masuk.')
  }
  model.ready = true
  if (authError) toast(authError)
  if (model.user && (tiktokToken || getStoredReferral())) await afterLogin()
  else {
    await drawRoute()
    if (model.user) {
      if (!location.pathname.startsWith('/dashboard')) void syncAlerts()
      else startHeartbeat(true)
    }
  }
})()
