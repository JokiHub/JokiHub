import { changeEmail, changePassword, getCustomDomain } from './firebase'
import { categories, games, otherCategories } from './games'
import { api, bindForms, boxEmpty, button, date, esc, field, formatCountdown, formatDuration, formatWorkCountdown, icon, input, modal, presenceBadge, rupiah, select, submit, textarea, toast } from './ui'

const statusLabels = { pending: 'Menunggu', active: 'Diproses', confirmation: 'Konfirmasi', disputed: 'Banding', completed: 'Selesai', cancelled: 'Dibatalkan' }
const kindLabels = { order: 'Pesanan', deposit: 'Deposit', withdrawal: 'Penarikan', merchant_deposit: 'Deposit merchant', merchant_withdrawal: 'Penarikan merchant', promotion: 'Promosi Iklan' }
const kycLabels = { unverified: 'Belum terverifikasi', pending: 'Menunggu Verifikasi Admin', approved: 'Terverifikasi', rejected: 'Verifikasi ditolak' }
const actionLabels = { accept: 'Terima & Konfirmasi', finish: 'Tandai Order Selesai', confirm: 'Konfirmasi Hasil', verify_proof: 'Konfirmasi Selesai', refund: 'Kembalikan Saldo', release: 'Selesaikan & Lepas Saldo', cancel: 'Batalkan', dispute: 'Ajukan Banding', proof: 'Upload Bukti Transfer', review: 'Beri Ulasan' }
const tabs = {
  beranda: ['Member Area', 'grid'],
  pesanan: ['Pesanan', 'package'],
  dompet: ['Penarikan', 'wallet'],
  layanan: ['Jasa Joki', 'swords'],
  'jasa-lain': ['Jasa Lain', 'briefcase'],
  referral: ['Referral', 'gift'],
  aktivitas: ['Aktivitas', 'bell'],
  profil: ['Profil', 'user'],
  verifikasi: ['Verifikasi', 'shield'],
  bantuan: ['Bantuan', 'ticket'],
  akun: ['Kelola Akun', 'users'],
  laporan: ['Laporan', 'chart'],
  promo: ['Promo & Bonus', 'sparkles'],
  pengaturan: ['Pengaturan', 'settings'],
}
const isStaff = actor => ['admin', 'assistant'].includes(actor.role)
const accountGroups = {
  umum: { label: 'Umum', role: 'user', glyph: 'user', note: 'Pemain biasa, termasuk yang sudah terverifikasi identitasnya.' },
  penjoki: { label: 'Penjoki', role: 'booster', glyph: 'swords', note: 'Akun yang sudah memilih peran Penjoki.' },
  merchant: { label: 'Merchant', role: 'merchant', glyph: 'briefcase', note: 'Akun yang sudah memilih peran Merchant.' },
  assisten: { label: 'Asisten', role: 'assistant', glyph: 'shield', note: 'Akun yang diundang sebagai asisten admin.' },
  admin: { label: 'Admin', role: 'admin', glyph: 'shield', note: 'Akun dengan akses admin. Admin utama tidak dapat dihapus.' },
}
const accountGroupKey = entry => (Object.prototype.hasOwnProperty.call(accountGroups, entry) ? entry : 'umum')
const badge = (label, tone = '') => `<span class="status-badge ${esc(tone)}">${esc(label)}</span>`
const notice = message => `<div class="callout">${icon('alert')}<span>${message}</span></div>`
const promoNotice = message => `<div class="callout promo-callout">${icon('sparkles')}<span>${message}</span></div>`
const MAX_BANK_OPTIONS = 5

const normalizeClientBanks = (banks, fallbackBank = '') => {
  const list = Array.isArray(banks) && banks.length ? banks : (fallbackBank ? [fallbackBank] : [])
  return [...new Set(list.map(v => String(v || '').trim()).filter(Boolean))].slice(0, MAX_BANK_OPTIONS)
}

function bankRowMarkup(value = '', required = false, canRemove = false) {
  return `<div class="bank-row">
    <input name="bankItem" type="text" value="${esc(value)}" maxlength="180" placeholder="Bank · nomor rekening · atas nama" ${required ? 'required' : ''}>
    <button type="button" class="icon-btn bank-remove" data-bank-remove aria-label="Hapus rekening" title="Hapus rekening" ${canRemove ? '' : 'hidden'}>${icon('trash')}</button>
  </div>`
}

function bankEditorHtml(editorName, rawBanks, label, note = '', required = false) {
  const list = normalizeClientBanks(rawBanks)
  const items = list.length ? list : ['']
  const canRemove = items.length > 1
  return `<div class="field bank-editor" data-bank-editor="${esc(editorName)}" data-max="${MAX_BANK_OPTIONS}" data-required="${required ? '1' : '0'}">
    <div class="bank-editor-head">
      <span>${label}</span>
      <small class="bank-count-chip">${items.length}/${MAX_BANK_OPTIONS} opsi</small>
    </div>
    <div class="bank-rows">${items.map((item, idx) => bankRowMarkup(item, required && idx === 0, canRemove)).join('')}</div>
    <div class="bank-editor-actions">
      <button type="button" class="btn secondary compact" data-bank-add ${items.length >= MAX_BANK_OPTIONS ? 'hidden' : ''}>${icon('plus')} Tambah Rekening (Maks. ${MAX_BANK_OPTIONS})</button>
    </div>
    ${note ? `<small>${note}</small>` : ''}
  </div>`
}

function collectBanks(formEl, editorName) {
  const editor = formEl?.querySelector(`[data-bank-editor="${editorName}"]`)
  if (!editor) return []
  return [...editor.querySelectorAll('input[name="bankItem"]')]
    .map(el => el.value.trim())
    .filter(Boolean)
    .slice(0, MAX_BANK_OPTIONS)
}

function bankListHtml(banks, fallbackBank = '') {
  const list = normalizeClientBanks(banks, fallbackBank)
  if (!list.length) return ''
  if (list.length === 1) return esc(list[0])
  return `<ul class="bank-list-display">${list.map((b, idx) => `<li><strong>Bank ${idx + 1}:</strong> ${esc(b)}</li>`).join('')}</ul>`
}

function bankSelectorField(label, savedBanks, currentBank, note = '') {
  const saved = normalizeClientBanks(savedBanks, currentBank)
  const initial = currentBank || saved[0] || ''
  const quickSelect = saved.length > 1
    ? `<select class="bank-preset-select" data-bank-preset aria-label="Pilih rekening tersimpan">${saved.map((b, idx) => `<option value="${esc(b)}" ${b === initial ? 'selected' : ''}>Opsi ${idx + 1}: ${esc(b)}</option>`).join('')}<option value="__custom__">Ketik rekening lain...</option></select>`
    : ''
  return `<div class="field"><span>${label}</span>${quickSelect}<input name="bank" type="text" value="${esc(initial)}" maxlength="180" placeholder="Bank · nomor rekening · atas nama" required>${note ? `<small>${note}</small>` : ''}</div>`
}

const formatPromoDuration = hours => {
  const h = Math.max(1, Number(hours || 24))
  if (h % 24 === 0) return `${h} jam (${h / 24} hari)`
  return `${h} jam`
}
const formatPromoDate = isoDate => {
  if (!isoDate) return '-'
  const parsed = new Date(`${isoDate}T00:00:00+07:00`)
  return Number.isFinite(parsed.getTime())
    ? new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }).format(parsed)
    : isoDate
}
const dashLink = (path, label, glyph) => `<a class="btn secondary" href="/dashboard/${path}" data-link>${glyph ? icon(glyph) : ''}${label}</a>`
const form = (name, inner, label, extra = '') => `<form class="form" data-form="${name}" ${extra}>${inner}${submit(label)}</form>`
const checkbox = (name, label, checked = false, required = false) => `<label class="checkbox"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''} ${required ? 'required' : ''}><span>${label}</span></label>`
const panel = (title, inner, note = '') => `<section class="dash-panel"><h3>${title}</h3>${note ? `<p>${note}</p>` : ''}${inner}</section>`

let stream
let generation = 0
let active
let recoverTimer
let countdownTimer
let expiringRefresh = false
let lastExpiredRefreshAt = 0
let focusMerchantsNext = false

export function pause(reset = false) {
  generation++
  stream?.close()
  stream = null
  clearTimeout(recoverTimer)
  clearInterval(countdownTimer)
  countdownTimer = null
  expiringRefresh = false
  lastExpiredRefreshAt = 0
  active = null
  if (reset) document.querySelector('.bell')?.classList.remove('unread')
}

function tickCountdowns() {
  const now = Date.now()
  for (const el of document.querySelectorAll('[data-deadline]')) {
    const diff = new Date(el.dataset.deadline).getTime() - now
    if (diff > 0) {
      el.textContent = formatWorkCountdown(diff)
      el.classList.remove('overdue')
    } else {
      el.textContent = 'Melewati estimasi'
      el.classList.add('overdue')
    }
  }
  const elements = document.querySelectorAll('[data-expires]')
  if (!elements.length) return
  let anyExpired = false
  for (const el of elements) {
    const target = new Date(el.dataset.expires).getTime()
    const diff = target - now
    el.textContent = diff > 0 ? formatCountdown(diff) : '00:00'
    if (diff <= 0) anyExpired = true
  }
  if (anyExpired && active && !expiringRefresh && now - lastExpiredRefreshAt > 15000) {
    expiringRefresh = true
    lastExpiredRefreshAt = now
    const state = active
    const hasDraft = document.activeElement?.matches('input, textarea, select') || document.querySelector('#modal').open
    void load(state, hasDraft).then(() => {
      if (!hasDraft && active === state) render(state)
    }).catch(() => {}).finally(() => { expiringRefresh = false })
  }
}

export async function start(path, context) {
  const revision = ++generation
  const [, , requested, entry] = path.split('/')
  active = { path, tab: tabs[requested] ? requested : 'beranda', entry, context, snapshot: null, deal: null, revision }
  try {
    await load(active)
    if (active?.revision !== revision) return
    render(active)
    connect(active)
    clearInterval(countdownTimer)
    countdownTimer = setInterval(tickCountdowns, 1000)
  } catch (error) {
    if (active?.revision !== revision) return
    document.querySelector('#route-content').innerHTML = `<div class="page-wrap">${boxEmpty('Dashboard belum tersedia', error.message, 'alert')}${button('Ke Marketplace', 'home', 'primary')}</div>`
  }
}

async function load(state, preserve = false) {
  const referral = localStorage.getItem('jokihub-referral') || sessionStorage.getItem('rankforge-referral')
  state.snapshot = await api('dashboard', referral ? { referral } : undefined)
  if (referral) {
    localStorage.removeItem('jokihub-referral')
    sessionStorage.removeItem('rankforge-referral')
  }
  if (active !== state) return
  if (state.snapshot.actor.role === 'admin' && state.tab === 'akun') {
    const role = accountGroups[accountGroupKey(state.entry)].role
    const query = state.accountSearchQuery ? `&q=${encodeURIComponent(state.accountSearchQuery)}` : ''
    const result = await api(`admin/accounts?role=${role}${query}`)
    if (active !== state) return
    state.accountList = result.people
  }
  if (active !== state) return
  state.context.onAccount(state.snapshot.actor)
  state.context.onAlerts?.(state.snapshot.alerts, state.snapshot.unreadAlerts ?? 0)
  const actorButton = document.querySelector('.account-btn')
  if (actorButton) actorButton.innerHTML = `${icon('user')} ${esc(state.snapshot.actor.name)}`
  if (state.entry && ['pesanan', 'dompet'].includes(state.tab)) {
    const old = state.deal
    state.deal = await api(`transactions/${encodeURIComponent(state.entry)}`)
    if (preserve && active === state && old) {
      const thread = document.querySelector('#thread')
      if (thread) thread.innerHTML = chatMessages(state.deal, state.snapshot.actor)
    }
  }
}

function connect(state) {
  const cursor = state.snapshot.alerts[0]?.id || 0
  stream = new EventSource(`/api/events?after=${cursor}`)
  stream.addEventListener('update', async event => {
    if (active !== state) return
    const events = JSON.parse(event.data)
    state.context.onPush?.(events)
    try {
      const hasDraft = document.activeElement?.matches('input, textarea, select') || document.querySelector('#modal').open
      await load(state, hasDraft)
      if (!hasDraft && active === state) render(state)
    } catch (error) { if (active === state) toast(error.message) }
  })
  stream.onerror = () => {
    if (active !== state) return
    clearTimeout(recoverTimer)
    recoverTimer = setTimeout(async () => {
      if (active !== state || stream?.readyState === EventSource.OPEN) return
      try { await load(state, true); if (active === state && !document.activeElement?.matches('input,textarea,select') && !document.querySelector('#modal').open) render(state) } catch {}
    }, 30000)
  }
}

function transactionList(items, tab, staffView = false) {
  if (!items.length) return boxEmpty('Belum ada transaksi', tab === 'pesanan' ? 'Pesanan baru muncul setelah layanan dipesan.' : 'Aktivitas deposit dan penarikan muncul di sini.', 'receipt')
  return `<div class="transaction-list">${items.map(item => {
    const showTimer = item.expiresAt && (item.status === 'pending' || (item.status === 'active' && item.kind === 'deposit'))
    const timer = showTimer
      ? `<span class="countdown-badge" data-expires="${esc(item.expiresAt)}" title="${item.kind === 'deposit' && item.status === 'active' ? 'Batas waktu upload bukti transfer' : 'Batas konfirmasi 15 menit'}">${formatCountdown(new Date(item.expiresAt).getTime() - Date.now())}</span>`
      : ''
    const deadlineMs = item.kind === 'order' && item.status === 'active' && item.workDeadline ? new Date(item.workDeadline).getTime() - Date.now() : null
    const deadline = deadlineMs != null ? `<span class="deadline-badge ${deadlineMs <= 0 ? 'overdue' : ''}" data-deadline="${esc(item.workDeadline)}" title="Estimasi selesai pengerjaan">${deadlineMs > 0 ? formatWorkCountdown(deadlineMs) : 'Melewati estimasi'}</span>` : ''
    const cancelBtn = item.canCancel ? button('Batalkan', `dash-cancel:${esc(item.id)}`, 'danger') : ''
    const feeText = Number(item.fee) > 0 ? `<small class="transaction-fee">Biaya/Potongan: <strong>${rupiah(item.fee)}</strong></small>` : ''
    return `<div class="transaction-row"><a href="/dashboard/${item.kind === 'order' ? 'pesanan' : 'dompet'}/${esc(item.id)}" data-link class="row-link"><span class="feature-icon">${icon(item.kind === 'order' ? 'gamepad' : item.kind.includes('deposit') ? 'arrow-down-left' : 'arrow-up-right')}</span><span class="row-main"><strong>${esc(item.title)}</strong><small>${esc(kindLabels[item.kind])}${!staffView && item.direction === 'in' ? ' · Masuk' : ''} · ${date(item.updated)}</small>${feeText}</span>${timer}${deadline}${badge(statusLabels[item.status], item.status)}<span class="transaction-amount">${rupiah(item.amount)}</span>${icon('chevron-right')}</a>${cancelBtn}</div>`
  }).join('')}</div>`
}

const referralRoleLabels = { user: 'Pemain', booster: 'Penjoki', merchant: 'Merchant' }

function topReferrersPanel(snapshot) {
  const rows = snapshot.topReferrers || []
  const body = rows.length
    ? `<div class="top-referrers-list">${rows.map((item, idx) => {
      const rank = idx + 1
      const isSelf = item.id === snapshot.actor.id
      return `<div class="transaction-row top-referrer-row ${isSelf ? 'mine' : ''}">
        <span class="rank-badge rank-${rank <= 3 ? rank : 'other'}">#${rank}</span>
        <div class="row-main">
          <strong>${esc(item.name)}${isSelf ? ' <span class="status-badge completed">Anda</span>' : ''}</strong>
          <small>${esc(referralRoleLabels[item.role] || item.role)} · ${esc(item.totalReferrals)} undangan terdaftar · Komisi ${rupiah(item.commissionTotal)}</small>
        </div>
        <span class="top-referrer-score"><strong>${esc(item.successfulReferrals)}</strong><small>berhasil</small></span>
      </div>`
    }).join('')}</div>`
    : boxEmpty('Belum ada Top Referrers', 'Bagikan tautan referral untuk masuk peringkat komunitas JokiHub.', 'gift')
  return panel('Top Referrers', body, 'Peringkat pengguna dengan referral berhasil terbanyak (terverifikasi atau telah bertransaksi).')
}

function invitedUsersPanel(snapshot) {
  const list = snapshot.invitedUsers || []
  const count = snapshot.referralCount ?? list.length
  const body = list.length
    ? `<div class="transaction-list">${list.map(u => `<div class="transaction-row">
      <span class="feature-icon">${icon('user')}</span>
      <div class="row-main">
        <strong>${esc(u.name)}</strong>
        <small>${esc(referralRoleLabels[u.role] || u.role)} · Bergabung ${date(u.createdAt)}</small>
      </div>
      ${badge(kycLabels[u.kyc] || u.kyc, u.kyc === 'approved' ? 'completed' : u.kyc === 'pending' ? 'pending' : '')}
    </div>`).join('')}</div>`
    : boxEmpty('Belum ada teman yang diundang', 'Bagikan kode atau tautan referral kamu untuk mulai menambah daftar referral.', 'users')
  return panel(`Daftar Referral (${count})`, body, 'Pengguna yang mendaftar menggunakan kode atau tautan undanganmu.')
}

function summary(snapshot) {
  const { actor, deals, referrals, info, alerts, verification } = snapshot
  const staff = isStaff(actor)
  const merchant = actor.role === 'merchant'
  const verified = actor.kyc === 'approved'
  const stats = staff ? [ ['Pesanan aktif', deals.filter(item => item.kind === 'order' && !['completed', 'cancelled'].includes(item.status)).length, 'package'], ['Banding terbuka', deals.filter(item => item.status === 'disputed').length, 'alert'], ['Transfer menunggu', deals.filter(item => item.kind !== 'order' && item.status === 'pending').length, 'wallet'] ]
    : [['Saldo tersedia', rupiah(actor.available), 'wallet'], ['Saldo ditahan', rupiah(actor.held), 'shield'], ['Komisi referral', rupiah(referrals), 'gift'], ['Jumlah referral', `${snapshot.referralCount ?? 0} orang`, 'users']]
  const summaryWallet = !staff
    ? `<div class="wallet-banner summary-wallet-banner">
        <div>
          <h2>${rupiah(actor.available)}</h2>
          <p>${rupiah(actor.held)} sedang ditahan</p>
        </div>
        <div class="action-row">
          ${info.cashEnabled && (!merchant || verified)
            ? button('Deposit', merchant ? 'dash-deposit' : 'dash-go-merchants', 'primary', 'arrow-down-left')
            : ''}
          <a href="/dashboard/dompet" data-link class="btn secondary">${icon('wallet')} Dompet</a>
        </div>
      </div>`
    : ''
  const signupBonusAlert = !staff && actor.signupBonusEligible && info.signupBonus?.active
    ? promoNotice(`<strong>Promo Member Baru:</strong> Lengkapi profil sebelum <strong>${esc(formatPromoDate(info.signupBonus.endDate))}</strong> untuk mendapatkan bonus saldo <strong>${rupiah(info.signupBonus.amount)}</strong>. <a href="/dashboard/profil" data-link>Lengkapi profil</a>.`)
    : ''
  const boosterSignupBonusAlert = !staff && actor.boosterSignupBonusEligible && info.boosterSignupBonus?.active
    ? promoNotice(`<strong>Promo Pendaftaran Penjoki:</strong> Bonus saldo <strong>${rupiah(info.boosterSignupBonus.amount)}</strong> tersedia dengan memilih peran Penjoki sebelum <strong>${esc(formatPromoDate(info.boosterSignupBonus.endDate))}</strong>. <a href="/dashboard/profil" data-link>Lihat profil</a>.`)
    : !staff && actor.boosterSignupBonusPaid && actor.boosterSignupBonusAmount > 0
      ? promoNotice(`Bonus pendaftaran penjoki sebesar <strong>${rupiah(actor.boosterSignupBonusAmount)}</strong> telah masuk ke saldo Anda.`)
      : ''
  const displayAlerts = alerts || []
  const activityList = displayAlerts.length
    ? `<div class="transaction-list">${displayAlerts.slice(0, 50).map(item => `<div class="transaction-row"><span class="feature-icon">${icon(item.kind === 'message' ? 'message' : item.kind === 'account' ? 'user' : 'bell')}</span><div class="row-main"><strong>${esc(item.label)}</strong><small>${date(item.created)}</small></div></div>`).join('')}</div>${displayAlerts.length > 50 ? `<div style="margin-top:10px;text-align:right"><a href="/dashboard/aktivitas" data-link class="link-btn">Lihat selengkapnya (${displayAlerts.length} total aktivitas) ${icon('arrow-right')}</a></div>` : ''}`
    : boxEmpty('Belum ada aktivitas', 'Riwayat aktivitas iklan, promosi, deposit, dan transaksi Anda akan muncul di sini.', 'bell')

  return `${summaryWallet}<div class="stats-grid">${stats.map(([label, value, glyph]) => `<article class="stat-tile"><span class="feature-icon">${icon(glyph)}</span><small>${label}</small><strong>${value}</strong></article>`).join('')}</div>
    ${signupBonusAlert}
    ${boosterSignupBonusAlert}
    ${!staff && !info.cashEnabled ? notice('Transfer bank belum diaktifkan. Jangan mengirim uang ke rekening mana pun atas nama JokiHub.') : ''}
    ${actor.role === 'admin' ? verificationQueuePanel(verification.requests, true) : ''}
    ${panel('Transaksi Terbaru', transactionList(deals.slice(0, 8), 'pesanan', staff))}
    ${panel('Aktivitas & Riwayat Terbaru', activityList)}
    ${!staff ? topReferrersPanel(snapshot) : ''}`
}

function contactChipsHtml(contact) {
  if (!contact) return ''
  const items = []
  if (contact.phone) {
    const clean = contact.phone.replace(/[^\d+]/g, '')
    items.push(`<a class="contact-chip" href="tel:${esc(clean)}">${icon('message')} ${esc(contact.phone)}</a>`)
  }
  if (contact.whatsapp) {
    let digits = contact.whatsapp.replace(/\D/g, '')
    if (digits.startsWith('0')) digits = `62${digits.slice(1)}`
    items.push(`<a class="contact-chip wa" href="https://wa.me/${esc(digits)}" target="_blank" rel="noopener noreferrer">${icon('external')} WA: ${esc(contact.whatsapp)}</a>`)
  }
  if (contact.telegram) {
    const handle = contact.telegram.replace(/^@/, '')
    items.push(`<a class="contact-chip tg" href="https://t.me/${esc(handle)}" target="_blank" rel="noopener noreferrer">${icon('external')} @${esc(handle)}</a>`)
  }
  if (contact.email) {
    items.push(`<a class="contact-chip mail" href="mailto:${esc(contact.email)}">${icon('message')} ${esc(contact.email)}</a>`)
  }
  return items.length ? `<div class="contact-chips">${items.join('')}</div>` : ''
}

function merchantContactLinks(merchant) {
  return contactChipsHtml(merchant)
}

function profileContactStatusBox(actor) {
  const chips = contactChipsHtml({ phone: actor.phone, whatsapp: actor.whatsapp, telegram: actor.telegram })
  const missing = !actor.phone || !actor.whatsapp
  return `<div class="admin-contact-box">
    <div class="merchant-card-head">
      <div>
        <strong>${icon('user')} Kontak Iklan (Diambil Otomatis dari Profil)</strong>
        <p>Semua iklan Anda otomatis memakai No. HP, WhatsApp, dan Telegram dari halaman Profil sehingga tidak perlu diisi berulang.</p>
      </div>
      <a href="/dashboard/profil" data-link class="btn secondary compact">Ubah di Profil</a>
    </div>
    ${chips || ''}
    ${missing ? notice('No. HP dan WhatsApp wajib diisi di <a href="/dashboard/profil" data-link>Profil</a> sebelum iklan dapat ditampilkan.') : ''}
  </div>`
}

function adminContactBox(adminContact, isDeposit = true) {
  const chips = contactChipsHtml(adminContact)
  const name = adminContact?.name || 'Admin JokiHub'
  return `<div class="admin-contact-box">
    <div class="merchant-card-head">
      <div>
        <strong>${icon('shield')} Kontak ${esc(name)}</strong>
        <p>${isDeposit ? 'Hubungi admin untuk konfirmasi cepat atau menanyakan rekening tujuan saat melakukan deposit merchant.' : 'Hubungi admin apabila membutuhkan bantuan terkait transaksi merchant.'}</p>
      </div>
      ${adminContact?.online ? presenceBadge(true) : ''}
    </div>
    ${chips || notice('Kontak langsung admin belum ditambahkan. Setelah permintaan dibuat, kamu tetap bisa mengirim pesan di ruang chat transaksi atau lewat menu Bantuan.')}
  </div>`
}

function merchantDepositContactBox(merchantContact) {
  const chips = contactChipsHtml(merchantContact)
  return `<div class="admin-contact-box">
    <div class="merchant-card-head">
      <div>
        <strong>${icon('wallet')} Kontak Merchant (${esc(merchantContact.name || 'Merchant')})</strong>
        <p>Hubungi merchant melalui kontak di bawah jika ingin konfirmasi cepat. Setelah transfer selesai, segera unggah bukti transfer agar merchant dapat memeriksa dan menekan Konfirmasi Selesai.</p>
      </div>
      ${merchantContact.online ? presenceBadge(true) : ''}
    </div>
    ${chips || notice('Merchant belum menambahkan kontak langsung. Gunakan ruang chat transaksi di bawah untuk berkoordinasi.')}
  </div>`
}

function merchantCardHtml(m, cashEnabled) {
  const depoFee = m.depositFeeBps ? `${(m.depositFeeBps / 100).toLocaleString('id-ID')}%` : 'Tanpa potongan'
  const wdFee = m.withdrawalFeeBps ? `${(m.withdrawalFeeBps / 100).toLocaleString('id-ID')}%` : 'Tanpa potongan'
  const bankCount = normalizeClientBanks(m.banks).length
  return `<article class="merchant-card merchant-card-clickable" data-action="dash-merchant-select:${esc(m.id)}">
    <div class="merchant-card-head">
      <div>
        <strong>${esc(m.name)}</strong>
        ${m.bio ? `<p>${esc(m.bio)}</p>` : '<p>Merchant resmi JokiHub untuk deposit dan penarikan.</p>'}
      </div>
      ${presenceBadge(!!m.online)}
    </div>
    <div class="merchant-saldo-bar">
      <span>${icon('wallet')} Saldo Merchant Tersedia</span>
      <strong>${rupiah(m.available || 0)}</strong>
    </div>
    <div class="merchant-meta">
      <span>Potongan Deposit <strong>${esc(depoFee)}</strong></span>
      <span>Potongan WD <strong>${esc(wdFee)}</strong></span>
      <span>Min. Deposit <strong>${rupiah(m.merchantMinDeposit || 10000)}</strong></span>
      <span>Min. WD <strong>${rupiah(m.merchantMinWithdrawal || 10000)}</strong></span>
      ${bankCount ? `<span>Opsi Bank <strong>${esc(bankCount)} rekening</strong></span>` : ''}
    </div>
    <div class="action-row">
      ${button(cashEnabled ? 'Pilih Merchant & Deposit' : 'Lihat Detail & Kontak', `dash-merchant-select:${esc(m.id)}`, 'primary compact', cashEnabled ? 'arrow-down-left' : 'chevron-right')}
    </div>
  </article>`
}

function merchantAdPanel(snapshot) {
  const { actor } = snapshot
  const hasAd = !!actor.merchantAdCreated || !!actor.advertised || !!actor.bio?.trim()
  const depoFee = actor.depositFeeBps ? `${(actor.depositFeeBps / 100).toLocaleString('id-ID')}%` : 'Tanpa potongan'
  const wdFee = actor.withdrawalFeeBps ? `${(actor.withdrawalFeeBps / 100).toLocaleString('id-ID')}%` : 'Tanpa potongan'
  const actorBanks = normalizeClientBanks(actor.banks, actor.bank)
  const statusBadge = actor.advertised
    ? badge('Ditampilkan', 'completed')
    : hasAd
      ? badge('Disembunyikan', 'pending')
      : badge('Belum Ada Iklan')
  const details = hasAd
    ? `<div class="merchant-card">
        <div class="merchant-card-head">
          <div>
            <strong>${esc(actor.name)}</strong>
            <p>${esc(actor.bio || 'Merchant resmi JokiHub untuk deposit dan penarikan.')}</p>
          </div>
          ${statusBadge}
        </div>
        <div class="merchant-saldo-bar">
          <span>${icon('wallet')} Saldo Merchant Tersedia</span>
          <strong>${rupiah(actor.available || 0)}</strong>
        </div>
        <div class="merchant-meta">
          <span>Potongan Deposit <strong>${esc(depoFee)}</strong></span>
          <span>Potongan WD <strong>${esc(wdFee)}</strong></span>
          <span>Min. Deposit <strong>${rupiah(actor.merchantMinDeposit || 10000)}</strong></span>
          <span>Min. WD <strong>${rupiah(actor.merchantMinWithdrawal || 10000)}</strong></span>
          <span>Opsi Bank <strong>${esc(actorBanks.length)}/${MAX_BANK_OPTIONS} rekening</strong></span>
        </div>
        ${actorBanks.length ? `<div class="merchant-banks-preview"><strong>Rekening Penerima</strong>${bankListHtml(actorBanks)}</div>` : ''}
        <div class="action-row">
          ${actor.advertised
            ? button('Sembunyikan Iklan', 'dash-merchant-ad:hide', 'secondary compact')
            : button('Tampilkan Iklan', 'dash-merchant-ad:show', 'primary compact')}
          ${button('Edit Iklan', 'dash-merchant-ad:edit', 'secondary compact')}
          ${button('Hapus Iklan', 'dash-merchant-ad:delete', 'danger compact')}
        </div>
      </div>`
    : `<div class="empty-section">${icon('wallet')}<strong>Belum ada iklan merchant</strong><p>Pasang iklan merchant agar pemain dan penjoki dapat melakukan deposit dan penarikan melalui Anda.</p><div class="action-row">${button('Pasang Iklan Merchant', 'dash-merchant-ad:edit', 'primary compact', 'plus')}</div></div>`
  return panel('Iklan Merchant', `${notice('Iklan merchant otomatis disembunyikan apabila akun tidak aktif maksimal 7 hari.')}${details}`)
}

function wallet(snapshot) {
  const { actor, info, deals, merchants } = snapshot
  if (isStaff(actor)) return panel('Transfer merchant dan pengguna', transactionList(deals.filter(item => item.kind !== 'order'), 'dompet', true), 'Merchant mengajukan top-up atau penarikan kepada admin. Hanya admin yang dapat menyetujui perpindahan dana merchant.')
  const merchant = actor.role === 'merchant'
  const verified = actor.kyc === 'approved'
  const merchantSection = !merchant
    ? `<div id="merchant-directory">${panel('Daftar Merchant', merchants.length ? `<div class="merchant-grid">${merchants.map(m => merchantCardHtml(m, info.cashEnabled)).join('')}</div>` : boxEmpty('Belum ada merchant terdaftar', 'Daftar merchant yang aktif dan terverifikasi akan muncul di sini.', 'users'), 'Klik salah satu merchant untuk melihat kontak yang bisa dihubungi, memilih rekening bank tujuan, dan mengisi nominal deposit.')}</div>`
    : merchantAdPanel(snapshot)
  return `<div class="wallet-banner"><div><h2>${rupiah(actor.available)}</h2><p>${rupiah(actor.held)} sedang ditahan</p></div><div class="action-row">${info.cashEnabled && (!merchant || verified) ? button('Deposit', merchant ? 'dash-deposit' : 'dash-go-merchants', 'primary', 'arrow-down-left') : ''}${info.cashEnabled && verified ? button('Penarikan', 'dash-withdrawal', 'secondary', 'arrow-up-right') : ''}</div></div>
    ${!info.cashEnabled ? notice('Transfer bank belum diaktifkan oleh admin.') : ''}${!verified ? notice(`${merchant ? 'Merchant wajib memverifikasi identitas untuk deposit dan penarikan.' : 'Verifikasi identitas tidak wajib untuk menjadi penjoki, tetapi wajib sebelum mengajukan penarikan saldo.'} <a href="/dashboard/verifikasi" data-link>Buka verifikasi</a>.`) : ''}
    ${merchantSection}
    ${panel(merchant ? 'Riwayat transfer dan permintaan merchant' : 'Riwayat dompet', transactionList(deals.filter(item => item.kind !== 'order'), 'dompet'), merchant ? 'Permintaan saldo merchant diproses oleh admin. Permintaan pemain yang masuk dapat ditinjau di daftar ini.' : 'Deposit dan penarikan diproses melalui merchant yang terdaftar.')}`
}

function chatMessages(deal, actor) {
  return deal.thread.length ? deal.thread.map(message => `<div class="chat-message ${message.authorId === actor.id ? 'mine' : ''}"><small>${esc(message.author)} · ${date(message.created)}</small><p>${esc(message.body)}</p></div>`).join('') : '<p>Belum ada pesan.</p>'
}

function dealView(state) {
  const { deal } = state
  const actor = state.snapshot.actor
  const isDepositActiveUnpaid = deal.kind === 'deposit' && deal.status === 'active' && !deal.proof
  const openTransfer = deal.canPay
    ? notice(isDepositActiveUnpaid
      ? 'Rekening tujuan dan kontak merchant sudah aktif. Silakan transfer sesuai nominal, lalu klik Upload Bukti Transfer di bawah agar merchant dapat memeriksa dan menekan Konfirmasi Selesai.'
      : 'Periksa nominal dan rekening tujuan. Transfer dilakukan di luar situs. Jangan mentransfer ulang jika transaksi bank sudah berhasil; unggah foto bukti transfer.')
    : ''
  const showExpiryBanner = deal.expiresAt && (deal.status === 'pending' || isDepositActiveUnpaid)
  const pendingCountdown = showExpiryBanner
    ? `<div class="callout countdown-callout">${icon('clock')}<span>${isDepositActiveUnpaid
      ? `Batas waktu upload bukti transfer: <strong class="countdown-badge" data-expires="${esc(deal.expiresAt)}">${formatCountdown(new Date(deal.expiresAt).getTime() - Date.now())}</strong> — jika belum mengirim bukti sebelum waktu habis, deposit batal otomatis.`
      : `Batas waktu konfirmasi: <strong class="countdown-badge" data-expires="${esc(deal.expiresAt)}">${formatCountdown(new Date(deal.expiresAt).getTime() - Date.now())}</strong> — jika tidak diproses/dikonfirmasi dalam 15 menit, transaksi batal otomatis.`}</span></div>`
    : ''
  const workMs = deal.kind === 'order' && deal.status === 'active' && deal.workDeadline ? new Date(deal.workDeadline).getTime() - Date.now() : null
  const workCountdown = workMs != null ? `<div class="callout countdown-callout">${icon('clock')}<span>Sisa waktu pengerjaan joki: <strong class="deadline-badge ${workMs <= 0 ? 'overdue' : ''}" data-deadline="${esc(deal.workDeadline)}">${workMs > 0 ? formatWorkCountdown(workMs) : 'Melewati estimasi'}</strong></span></div>` : ''
  const isCustomerCash = deal.kind === 'deposit' || deal.kind === 'withdrawal'
  const cashFeeMeta = isCustomerCash && deal.fee ? `<span>Potongan merchant <strong>${rupiah(deal.fee)}</strong></span><span>${deal.kind === 'deposit' ? 'Saldo diterima' : 'Nominal ditransfer'} <strong>${rupiah(deal.amount - deal.fee)}</strong></span>` : ''
  const boosterAcceptedCount = deal.kind === 'order' && deal.status === 'pending' && deal.actions.includes('accept')
    ? state.snapshot.deals.filter(d => d.kind === 'order' && d.direction === 'in' && ['active', 'confirmation', 'disputed'].includes(d.status)).length
    : 0
  const boosterAtLimit = boosterAcceptedCount >= 5
  const boosterLimitNotice = boosterAtLimit ? notice('Anda sudah menangani maksimal 5 pesanan aktif. Selesaikan pesanan yang berjalan sebelum menerima pesanan baru.') : ''
  const merchantAdminContact = (deal.kind === 'merchant_deposit' || deal.kind === 'merchant_withdrawal') && deal.adminContact && !isStaff(actor)
    ? adminContactBox(deal.adminContact, deal.kind === 'merchant_deposit')
    : ''
  const customerMerchantContact = deal.kind === 'deposit' && deal.merchantContact && !isStaff(actor)
    ? merchantDepositContactBox(deal.merchantContact)
    : ''
  const transferBankContent = bankListHtml(deal.banks, deal.bank)
  return `${dashLink(deal.kind === 'order' ? 'pesanan' : 'dompet', 'Kembali ke daftar', 'chevron-left')}
    <section class="dash-panel"><div class="deal-heading"><div><div class="eyebrow">${esc(kindLabels[deal.kind])} · ${esc(deal.id.slice(0, 8))}</div><h3>${esc(deal.title)}</h3></div>${badge(statusLabels[deal.status], deal.status)}</div><div class="deal-meta"><span>Nilai transaksi <strong>${rupiah(deal.amount)}</strong></span>${deal.kind === 'order' && deal.durationHours ? `<span>Estimasi pengerjaan <strong>${esc(formatDuration(deal.durationHours))}</strong></span>` : ''}${deal.kind === 'order' && deal.fee ? `<span>Biaya platform <strong>${rupiah(deal.fee)}</strong></span>` : ''}${cashFeeMeta}${deal.proofReviewedAt ? `<span>Bukti diperiksa <strong>${date(deal.proofReviewedAt)}</strong></span>` : ''}</div>${pendingCountdown}${workCountdown}${boosterLimitNotice}${deal.detail ? `<p class="preserve-text">${esc(deal.detail)}</p>` : ''}${openTransfer}${transferBankContent || deal.accountHolderName ? `<dl class="transfer-info">${transferBankContent ? `<dt>Rekening tujuan</dt><dd>${transferBankContent}</dd>` : ''}${deal.accountHolderName ? `<dt>Nama pemilik rekening ${deal.kind === 'merchant_deposit' ? 'asal' : 'tujuan'} (KTP terverifikasi)</dt><dd>${esc(deal.accountHolderName)}</dd>` : ''}${transferBankContent ? `<dt>Kontak pengaju</dt><dd>${esc(deal.phone)}</dd>` : ''}${deal.bankReference ? `<dt>Referensi bank</dt><dd>${esc(deal.bankReference)}</dd>` : ''}</dl>` : ''}${customerMerchantContact}${merchantAdminContact}${deal.proof ? `<a class="btn secondary" href="/api/transactions/${esc(deal.id)}/proof" target="_blank" rel="noopener noreferrer">${icon('external')} Lihat Bukti Pembayaran</a>` : ''}<div class="action-row">${deal.actions.map(action => button(actionLabels[action], `dash-action:${action}`, ['cancel', 'dispute', 'refund'].includes(action) ? 'danger' : 'primary', action === 'review' ? 'star' : action === 'proof' ? 'arrow-up-right' : '')).join('')}</div>${deal.review ? `<div class="callout">${icon('star')}<span>${esc(deal.review.rating)} / 5 · ${esc(deal.review.body)}</span></div>` : ''}</section>
    ${panel('Chat & Catatan Transaksi', `${deal.thread.length >= 150 ? button('Muat Pesan Lebih Lama', 'dash-older', 'secondary') : ''}<div class="chat-thread" id="thread">${chatMessages(deal, actor)}</div>${deal.canSend ? form('chat', field('Pesan', textarea('body', '', 'Tulis pesan tanpa kata sandi atau kode OTP.')), 'Kirim Pesan') : ''}`)}`
}

function formatRoleWait(ms) {
  const mins = Math.max(1, Math.ceil(ms / 60000))
  const days = Math.floor(mins / 1440)
  const hours = Math.floor((mins % 1440) / 60)
  const remMins = mins % 60
  if (days > 0) return hours > 0 ? `${days} hari ${hours} jam` : `${days} hari`
  if (hours > 0) return remMins > 0 ? `${hours} jam ${remMins} menit` : `${hours} jam`
  return `${mins} menit`
}

function profile(snapshot) {
  const { actor, info } = snapshot
  const cooldownDays = Number(info.roleSwitchDays ?? 1)
  const lastSwitchMs = actor.roleUpdatedAt ? new Date(actor.roleUpdatedAt).getTime() : 0
  const remainingMs = cooldownDays > 0 && lastSwitchMs ? Math.max(0, lastSwitchMs + cooldownDays * 86400000 - Date.now()) : 0
  const roleLocked = remainingMs > 0
  const roleNote = roleLocked
    ? `Peran dapat diubah lagi dalam ${formatRoleWait(remainingMs)} (durasi minimal ${cooldownDays} hari diatur admin).`
    : cooldownDays > 0
      ? `Verifikasi identitas tidak wajib untuk Penjoki; Merchant dan semua penarikan tetap wajib terverifikasi. Kamu dapat mengubah peran antara Pemain, Penjoki, atau Merchant. Durasi minimal antar pergantian: ${cooldownDays} hari (selama tidak ada transaksi aktif).`
      : 'Verifikasi identitas tidak wajib untuk Penjoki; Merchant dan semua penarikan tetap wajib terverifikasi. Kamu dapat mengubah peran antara Pemain, Penjoki, atau Merchant kapan saja selama tidak ada transaksi aktif.'
  const roleSelectHtml = select('role', [['user', 'Pemain'], ['booster', 'Penjoki'], ['merchant', 'Merchant']], actor.role)
  const rolePick = !isStaff(actor) ? field('Peran marketplace', roleLocked ? roleSelectHtml.replace('<select ', '<select disabled ') : roleSelectHtml, roleNote) : ''
  const boosterRoleNotice = !isStaff(actor) && actor.boosterSignupBonusEligible && info.boosterSignupBonus?.active
    ? promoNotice(`Promo pendaftaran Penjoki: pilih peran Penjoki dan simpan profil untuk mendapat bonus ${rupiah(info.boosterSignupBonus.amount)}. Tidak perlu verifikasi identitas; promo dapat diterima selain bonus member.`)
    : !isStaff(actor) && actor.boosterSignupBonusPaid && actor.boosterSignupBonusAmount > 0
      ? promoNotice(`Bonus pendaftaran penjoki sebesar ${rupiah(actor.boosterSignupBonusAmount)} telah masuk ke saldo Anda.`)
      : ''
  const contacts = `${field('No. HP (Wajib)', input('phone', { value: actor.phone, type: 'tel', length: 24, required: true, placeholder: 'Contoh: 081234567890' }), 'Wajib diisi. Ditampilkan otomatis di profil dan semua iklan Anda.')}${field('WhatsApp (Wajib)', input('whatsapp', { value: actor.whatsapp, type: 'tel', length: 24, required: true, placeholder: 'Contoh: 081234567890' }), 'Wajib diisi agar pembeli atau pengguna dapat langsung menghubungi Anda.')}${field('Telegram (Opsional)', input('telegram', { value: actor.telegram ? `@${actor.telegram}` : '', length: 64, required: false, placeholder: 'Contoh: @username_telegram' }))}`
  const socialFields = actor.role === 'admin' ? `<div class="admin-contact-box"><div class="merchant-card-head"><div><strong>Tautan Media Sosial Footer</strong><p>Tautan ini ditampilkan di footer situs. Kosongkan platform yang tidak digunakan.</p></div></div>${field('Facebook', input('socialFacebook', { value: info.socialFacebook || '', type: 'url', length: 255, required: false, placeholder: 'https://facebook.com/namahalaman' }))}${field('YouTube', input('socialYoutube', { value: info.socialYoutube || '', type: 'url', length: 255, required: false, placeholder: 'https://youtube.com/@namachannel' }))}${field('X', input('socialX', { value: info.socialX || '', type: 'url', length: 255, required: false, placeholder: 'https://x.com/namakun' }))}${field('TikTok', input('socialTiktok', { value: info.socialTiktok || '', type: 'url', length: 255, required: false, placeholder: 'https://tiktok.com/@namakun' }))}${field('Telegram', input('socialTelegram', { value: info.socialTelegram || '', type: 'url', length: 255, required: false, placeholder: 'https://t.me/namagrup' }))}</div>` : ''
  const actorBanks = normalizeClientBanks(actor.banks, actor.bank)
  const bankSection = bankEditorHtml('banks', actorBanks, 'Informasi Rekening Bank (Maks. 5)', 'Simpan hingga 5 rekening untuk menerima deposit atau penarikan saldo.')
  const businessFields = `${field('Potongan Deposit (%)', input('depositFeePct', { value: (actor.depositFeeBps || 0) / 100, type: 'number', min: 0, max: 50, step: '0.01', required: false }), 'Contoh: 1 berarti depo Rp10.000 menjadi saldo Rp9.900.')}${field('Potongan Penarikan / WD (%)', input('withdrawalFeePct', { value: (actor.withdrawalFeeBps || 0) / 100, type: 'number', min: 0, max: 50, step: '0.01', required: false }), 'Contoh: 2 berarti WD Rp10.000 ditransfer Rp9.800.')}${field('Minimal Deposit dari Pemain (Rp)', input('merchantMinDeposit', { value: actor.merchantMinDeposit || 10000, type: 'number', min: 10000, max: 100000000, step: '1', required: false }), 'Pemain tidak dapat membuat deposit di bawah nominal ini.')}${field('Minimal Penarikan / WD Pemain (Rp)', input('merchantMinWithdrawal', { value: actor.merchantMinWithdrawal || 10000, type: 'number', min: 10000, max: 100000000, step: '1', required: false }), 'Pemain tidak dapat membuat penarikan di bawah nominal ini.')}${checkbox('advertised', 'Tampilkan iklan merchant pada daftar deposit dan penarikan', actor.advertised)}`
  const business = !isStaff(actor) ? `<div class="dash-stack merchant-role-fields" ${actor.role === 'merchant' ? '' : 'hidden'}>${businessFields}</div>` : ''
  const verification = !isStaff(actor) ? panel('Verifikasi Identitas', `<div class="action-row">${badge(kycLabels[actor.kyc], actor.kyc === 'approved' ? 'completed' : actor.kyc === 'rejected' ? 'cancelled' : 'pending')}${dashLink('verifikasi', 'Buka Verifikasi', 'shield')}</div>`) : ''
  return `${panel('Pengaturan Profil', form('profile', `${rolePick}${boosterRoleNotice}${field('Nama panggilan', input('name', { value: actor.name, length: 65 }), actor.admin ? 'Admin tidak dibatasi. Pengguna dapat mengubah nama panggilan satu kali setiap 30 hari.' : 'Nama panggilan dapat diubah satu kali setiap 30 hari.')}${field('URL profil', input('slug', { value: actor.slug, length: 45 }), 'Format publik penjoki: /joki/nama-kamu')}${field(actor.role === 'merchant' ? 'Deskripsi iklan' : 'Bio', textarea('bio', actor.bio, 'Ceritakan tentang dirimu.', false))}${contacts}${socialFields}${bankSection}${business}`, 'Simpan Profil'))}${verification}${accountSecurityPanel()}${actor.role === 'booster' ? `<a class="btn secondary" href="/joki/${esc(actor.slug)}" data-link>${icon('external')} Lihat Profil Publik</a>` : ''}`
}

function accountSecurityPanel() {
  const passwordForm = form('account-password', `${field('Kata sandi saat ini', input('currentPassword', { type: 'password', length: 128, required: true, extra: 'autocomplete="current-password"' }))}${field('Kata sandi baru', input('newPassword', { type: 'password', length: 128, required: true, placeholder: 'Minimal 8 karakter', extra: 'minlength="8" autocomplete="new-password"' }))}`, 'Ubah Kata Sandi')
  const emailForm = form('account-email', field('Email baru', input('newEmail', { type: 'email', length: 254, required: true, placeholder: 'nama@email.com', extra: 'autocomplete="email"' }), 'Tautan verifikasi dikirim ke email baru. Email berubah setelah tautan diklik.'), 'Ubah Email')
  return panel('Keamanan Akun', `${passwordForm}${emailForm}`, 'Kata sandi dan email dapat diubah satu kali setiap 7 hari. Perubahan kata sandi melalui tautan reset juga mengikuti batas ini; tautan reset dapat diminta maksimal 3 kali per hari. Mengganti kata sandi juga mengakhiri sesi di perangkat lain.')
}

const verificationRoleLabels = { user: 'Pemain', booster: 'Penjoki', merchant: 'Merchant' }

function verificationQueuePanel(requests, preview = false) {
  const visible = preview ? requests.slice(0, 5) : requests
  const body = requests.length
    ? `<div class="transaction-list">${visible.map(item => `<div class="transaction-row"><span class="feature-icon">${icon('shield')}</span><div class="row-main"><strong>${esc(item.fullName || item.name)}</strong><small>${esc(verificationRoleLabels[item.role])} · ${esc(item.postalCode || 'Kode pos belum ada')} · ${date(item.submitted)}</small></div>${button('Periksa Dokumen', `dash-identity:${esc(item.id)}`, 'secondary', 'shield')}</div>`).join('')}</div>${preview && requests.length > visible.length ? `<div style="margin-top:10px;text-align:right"><a href="/dashboard/verifikasi" data-link class="link-btn">Lihat semua antrean (${requests.length}) ${icon('arrow-right')}</a></div>` : ''}`
    : boxEmpty('Tidak ada pengajuan', 'Dokumen yang baru dikirim akan muncul di sini.', 'shield')
  return panel('Antrean Verifikasi Identitas', body, 'Periksa foto identitas sebelum mengambil keputusan. Jangan menyalin atau membagikan dokumen.')
}

function verificationView({ actor, verification, info }) {
  if (actor.role === 'admin') return verificationQueuePanel(verification.requests)
  const canUpload = ['unverified', 'rejected'].includes(actor.kyc)
  const statusText = { unverified: 'Isi data sesuai identitas lalu unggah foto KTP atau identitas resmi.', pending: 'Dokumen sudah diterima. Hasil pemeriksaan akan muncul di halaman ini.', approved: 'Identitas kamu sudah disetujui.', rejected: 'Unggah foto baru setelah memperbaiki masalah pada dokumen sebelumnya.' }
  const memberBonusBanner = actor.signupBonusEligible && info.signupBonus?.active
    ? promoNotice(`<strong>Promo Member Baru Aktif!</strong> Lengkapi dan simpan profil untuk menerima bonus saldo <strong>${rupiah(info.signupBonus.amount)}</strong>. Verifikasi identitas tidak diperlukan (berlaku ${esc(formatPromoDate(info.signupBonus.startDate))} – ${esc(formatPromoDate(info.signupBonus.endDate))}).`)
    : actor.signupBonusPaid && actor.signupBonusAmount > 0
      ? promoNotice(`Bonus pendaftaran member baru sebesar <strong>${rupiah(actor.signupBonusAmount)}</strong> telah masuk ke saldo Anda.`)
      : ''
  const boosterBonusBanner = actor.boosterSignupBonusEligible && info.boosterSignupBonus?.active
    ? promoNotice(`<strong>Promo Pendaftaran Penjoki Aktif!</strong> Pilih peran Penjoki dan simpan profil untuk menerima bonus saldo <strong>${rupiah(info.boosterSignupBonus.amount)}</strong>. Verifikasi identitas tidak diperlukan (berlaku ${esc(formatPromoDate(info.boosterSignupBonus.startDate))} – ${esc(formatPromoDate(info.boosterSignupBonus.endDate))}).`)
    : actor.boosterSignupBonusPaid && actor.boosterSignupBonusAmount > 0
      ? promoNotice(`Bonus pendaftaran penjoki sebesar <strong>${rupiah(actor.boosterSignupBonusAmount)}</strong> telah masuk ke saldo Anda.`)
      : ''
  const bonusBanner = `${memberBonusBanner}${boosterBonusBanner}`
  const identity = verification.identity || {}
  const canEditFullName = !!identity.allowNameChange
  const nameLocked = !!identity.fullName && !canEditFullName
  const identityForm = `${field('Nama lengkap sesuai identitas', input('fullName', { value: identity.fullName || '', length: 100, extra: nameLocked ? 'readonly aria-readonly="true"' : '' }), nameLocked ? 'Nama ini disimpan dari pengajuan pertama dan tidak dapat diubah.' : canEditFullName ? 'Admin meminta pembaruan identitas. Periksa dan perbarui data sesuai dokumen terbaru.' : 'Nama ini akan dikunci setelah pengajuan verifikasi pertama.')}${field('Alamat lengkap', textarea('address', identity.address || '', 'Jalan, nomor, kelurahan, kecamatan, kota/kabupaten'))}${field('Kode pos', input('postalCode', { value: identity.postalCode || '', type: 'text', length: 5 }))}${field('NIK', input('nik', { value: identity.nik || '', type: 'text', length: 16 }))}${field('Foto KTP atau identitas resmi', '<input name="document" type="file" accept="image/jpeg,image/png" required>', 'JPEG atau PNG, maksimal 3 MB. Pastikan tulisan terbaca dan foto tidak terpotong.')}`
  if (canUpload) return panel('Verifikasi Identitas', `${bonusBanner}<div class="action-row">${badge(kycLabels[actor.kyc], actor.kyc === 'rejected' ? 'cancelled' : 'pending')}</div><p>${statusText[actor.kyc]}</p>${actor.kyc === 'rejected' && verification.reason ? notice(`<strong>Alasan penolakan:</strong> ${esc(verification.reason)}`) : ''}${form('identity', identityForm, actor.kyc === 'rejected' ? 'Unggah Ulang Dokumen' : 'Kirim untuk Verifikasi')}`, 'Isi data sesuai identitas sebelum mengunggah dokumen. Data disimpan secara privat dan hanya dapat dilihat oleh kamu dan admin yang berwenang.')
  return panel('Verifikasi Identitas', `${bonusBanner}<div class="action-row">${badge(kycLabels[actor.kyc], actor.kyc === 'approved' ? 'completed' : actor.kyc === 'rejected' ? 'cancelled' : 'pending')}${verification.hasDocument ? button('Lihat Dokumen Saya', `dash-identity:${esc(actor.id)}`, 'secondary', 'shield') : ''}</div><p>${statusText[actor.kyc]}</p>${actor.kyc === 'rejected' && verification.reason ? notice(`<strong>Alasan penolakan:</strong> ${esc(verification.reason)}`) : ''}${canUpload ? form('identity', field('Foto KTP atau identitas resmi', '<input name="document" type="file" accept="image/jpeg,image/png" required>', 'JPEG atau PNG, maksimal 3 MB. Pastikan tulisan terbaca dan foto tidak terpotong.'), actor.kyc === 'rejected' ? 'Unggah Ulang Dokumen' : 'Kirim untuk Verifikasi') : ''}`, 'Dokumen disimpan secara privat dan hanya dapat dilihat oleh kamu dan admin yang berwenang.')
}

function listingView(snapshot) {
  const { actor, info, ownListings } = snapshot
  const jokiListings = ownListings.filter(item => item.listingType !== 'other')
  const adPromo = info.adPromo
  const nowMs = Date.now()
  return panel('Kelola Jasa Joki', `${notice('Iklan jasa joki otomatis disembunyikan apabila akun tidak aktif maksimal 7 hari.')}${button('Pasang Jasa Joki', 'dash-listing-new:joki', 'primary', 'plus')}<div class="transaction-list">${jokiListings.length ? jokiListings.map(item => {
    const isPromoted = !!item.promotedUntil && new Date(item.promotedUntil).getTime() > nowMs
    const canPromote = !!adPromo?.available && (actor.role !== 'merchant' || actor.kyc === 'approved') && item.active
    return `<div class="transaction-row listing-row"><span class="feature-icon">${icon('gamepad')}</span><div class="row-main"><strong>${esc(item.title)}</strong><small>${esc(games.find(game => game.id === item.game)?.name || item.game)} · ${rupiah(item.price)} · ${esc(formatDuration(item.durationHours || 24))}${isPromoted ? ` · Promosi aktif s/d ${esc(date(item.promotedUntil))}` : ''}</small></div>${isPromoted ? badge('Dipromosikan', 'promoted') : ''}${badge(item.active ? 'Ditampilkan' : 'Disembunyikan', item.active ? 'completed' : 'pending')}<div class="listing-actions">${canPromote ? button(isPromoted ? 'Perpanjang Promosi' : 'Promosikan', `dash-listing-promote:${esc(item.id)}`, isPromoted ? 'secondary compact' : 'primary compact', 'sparkles') : ''}${item.active ? button('Sembunyikan', `dash-listing-hide:${esc(item.id)}`, 'secondary compact') : button('Tampilkan', `dash-listing-show:${esc(item.id)}`, 'primary compact')}${button('Edit', `dash-listing:${esc(item.id)}`, 'secondary compact')}${button('Hapus', `dash-listing-delete:${esc(item.id)}`, 'danger compact')}</div></div>`
  }).join('') : boxEmpty('Belum ada jasa joki', 'Pasang listing pertamamu untuk mulai menjual jasa push rank atau coaching.', 'gamepad')}</div>`)
}

function otherListingView(snapshot) {
  const { actor, info, ownListings } = snapshot
  const otherListings = ownListings.filter(item => item.listingType === 'other')
  const adPromo = info.adPromo
  const nowMs = Date.now()
  const promoBanner = adPromo?.available
    ? promoNotice(`<strong>Promosi Jasa Lain:</strong> Tampilkan Jasa Lain Anda di <strong>urutan teratas</strong> halaman Jasa Lain! Biaya <strong>${rupiah(adPromo.price)}</strong> untuk durasi <strong>${esc(formatPromoDuration(adPromo.durationHours))}</strong>.`)
    : notice('Fitur promosi iklan urutan teratas belum diaktifkan oleh admin.')
  return panel('Kelola Jasa Lain (Penjoki & Merchant)', `${promoBanner}${notice('Layanan Jasa Lain tampil di halaman khusus Jasa Lain (/jasa-lain), terpisah dari Layanan Joki, dan dapat diisi Penjoki tanpa KYC wajib atau Merchant terverifikasi. Iklan otomatis disembunyikan jika akun tidak aktif 7 hari.')}<div class="action-row">${actor.role === 'merchant' && actor.kyc !== 'approved' ? notice('Merchant wajib menyelesaikan verifikasi identitas sebelum memasang Jasa Lain.') : button('Pasang Jasa Lain', 'dash-listing-new:other', 'primary', 'plus')}<a href="/jasa-lain" data-link class="btn secondary">${icon('external')} Lihat Halaman Jasa Lain</a></div><div class="transaction-list">${otherListings.length ? otherListings.map(item => {
    const isPromoted = !!item.promotedUntil && new Date(item.promotedUntil).getTime() > nowMs
    const canPromote = !!adPromo?.available && (actor.role !== 'merchant' || actor.kyc === 'approved') && item.active
    return `<div class="transaction-row listing-row"><span class="feature-icon">${icon('briefcase')}</span><div class="row-main"><strong>${esc(item.title)}</strong><small>${esc(item.category)} · ${rupiah(item.price)} · ${esc(formatDuration(item.durationHours || 24))}${item.hasBanner ? ' · Banner Pribadi' : ''}${isPromoted ? ` · Promosi aktif s/d ${esc(date(item.promotedUntil))}` : ''}</small></div>${isPromoted ? badge('Dipromosikan', 'promoted') : ''}${badge(item.active ? 'Ditampilkan' : 'Disembunyikan', item.active ? 'completed' : 'pending')}<div class="listing-actions">${canPromote ? button(isPromoted ? 'Perpanjang Promosi' : 'Promosikan', `dash-listing-promote:${esc(item.id)}`, isPromoted ? 'secondary compact' : 'primary compact', 'sparkles') : ''}${item.active ? button('Sembunyikan', `dash-listing-hide:${esc(item.id)}`, 'secondary compact') : button('Tampilkan', `dash-listing-show:${esc(item.id)}`, 'primary compact')}${button('Edit', `dash-listing:${esc(item.id)}`, 'secondary compact')}${button('Hapus', `dash-listing-delete:${esc(item.id)}`, 'danger compact')}</div></div>`
  }).join('') : boxEmpty('Belum ada Jasa Lain', 'Penjoki dan Merchant dapat menawarkan desain, editing, top up, atau jasa digital di sini.', 'briefcase')}</div>`)
}

function referralView(snapshot) {
  const customDomain = getCustomDomain() || snapshot.info?.customDomain || ''
  const baseOrigin = customDomain ? `https://${customDomain}` : location.origin
  const invite = `${baseOrigin}/?ref=${snapshot.actor.referralCode}`
  const count = snapshot.referralCount ?? (snapshot.invitedUsers?.length || 0)
  return `${panel('Undang Teman', `<div class="stats-grid referral-stats"><div class="stat-tile"><small>Total komisi tercatat</small><strong>${rupiah(snapshot.referrals)}</strong></div><div class="stat-tile"><small>Jumlah referral</small><strong>${esc(count)} orang</strong></div><div class="stat-tile"><small>Kode referral saya</small><strong>${esc(snapshot.actor.referralCode)}</strong></div></div><p>Pemain, penjoki, dan merchant sama-sama dapat membagikan tautan referral. Komisi ${(snapshot.info.referralBps / 100).toLocaleString('id-ID')}% dihitung dari pesanan jasa yang diselesaikan oleh teman undangan. Deposit dan penarikan tidak menghasilkan komisi.</p><div class="invite-link"><input readonly value="${esc(invite)}" aria-label="Tautan referral">${button('Salin Tautan', 'dash-copy', 'primary', 'gift')}</div>`)}
    ${invitedUsersPanel(snapshot)}
    ${topReferrersPanel(snapshot)}`
}

function ticketView(snapshot) {
  const staff = isStaff(snapshot.actor)
  return `${!staff ? panel('Buat Tiket Bantuan', form('ticket', `${field('Subjek', input('subject', { length: 100 }))}${field('Apa yang terjadi?', textarea('body'))}`, 'Kirim Tiket')) : ''}${panel(staff ? 'Antrean Bantuan' : 'Tiket Saya', snapshot.help.length ? `<div class="dash-stack">${snapshot.help.map(ticket => `<article class="ticket-card"><div class="deal-heading"><strong>${esc(ticket.subject)}</strong>${badge(ticket.closed ? 'Ditutup' : 'Terbuka', ticket.closed ? 'completed' : 'pending')}</div><p>${esc(ticket.body)}</p>${ticket.reply ? `<p><b>Balasan staf:</b> ${esc(ticket.reply)}</p>` : ''}<small>${date(ticket.created)}</small>${staff ? button('Balas', `dash-ticket:${ticket.id}`) : ''}</article>`).join('')}</div>` : boxEmpty('Belum ada tiket', 'Tiket bantuan akan muncul di sini.', 'ticket'))}`
}

function accountsView(snapshot, state) {
  const groupKey = accountGroupKey(state.entry)
  const group = accountGroups[groupKey]
  const people = state.accountList || []
  const rows = people.map(person => {
    const document = person.hasDocument ? button('Lihat Dokumen', `dash-identity:${esc(person.id)}`, 'secondary', 'shield') : ''
    const canRequestUpdate = person.kyc === 'approved' && person.hasDocument
    const protectedAccount = person.isAdmin === true || person.role === 'admin'
    const isSelf = person.id === snapshot.actor.id
    const actions = protectedAccount || isSelf
      ? ''
      : `${person.role === 'assistant' ? button('Cabut Peran', `dash-remove:${person.id}`) : ''}${canRequestUpdate ? button('Minta Update Identitas', `dash-identity-update:${person.id}`, 'secondary', 'shield') : ''}${button('Hapus Akun', `dash-delete:${person.id}`, 'danger', 'trash')}`
    return `<div class="transaction-row"><div class="row-main"><strong>${esc(person.name)}</strong><small>${esc(person.email)} · ${protectedAccount ? 'Admin' : esc(person.role)} · ${esc(kycLabels[person.kyc] || person.kyc)}</small></div>${badge('Aktif', 'completed')}${document}${actions}</div>`
  }).join('')
  const search = form('account-search', field('Cari nama atau email', input('query', { type: 'search', value: state.accountSearchQuery || '', length: 100, required: false, placeholder: 'Awalan nama atau email' }), 'Cari awalan nama atau email; maksimal 50 hasil.'), 'Cari Akun', 'autocomplete="off"')
  const accountList = rows || boxEmpty(state.accountSearchQuery ? 'Akun tidak ditemukan' : `Belum ada akun ${group.label}`, state.accountSearchQuery ? 'Coba awalan nama atau email yang berbeda pada kelompok ini.' : 'Akun dengan peran ini akan muncul otomatis saat peran akun diubah.', 'users')
  const subnav = `<nav class="dash-nav account-subnav" aria-label="Kelompok akun">${Object.entries(accountGroups).map(([key, item]) => `<a href="/dashboard/akun/${key}" data-link class="${key === groupKey ? 'current' : ''}" ${key === groupKey ? 'aria-current="page"' : ''}>${icon(item.glyph)}${item.label}</a>`).join('')}</nav>`
  const assistantPanel = groupKey === 'assisten'
    ? panel('Tambahkan Asisten', form('assistant', field('Email akun pemain', input('email', { type: 'email', length: 254 }), 'Calon asisten harus sudah mendaftar, mengonfirmasi email, membuka dashboard, dan tidak memiliki saldo atau transaksi aktif.'), 'Jadikan Asisten'))
    : ''
  const adminPanel = groupKey === 'admin'
    ? panel('Pemulihan Akses Admin', notice('Admin dapat melepas suspend akun Admin lain. Admin utama tetap dapat memulihkan akunnya sendiri.'), 'Akun admin tidak dapat disuspend atau dihapus dari menu ini.')
    : ''
  return `${subnav}${assistantPanel}${adminPanel}${panel(`Akun ${group.label}`, `${search}<div class="transaction-list">${accountList}</div>`, `${group.note} Status verifikasi dapat dibuka kembali untuk pembaruan identitas.`)}`
}

function financialView(snapshot) {
  return panel('Rekap Transaksi Selesai', `<a class="btn primary" href="/api/admin/export">${icon('download')} Ekspor CSV</a><div class="transaction-list">${snapshot.financial.length ? snapshot.financial.map(row => `<div class="transaction-row"><div class="row-main"><strong>${esc(kindLabels[row.kind])}</strong><small>${esc(row.total)} transaksi · Komisi ${rupiah(row.commission)} · Biaya bersih ${rupiah(row.fee)}</small></div><strong>${rupiah(row.volume)}</strong></div>`).join('') : boxEmpty('Belum ada data keuangan', 'Rekap dihitung dari transaksi berstatus selesai.', 'chart')}</div>`, 'CSV mengekspor seluruh status transaksi tanpa detail rekening dan kontak.')
}

function promoAdminView(snapshot, state) {
  const { info } = snapshot
  const sb = info.signupBonus || {}
  const bb = info.boosterSignupBonus || {}
  const ap = info.adPromo || {}
  const sbStatusMap = {
    active: ['Promo Aktif', 'completed'],
    scheduled: ['Terjadwal', 'pending'],
    expired: ['Berakhir', 'cancelled'],
    disabled: ['Nonaktif', ''],
  }
  const [sbLabel, sbTone] = sbStatusMap[sb.status] || ['Nonaktif', '']
  const [bbLabel, bbTone] = sbStatusMap[bb.status] || ['Nonaktif', '']
  const apStatus = ap.available ? badge('Aktif', 'completed') : badge('Nonaktif')
  return `${panel('Bonus Pendaftaran Member Baru', `<div class="action-row">${badge(sbLabel, sbTone)}<span class="promo-stat-chip">${icon('users')} ${esc(sb.signupBonusCount || 0)} penerima · Total ${rupiah(sb.signupBonusTotal || 0)}</span></div>
    ${form('promo-bonus', `${checkbox('signupBonusEnabled', 'Aktifkan bonus pendaftaran untuk member baru', !!sb.enabled)}${field('Jumlah bonus (Rp)', input('signupBonusAmount', { type: 'number', min: 0, max: 10000000, step: '1', value: sb.amount || 0 }), 'Minimal Rp1.000 saat bonus diaktifkan. Bonus dikreditkan setelah pengguna melengkapi dan menyimpan profil; KYC tidak diperlukan.')}<div class="date-range-grid">${field('Dari tanggal', input('signupBonusStartDate', { type: 'date', value: sb.startDate || '', required: false }))}${field('Sampai tanggal', input('signupBonusEndDate', { type: 'date', value: sb.endDate || '', required: false }))}</div>${notice('Berlaku 1 kali per akun untuk member baru yang mendaftar dalam periode tanggal di atas (waktu WIB).')}`, 'Simpan Bonus Pendaftaran')}`)}
    ${panel('Bonus Pendaftaran Penjoki', `<div class="action-row">${badge(bbLabel, bbTone)}<span class="promo-stat-chip">${icon('users')} ${esc(bb.boosterSignupBonusCount || 0)} penerima${bb.recipientLimit ? ` / ${esc(bb.recipientLimit)} target` : ' · tanpa batas'} · Total ${rupiah(bb.boosterSignupBonusTotal || 0)}</span></div>
    ${form('promo-booster-bonus', `${checkbox('boosterSignupBonusEnabled', 'Aktifkan bonus pendaftaran untuk penjoki baru', !!bb.enabled)}${field('Jumlah bonus penjoki (Rp)', input('boosterSignupBonusAmount', { type: 'number', min: 0, max: 10000000, step: '1', value: bb.amount || 0 }), 'Minimal Rp1.000 saat bonus diaktifkan. Bonus masuk setelah akun memilih peran Penjoki dan menyimpan profil; KYC tidak diperlukan.')}${field('Target penerima penjoki', input('boosterSignupBonusRecipientLimit', { type: 'number', min: 0, max: 100000, step: '1', value: bb.recipientLimit ?? 0 }), 'Maksimal penerima bonus. Isi 0 untuk tanpa batas; penerima dihitung dari bonus yang sudah diberikan.') }<div class="date-range-grid">${field('Dari tanggal', input('boosterSignupBonusStartDate', { type: 'date', value: bb.startDate || '', required: false }))}${field('Sampai tanggal', input('boosterSignupBonusEndDate', { type: 'date', value: bb.endDate || '', required: false }))}</div>${notice('Berlaku untuk akun yang mendaftar dalam periode ini dan memilih peran Penjoki. Maksimal sekali per akun; bonus ini dapat diterima selain bonus member.')}`, 'Simpan Bonus Penjoki')}`)}
    ${panel('Promosi Iklan Penjoki (Urutan Teratas)',  `<div class="action-row">${apStatus}<span class="promo-stat-chip">${icon('sparkles')} ${esc(ap.count || 0)} promosi dibeli · Pendapatan ${rupiah(ap.revenue || 0)}</span></div>
    ${form('promo-ad', `${checkbox('adPromoEnabled', 'Aktifkan fitur promosi iklan penjoki', !!ap.enabled)}${field('Biaya promosi iklan (Rp)', input('adPromoPrice', { type: 'number', min: 0, max: 100000000, step: '1', value: ap.price ?? 10000 }), 'Dipungut dari saldo tersedia setiap kali mempromosikan atau memperpanjang promosi iklan.')}${field('Durasi / waktu promosi (jam)', input('adPromoDurationHours', { type: 'number', min: 1, max: 720, step: '1', value: ap.durationHours ?? 24 }), 'Contoh: 24 jam = 1 hari, 72 jam = 3 hari, 168 jam = 7 hari (maksimal 720 jam).')}`, 'Simpan Pengaturan Promosi')}`)}`
}

function settingsView(snapshot) {
  const { info } = snapshot
  const platformBanks = normalizeClientBanks(info.banks, info.bank)
  return `${promoNotice('Pengaturan <strong>Bonus Pendaftaran Member Baru</strong>, <strong>Bonus Pendaftaran Penjoki</strong>, dan <strong>Promosi Iklan Penjoki</strong> tersedia di tab <a href="/dashboard/promo" data-link>Promo &amp; Bonus</a>.')}${panel('Kebijakan Marketplace & Domain Pribadi', form('settings', `${field('Biaya admin (%)', input('feeBps', { type: 'number', min: 0, max: 100, step: '0.01', value: info.feeBps / 100 }))}${field('Komisi referral (%)', input('referralBps', { type: 'number', min: 0, max: 100, step: '0.01', value: info.referralBps / 100 }), 'Komisi diambil dari biaya admin dan nilainya tidak boleh melebihi biaya admin.')}${field('Batas minimal deposit merchant (Rp)', input('merchantMinDeposit', { type: 'number', min: 1000, max: 100000000, step: '1', value: info.merchantMinDeposit || 10000 }), 'Nominal minimum yang dapat diajukan merchant saat deposit ke platform.')}${field('Durasi minimal ganti peran (hari)', input('roleSwitchDays', { type: 'number', min: 0, max: 365, step: '1', value: info.roleSwitchDays ?? 1 }), 'Batas waktu tunggu (dalam hari) sebelum pemain, penjoki, atau merchant boleh mengganti perannya lagi. Isi 0 untuk tanpa jeda.')}${field('Teks banner promosi', input('promo', { value: info.promo, length: 180, required: false }))}
    <div class="admin-contact-box">
      <div class="merchant-card-head"><div><strong>${icon('globe')} Domain Pribadi (Custom Domain)</strong><p>Arahkan domain pribadi Anda (mis. <code>jokihub.id</code>) via DNS CNAME ke server deployment lalu simpan di sini. Sistem otomatis memvalidasi CORS/Origin, tautan referral, serta Firebase Auth Domain.</p></div></div>
      ${field('Domain Pribadi (Custom Domain)', input('customDomain', { value: info.customDomain || '', length: 120, required: false, placeholder: 'Contoh: jokihub.id atau app.domainanda.com' }), 'Tanpa https:// atau garis miring.')}
      ${field('Domain Login Google / authDomain (opsional)', input('customAuthDomain', { value: info.customAuthDomain || '', length: 120, required: false, placeholder: 'Kosongkan jika sama dengan Domain Pribadi' }), 'Pastikan domain sudah ditambahkan ke Authorized domains Firebase & Authorized redirect URIs Google Cloud.')}
    </div>
    ${field('Package ID Android Play Store (TWA)', input('androidPackageName', { value: info.androidPackageName || 'id.jokihub.app', length: 120, required: false, placeholder: 'id.jokihub.app' }), 'Dipakai untuk verifikasi Digital Asset Links (/.well-known/assetlinks.json) saat memaketkan aplikasi ke Google Play Store.')}${field('SHA-256 Fingerprint Play Console', textarea('androidSha256', info.androidSha256 || '', 'Contoh: AA:BB:CC:... (pisahkan dengan baris baru jika lebih dari satu)', false), 'Salin SHA-256 certificate fingerprint dari Google Play Console → App Integrity atau keystore rilis agar aplikasi Android berjalan full-screen tanpa address bar.')}${bankEditorHtml('banks', platformBanks, 'Rekening Penerima Platform untuk Merchant (Maks. 5)', 'Ditampilkan saat merchant mengajukan deposit ke admin.')}${field('WhatsApp Admin (untuk merchant)', input('adminWhatsapp', { value: info.adminWhatsapp || '', type: 'tel', length: 24, required: false, placeholder: 'Contoh: 081234567890' }), 'Ditampilkan kepada merchant saat melakukan deposit agar dapat menghubungi admin.')}${field('No. HP / Telepon Admin', input('adminPhone', { value: info.adminPhone || '', type: 'tel', length: 24, required: false, placeholder: 'Contoh: 081234567890' }))}${field('Telegram Admin', input('adminTelegram', { value: info.adminTelegram ? `@${info.adminTelegram}` : '', length: 64, required: false, placeholder: 'Contoh: @admin_jokihub' }))}${field('Email Kontak Admin (opsional)', input('adminEmail', { value: info.adminEmail || '', type: 'email', length: 120, required: false, placeholder: 'Contoh: admin@jokihub.id' }))}${checkbox('cashEnabled', 'Aktifkan transaksi melalui transfer bank', info.cashEnabled)}${checkbox('operationalReady', 'Saya telah meninjau kewajiban operasional dan kepatuhan, rekening, verifikasi identitas manual, serta prosedur rekonsiliasi.')}${notice('Transfer bank dinonaktifkan secara default. Aktifkan hanya setelah alur pembayaran, verifikasi, dan kepatuhan ditinjau.')}`, 'Simpan Pengaturan'))}`
}

function render(state) {
  if (active !== state) return
  const { tab, snapshot, context, deal } = state
  const { actor } = snapshot
  const staff = isStaff(actor)
  const visible = Object.keys(tabs).filter(name => {
    if (name === 'aktivitas') return false
    if (['akun', 'laporan', 'promo', 'pengaturan'].includes(name)) return actor.role === 'admin'
    if (name === 'layanan') return actor.role === 'booster'
    if (name === 'jasa-lain') return ['booster', 'merchant'].includes(actor.role)
    if (name === 'verifikasi') return actor.role !== 'assistant'
    if (name === 'referral') return !staff
    return true
  })
  const ordersView = () => {
    const orderDeals = snapshot.deals.filter(item => item.kind === 'order')
    const buyerActive = actor.activeBuyerOrders ?? orderDeals.filter(d => d.direction === 'out' && !['completed', 'cancelled'].includes(d.status)).length
    const boosterActive = actor.activeBoosterOrders ?? orderDeals.filter(d => d.direction === 'in' && !['completed', 'cancelled'].includes(d.status)).length
    const capNote = staff
      ? ''
      : actor.role === 'booster'
        ? notice(`Kapasitas pesanan aktif penyedia: <strong>${boosterActive}/5</strong>${boosterActive >= 5 ? ' (Penuh — selesaikan pesanan berjalan untuk menerima pesanan baru)' : ''}. Sebagai pemain, batas order aktif: <strong>${buyerActive}/3</strong>.`)
        : actor.role === 'merchant'
          ? notice(`Kapasitas pesanan Jasa Lain aktif: <strong>${boosterActive}/5</strong>${boosterActive >= 5 ? ' (Penuh)' : ''}. Sebagai pemain, batas order aktif: <strong>${buyerActive}/3</strong>.`)
          : notice(`Batas pesanan aktif pemain: <strong>${buyerActive}/3</strong>${buyerActive >= 3 ? ' (Selesaikan atau batalkan pesanan berjalan sebelum membuat order baru)' : ''}.`)
    return panel(staff ? 'Semua Pesanan & Banding' : 'Pesanan Masuk & Keluar', `${capNote}${transactionList(orderDeals, 'pesanan', staff)}`)
  }
  const views = {
    beranda: summary,
    dompet: wallet,
    pesanan: ordersView,
    layanan: listingView,
    'jasa-lain': otherListingView,
    referral: referralView,
    aktivitas: () => panel('Notifikasi & Riwayat Aktivitas (Maks. 50 per halaman)', snapshot.alerts.length ? `<div class="transaction-list">${snapshot.alerts.slice(0, 50).map(item => `<div class="transaction-row"><span class="feature-icon">${icon(item.kind === 'message' ? 'message' : 'bell')}</span><span class="row-main"><strong>${esc(item.label)}</strong><small>${date(item.created)}</small></span></div>`).join('')}</div>${snapshot.alerts.length > 50 ? notice(`Menampilkan 50 aktivitas terbaru dari total ${snapshot.alerts.length} aktivitas.`) : ''}` : boxEmpty('Belum ada aktivitas', 'Pemberitahuan dan perubahan akun muncul di sini.', 'bell')),
    profil: profile,
    bantuan: ticketView,
    akun: () => accountsView(snapshot, state),
    laporan: financialView,
    promo: () => promoAdminView(snapshot, state),
    pengaturan: settingsView,
    verifikasi: verificationView,
  }
  const activeTab = visible.includes(tab) ? tab : 'beranda'
  if (activeTab === 'aktivitas' && snapshot.unreadAlerts > 0 && !state.markingNotificationsRead) {
    state.markingNotificationsRead = true
    void api('notifications/read', { lastAlertId: snapshot.alerts[0]?.id || 0 })
      .then(() => {
        snapshot.unreadAlerts = 0
        context.onAlerts?.(snapshot.alerts, 0)
      })
      .catch(error => toast(error.message))
      .finally(() => { state.markingNotificationsRead = false })
  }
  const showPresence = ['booster', 'merchant'].includes(actor.role)
  const presenceControl = showPresence ? presenceBadge(!!actor.online) : ''
  let serviceNavRendered = false
  const dashboardNav = visible.map(name => {
    if (!['layanan', 'jasa-lain'].includes(name)) return `<a href="/dashboard/${name}" data-link class="${activeTab === name ? 'current' : ''}" ${activeTab === name ? 'aria-current="page"' : ''}>${icon(tabs[name][1])}${tabs[name][0]}</a>`
    if (serviceNavRendered) return ''
    serviceNavRendered = true
    const serviceTabs = visible.filter(tab => ['layanan', 'jasa-lain'].includes(tab))
    const isServiceActive = serviceTabs.includes(activeTab)
    return `<details class="dash-nav-group" ${isServiceActive ? 'open' : ''}><summary class="${isServiceActive ? 'current' : ''}">${icon('briefcase')}Jasa Saya${icon('chevron-down')}</summary><div class="dash-nav-submenu">${serviceTabs.map(tab => `<a href="/dashboard/${tab}" data-link class="${activeTab === tab ? 'current' : ''}" ${activeTab === tab ? 'aria-current="page"' : ''}>${icon(tabs[tab][1])}${tabs[tab][0]}</a>`).join('')}</div></details>`
  }).join('')
  const viewer = document.querySelector('#route-content')
  viewer.innerHTML = `<div class="page-wrap dashboard-page"><header class="dash-heading"><div><h1>${activeTab === 'beranda' ? `Halo, ${esc(actor.name)}` : esc(tabs[activeTab][0])}<span>.</span></h1></div><div class="dash-heading-actions">${presenceControl}<span class="role-chip">${icon('shield')} ${esc(context.navRole[actor.role])}</span></div></header><nav class="dash-nav" aria-label="Dashboard">${dashboardNav}</nav><div class="dash-stack">${deal ? dealView(state) : views[activeTab](snapshot)}</div></div>`
  bindForms(viewer, {
    'account-search': async data => {
      const query = String(data.query || '').trim()
      if (!query) {
        state.accountSearchQuery = ''
        await load(state)
        render(state)
        return
      }
      if (query.length < 2) throw new Error('Masukkan minimal 2 karakter untuk mencari akun.')
      state.accountSearchQuery = query
      const role = accountGroups[accountGroupKey(state.entry)].role
      const result = await api(`admin/accounts?role=${role}&q=${encodeURIComponent(query)}`)
      if (active !== state) return
      state.accountList = result.people
      render(state)
    },
    identity: async (_, data) => save(state, 'verification', data, 'Dokumen dikirim. Menunggu verifikasi admin.'),
    profile: async (data, _, formEl) => save(state, 'profile', {
      ...data,
      banks: collectBanks(formEl, 'banks'),
      socialFacebook: data.socialFacebook,
      socialYoutube: data.socialYoutube,
      socialX: data.socialX,
      socialTiktok: data.socialTiktok,
      socialTelegram: data.socialTelegram,
      advertised: data.advertised === 'on',
      depositFeeBps: Math.round(Number(data.depositFeePct || 0) * 100),
      withdrawalFeeBps: Math.round(Number(data.withdrawalFeePct || 0) * 100),
      merchantMinDeposit: Number(data.merchantMinDeposit || 10000),
      merchantMinWithdrawal: Number(data.merchantMinWithdrawal || 10000),
    }, 'Profil disimpan.'),
    'account-password': async data => {
      await changePassword(data.currentPassword, data.newPassword)
      toast('Kata sandi berhasil diubah.')
    },
    'account-email': async data => {
      await changeEmail(data.newEmail)
      toast('Tautan verifikasi dikirim ke email baru.')
    },
    ticket: async data => save(state, 'tickets', data, 'Tiket dikirim.'),
    assistant: async data => save(state, 'admin/accounts', { ...data, action: 'assistant' }, 'Akses asisten ditambahkan.'),
    settings: async (data, _, formEl) => save(state, 'admin/settings', {
      ...data,
      banks: collectBanks(formEl, 'banks'),
      feeBps: Math.round(Number(data.feeBps) * 100),
      referralBps: Math.round(Number(data.referralBps) * 100),
      merchantMinDeposit: Number(data.merchantMinDeposit || 10000),
      roleSwitchDays: Number(data.roleSwitchDays ?? 1),
      cashEnabled: data.cashEnabled === 'on',
      operationalReady: data.operationalReady === 'on',
    }, 'Pengaturan disimpan.'),
    'promo-bonus': async data => save(state, 'admin/promo', { mode: 'signup_bonus', signupBonusEnabled: data.signupBonusEnabled === 'on', signupBonusAmount: Number(data.signupBonusAmount || 0), signupBonusStartDate: data.signupBonusStartDate || '', signupBonusEndDate: data.signupBonusEndDate || '' }, 'Pengaturan bonus pendaftaran disimpan.'),
    'promo-booster-bonus': async data => save(state, 'admin/promo', { mode: 'booster_signup_bonus', boosterSignupBonusEnabled: data.boosterSignupBonusEnabled === 'on', boosterSignupBonusAmount: Number(data.boosterSignupBonusAmount || 0), boosterSignupBonusRecipientLimit: Number(data.boosterSignupBonusRecipientLimit || 0), boosterSignupBonusStartDate: data.boosterSignupBonusStartDate || '', boosterSignupBonusEndDate: data.boosterSignupBonusEndDate || '' }, 'Pengaturan bonus pendaftaran penjoki disimpan.'),
    'promo-ad': async data => save(state, 'admin/promo', { mode: 'ad_promo', adPromoEnabled: data.adPromoEnabled === 'on', adPromoPrice: Number(data.adPromoPrice || 0), adPromoDurationHours: Number(data.adPromoDurationHours || 24) }, 'Pengaturan promosi iklan disimpan.'),
    chat: async data => save(state, `transactions/${deal.id}/chat`, data, 'Pesan terkirim.'),
  })
  const roleSelect = viewer.querySelector('form[data-form="profile"] select[name="role"]')
  const merchantFields = viewer.querySelector('.merchant-role-fields')
  if (roleSelect && merchantFields) {
    roleSelect.addEventListener('change', () => {
      merchantFields.hidden = roleSelect.value !== 'merchant'
    })
  }
  if (activeTab === 'dompet' && focusMerchantsNext) {
    focusMerchantsNext = false
    requestAnimationFrame(() => viewer.querySelector('#merchant-directory')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }
}

async function save(state, path, data, message) {
  await api(path, data)
  document.querySelector('#modal').close()
  toast(message)
  if (active === state) { await load(state); render(state) }
}

async function showIdentity(state, accountId, trigger) {
  const { actor, verification } = state.snapshot
  const request = verification.requests.find(item => item.id === accountId) || state.accountList?.find(person => person.id === accountId) || state.snapshot.people.find(person => person.id === accountId)
  const path = `verification/${encodeURIComponent(accountId)}`
  trigger.disabled = true
  try {
    const result = await api(`${path}/preview`, {})
    if (active !== state) return
    const canReview = actor.role === 'admin' && accountId !== actor.id && request?.role !== 'assistant' && result.status === 'pending'
    const reviewForm = canReview ? `<div class="identity-review-actions">${form('approve-identity', '', 'Setujui')}${form('reject-identity', field('Alasan penolakan (wajib)', input('reason', { length: 500, placeholder: 'Contoh: tulisan pada foto tidak terbaca' })), 'Tolak')}</div>` : ''
    const dialog = modal(request ? `Dokumen ${request.name}` : 'Dokumen Identitas Saya', `<p class="identity-image-status" role="status">Memuat foto identitas…</p><div class="identity-image-frame"></div>${reviewForm}`, 'DOKUMEN PRIVAT', true)
    if (request?.fullName) {
      const identityInfo = document.createElement('p')
      identityInfo.className = 'preserve-text'
      identityInfo.textContent = `Nama lengkap: ${request.fullName}\nAlamat: ${request.address}\nKode pos: ${request.postalCode}\nNIK: ${request.nik}`
      dialog.querySelector('.dialog-inner')?.prepend(identityInfo)
    }
    const status = dialog.querySelector('.identity-image-status')
    const image = new Image()
    image.alt = 'Foto dokumen identitas'
    image.referrerPolicy = 'no-referrer'
    image.hidden = true
    const approveButton = dialog.querySelector('[data-form="approve-identity"] button')
    if (approveButton) approveButton.disabled = true
    image.onload = () => { status.hidden = true; image.hidden = false; if (approveButton) approveButton.disabled = false }
    image.onerror = () => { status.textContent = 'Foto tidak bisa ditampilkan. Tutup dan buka kembali dokumen untuk memperbarui tautan.' }
    dialog.querySelector('.identity-image-frame').append(image)
    dialog.addEventListener('close', () => { image.removeAttribute('src'); image.remove() }, { once: true })
    image.src = result.url
    bindForms(dialog, {
      'approve-identity': async () => save(state, `${path}/review`, { decision: 'approve', version: result.version }, 'Verifikasi disetujui.'),
      'reject-identity': async ({ reason }) => save(state, `${path}/review`, { decision: 'reject', reason, version: result.version }, 'Verifikasi ditolak. Pengguna diberi tahu.'),
    })
  } finally { trigger.disabled = false }
}

async function merchantSelectDepositModal(state, merchantId) {
  const { actor, merchants, info } = state.snapshot
  const selected = merchants.find(m => m.id === merchantId)
  if (!selected) {
    toast('Merchant tidak ditemukan.')
    return
  }
  const identity = await api(`merchant-identity/${encodeURIComponent(merchantId)}`)
  const merchantIdentityName = identity.identityName || selected.name
  const mBanks = normalizeClientBanks(selected.banks)
  const depoFee = selected.depositFeeBps ? `${(selected.depositFeeBps / 100).toLocaleString('id-ID')}%` : 'Tanpa potongan'
  const wdFee = selected.withdrawalFeeBps ? `${(selected.withdrawalFeeBps / 100).toLocaleString('id-ID')}%` : 'Tanpa potongan'
  const minAmount = Math.max(10000, selected.merchantMinDeposit || 10000)
  const key = crypto.randomUUID()
  const contactChips = merchantContactLinks(selected)
  const merchantHeaderHtml = `<div class="merchant-selected-info">
    <div class="merchant-card-head">
      <div><strong>${esc(selected.name || 'Merchant')}</strong>${selected.bio ? `<p>${esc(selected.bio)}</p>` : ''}</div>
      ${presenceBadge(!!selected.online)}
    </div>
    <div class="merchant-saldo-bar"><span>${icon('wallet')} Saldo Merchant Tersedia</span><strong>${rupiah(selected.available || 0)}</strong></div>
    <div class="merchant-meta"><span>Potongan Depo <strong>${esc(depoFee)}</strong></span><span>Potongan WD <strong>${esc(wdFee)}</strong></span><span>Min. Deposit <strong>${rupiah(minAmount)}</strong></span></div>
    <div class="service-contact-box"><strong>${icon('message')} Kontak Merchant yang Bisa Dihubungi</strong>${contactChips || '<p>Merchant belum mencantumkan kontak langsung. Gunakan chat transaksi setelah permintaan dibuat.</p>'}</div>
    ${!selected.online ? notice('Merchant ini sedang Offline. Konfirmasi selesai setelah transfer mungkin memerlukan waktu lebih lama.') : ''}
  </div>`

  if (!info.cashEnabled) {
    modal(`Merchant · ${selected.name || 'Merchant'}`, `${merchantHeaderHtml}${notice('Transfer bank belum diaktifkan oleh admin saat ini.')}`, 'DETAIL MERCHANT')
    return
  }
  if (!mBanks.length) {
    modal(`Deposit via ${selected.name || 'Merchant'}`, `${merchantHeaderHtml}${notice('Merchant ini belum memiliki rekening bank tujuan.')}`, 'DEPOSIT VIA MERCHANT')
    return
  }

  const bankChoicesHtml = `<div class="field">
    <span>Pilih Rekening Bank Tujuan Merchant</span>
    <div class="bank-choice-list">
      ${mBanks.map((bankStr, idx) => `<label class="bank-choice"><input type="radio" name="bank" value="${esc(bankStr)}" ${idx === 0 ? 'checked' : ''} required><div class="bank-choice-info"><strong>Rekening ${idx + 1}</strong><small>${esc(bankStr)}</small></div></label>`).join('')}
    </div>
  </div>`

  const ownerKycHtml = `<div class="merchant-owner-kyc"><span>Pemilik Merchant (KYC)</span><strong>${esc(merchantIdentityName)}</strong></div>`
  const depositForm = form('merchant-deposit', `${merchantHeaderHtml}${ownerKycHtml}${bankChoicesHtml}${field('Nominal Deposit (Rp)', input('amount', { type: 'number', min: minAmount, max: 100000000, step: '1', placeholder: `Minimal ${minAmount}` }))}<div class="callout rate-preview" id="cash-preview" hidden></div>${field('Nomor HP yang dapat dihubungi', input('phone', { type: 'tel', value: actor.phone, length: 24 }))}${notice('Setelah menekan Lanjutkan Upload Bukti, rekening yang Anda pilih dan formulir unggah bukti transfer langsung siap digunakan.')}`, 'Lanjutkan ke Upload Bukti')

  const element = modal(`Deposit via ${selected.name || 'Merchant'}`, depositForm, 'DEPOSIT VIA MERCHANT')
  const preview = element.querySelector('#cash-preview')
  const amountInput = element.querySelector('input[name="amount"]')
  const updatePreview = () => {
    const amount = Number(amountInput.value || 0)
    if (amount < minAmount) { preview.hidden = true; return }
    const bps = selected.depositFeeBps || 0
    const fee = Math.floor(amount * bps / 10000)
    const net = amount - fee
    const insufficientMerchantSaldo = net > (selected.available || 0)
    preview.hidden = false
    preview.classList.toggle('warn', insufficientMerchantSaldo)
    preview.textContent = `Transfer ${rupiah(amount)} → Saldo diterima ${rupiah(net)} (Potongan merchant ${(bps / 100).toLocaleString('id-ID')}% · ${rupiah(fee)})${insufficientMerchantSaldo ? ` · Saldo merchant (${rupiah(selected.available || 0)}) tidak mencukupi` : ''}`
  }
  amountInput.addEventListener('input', updatePreview)
  bindForms(element, {
    'merchant-deposit': async data => {
      const result = await api('transactions', {
        key,
        kind: 'deposit',
        merchantId: selected.id,
        bank: data.bank,
        amount: Number(data.amount),
        phone: data.phone,
      })
      element.close()
      toast('Silakan transfer ke rekening merchant yang dipilih lalu unggah bukti transfer.')
      state.context.navigate(`/dashboard/dompet/${result.id}`)
    },
  })
}

async function cashForm(state, op, preselectId = '') {
  const { actor, merchants, info } = state.snapshot
  const merchant = actor.role === 'merchant'
  const depositing = op === 'deposit'
  if (!merchant && depositing) {
    if (preselectId) {
      await merchantSelectDepositModal(state, preselectId)
    } else {
      focusMerchantsNext = true
      state.context.navigate('/dashboard/dompet')
    }
    return
  }
  const kind = merchant ? `merchant_${op}` : op
  const minAmount = kind === 'merchant_deposit' ? Math.max(1000, info.merchantMinDeposit || 10000) : 10000
  const key = crypto.randomUUID()
  const sortedMerchants = [...merchants].sort((a, b) => Number(b.online) - Number(a.online))
  const initialId = preselectId && sortedMerchants.some(m => m.id === preselectId) ? preselectId : (sortedMerchants[0]?.id || '')
  const merchantOptions = sortedMerchants.map(item => {
    const bps = item.withdrawalFeeBps || 0
    const minimum = item.merchantMinWithdrawal || 10000
    const rateLabel = bps ? `Potongan WD ${(bps / 100).toLocaleString('id-ID')}%` : 'Tanpa potongan'
    return [item.id, `[${item.online ? 'Online' : 'Offline'}] ${item.name} · Min ${rupiah(minimum)} · ${rateLabel}`]
  })
  const adminContactMarkup = merchant && depositing ? adminContactBox(info.adminContact, true) : ''
  const actorBanks = normalizeClientBanks(actor.banks, actor.bank)
  const bankInputHtml = depositing ? bankSelectorField('Rekening asal', actorBanks, actor.bank) : ''
  const detail = !merchant && !sortedMerchants.length
    ? boxEmpty('Belum ada merchant terdaftar', 'Pilih kembali setelah merchant memublikasikan iklannya.', 'wallet')
    : form('cash', `${adminContactMarkup}${!merchant ? `${field('Merchant terdaftar', select('merchantId', merchantOptions, initialId))}<div class="merchant-selected-info" id="merchant-selected-info"></div>` : ''}${field('Jumlah (Rp)', input('amount', { type: 'number', min: minAmount, max: 100000000, step: '1', placeholder: `Minimal ${minAmount}` }), kind === 'merchant_deposit' ? `Batas minimal deposit merchant: ${rupiah(minAmount)}.` : '')}<div class="callout rate-preview" id="cash-preview" hidden></div>${bankInputHtml}${field('Nomor HP yang dapat dihubungi', input('phone', { type: 'tel', value: actor.phone, length: 24 }))}`, 'Buat Permintaan')
  const element = modal(kindLabels[kind], detail, 'DOMPET JOKIHUB')
  const presetSelect = element.querySelector('[data-bank-preset]')
  const bankTextInput = element.querySelector('input[name="bank"]')
  if (presetSelect && bankTextInput) {
    presetSelect.addEventListener('change', () => {
      if (presetSelect.value === '__custom__') {
        bankTextInput.value = ''
        bankTextInput.focus()
      } else {
        bankTextInput.value = presetSelect.value
      }
    })
  }
  if (!merchant && sortedMerchants.length) {
    const preview = element.querySelector('#cash-preview')
    const infoBox = element.querySelector('#merchant-selected-info')
    const amountInput = element.querySelector('input[name="amount"]')
    const merchantSelect = element.querySelector('select[name="merchantId"]')
    const updatePreview = () => {
      const amount = Number(amountInput.value || 0)
      const selected = sortedMerchants.find(m => m.id === merchantSelect.value)
      if (selected && infoBox) {
        const wdFee = selected.withdrawalFeeBps ? `${(selected.withdrawalFeeBps / 100).toLocaleString('id-ID')}%` : 'Tanpa potongan'
        infoBox.innerHTML = `<div class="merchant-card-head"><strong>${esc(selected.name)}</strong>${presenceBadge(!!selected.online)}</div>
          ${selected.bio ? `<p>${esc(selected.bio)}</p>` : ''}
          <div class="merchant-meta"><span>Potongan WD <strong>${esc(wdFee)}</strong></span><span>Min. WD <strong>${rupiah(selected.merchantMinWithdrawal || 10000)}</strong></span></div>
          ${merchantContactLinks(selected)}
          ${!selected.online ? notice('Merchant ini sedang Offline. Konfirmasi permintaan mungkin memerlukan waktu lebih lama.') : ''}`
      }
      const minimum = selected?.merchantMinWithdrawal || 10000
      amountInput.min = minimum
      amountInput.placeholder = `Minimal ${minimum}`
      if (!selected || amount < minimum) { preview.hidden = true; return }
      const bps = selected.withdrawalFeeBps || 0
      const fee = Math.floor(amount * bps / 10000)
      const net = amount - fee
      preview.hidden = false
      preview.classList.remove('warn')
      preview.textContent = `Saldo ditarik ${rupiah(amount)} → Dana ditransfer ${rupiah(net)} (Potongan merchant ${(bps / 100).toLocaleString('id-ID')}% · ${rupiah(fee)})`
    }
    amountInput.addEventListener('input', updatePreview)
    merchantSelect.addEventListener('change', updatePreview)
    updatePreview()
  }
  bindForms(element, { cash: async data => {
    const result = await api('transactions', { ...data, key, kind, amount: Number(data.amount) })
    element.close()
    toast('Permintaan tercatat. Tunggu konfirmasi pihak terkait.')
    state.context.navigate(`/dashboard/dompet/${result.id}`)
  } })
}

function listingForm(state, listingId, forcedType = 'joki') {
  const { actor, ownListings } = state.snapshot
  const value = listingId ? (ownListings.find(item => item.id === listingId) || {}) : {}
  const listingType = listingId ? (value.listingType === 'other' ? 'other' : 'joki') : forcedType
  const isOther = listingType === 'other'
  const categorySelect = isOther
    ? field('Kategori Jasa Lain', select('category', otherCategories.map(category => [category, category]), value.category))
    : `${field('Game', select('game', games.map(game => [game.id, game.name]), value.game))}${field('Kategori', select('category', categories.map(category => [category, category]), value.category))}`
  const existingBannerPreview = isOther && value.bannerUrl
    ? `<div class="banner-preview-box"><img src="${esc(value.bannerUrl)}" alt="Banner saat ini">${checkbox('removeBanner', 'Hapus banner pribadi saat ini', false)}</div>`
    : ''
  const bannerUploadField = isOther
    ? `<div class="field">
        <span>Banner Iklan Pribadi (Opsional)</span>
        ${existingBannerPreview}
        <div class="banner-preview-box" id="banner-new-preview" hidden><img alt="Pratinjau banner baru"></div>
        <input name="banner" type="file" accept="image/png,image/jpeg,image/webp">
        <small>Unggah gambar PNG, JPG, atau WEBP maksimal 3 MB untuk tampil sebagai banner utama iklan Jasa Lain Anda.</small>
      </div>`
    : ''
  const titleText = listingId ? (isOther ? 'Edit Jasa Lain' : 'Edit Layanan') : (isOther ? 'Pasang Jasa Lain' : 'Pasang Jasa Joki')
  const element = modal(titleText, form('listing', `${profileContactStatusBox(actor)}${categorySelect}${bannerUploadField}${field('Judul', input('title', { value: value.title, length: 80, placeholder: isOther ? 'Contoh: Desain Logo Tim Esports & Banner' : '' }))}${field('Deskripsi', textarea('description', value.description, isOther ? 'Jelaskan cakupan pekerjaan, revisi, dan ketentuan layanan.' : ''))}${field('Harga (Rp)', input('price', { type: 'number', min: 1000, max: 100000000, step: '1', value: value.price }))}${field('Estimasi durasi pengerjaan (hari)', input('durationDays', { type: 'number', min: 1, max: 30, step: '1', value: Math.max(1, Math.round((value.durationHours || 24) / 24)) }), 'Masukkan jumlah hari, misalnya 2 atau 3 hari (1–30 hari).')}${checkbox('active', 'Tampilkan iklan jasa ini setelah akun terverifikasi & kontak Profil lengkap', value.active ?? true)}`, 'Simpan Layanan'))
  if (isOther) {
    const fileInput = element.querySelector('input[name="banner"]')
    const previewWrap = element.querySelector('#banner-new-preview')
    const previewImg = previewWrap?.querySelector('img')
    let previewUrl = null
    if (fileInput && previewWrap && previewImg) {
      fileInput.addEventListener('change', () => {
        if (previewUrl) URL.revokeObjectURL(previewUrl)
        previewUrl = null
        const file = fileInput.files?.[0]
        if (file && file.size > 0) {
          previewUrl = URL.createObjectURL(file)
          previewImg.src = previewUrl
          previewWrap.hidden = false
        } else {
          previewWrap.hidden = true
          previewImg.removeAttribute('src')
        }
      })
      element.addEventListener('close', () => {
        if (previewUrl) URL.revokeObjectURL(previewUrl)
      }, { once: true })
    }
  }
  bindForms(element, {
    listing: async (data, formData) => {
      const bannerFile = isOther ? formData.get('banner') : null
      const hasNewBanner = bannerFile instanceof File && bannerFile.size > 0
      if (hasNewBanner && bannerFile.size > 3 * 1024 * 1024) {
        throw new Error('Ukuran banner maksimal 3 MB.')
      }
      const { banner: _ignored, ...payload } = data
      const saved = await api('listings', {
        ...payload,
        id: listingId || undefined,
        listingType,
        price: Number(data.price),
        durationDays: Number(data.durationDays || 1),
        active: data.active === 'on',
        removeBanner: data.removeBanner === 'on',
      })
      if (hasNewBanner && saved?.id) {
        const uploadData = new FormData()
        uploadData.append('banner', bannerFile)
        await api(`listings/${encodeURIComponent(saved.id)}/banner`, uploadData)
      }
      document.querySelector('#modal').close()
      toast('Layanan disimpan.')
      if (active === state) { await load(state); render(state) }
    },
  })
}

function promoteListingForm(state, listingId) {
  const { actor, info, ownListings } = state.snapshot
  const item = ownListings.find(l => l.id === listingId)
  const adPromo = info.adPromo
  if (!item || !adPromo?.available) return
  const price = Number(adPromo.price || 0)
  const isPromoted = !!item.promotedUntil && new Date(item.promotedUntil).getTime() > Date.now()
  const enough = (actor.available || 0) >= price
  const promoKey = crypto.randomUUID()
  const infoHtml = `<div class="promo-summary-box">
    <p>Layanan: <strong>${esc(item.title)}</strong></p>
    <div class="merchant-meta">
      <span>Biaya Promosi <strong>${rupiah(price)}</strong></span>
      <span>Durasi <strong>${esc(formatPromoDuration(adPromo.durationHours))}</strong></span>
      <span>Saldo Tersedia <strong class="merchant-balance">${rupiah(actor.available || 0)}</strong></span>
    </div>
    ${isPromoted ? `<p>Status saat ini: promosi aktif s/d <strong>${date(item.promotedUntil)}</strong>. Durasi baru akan ditambahkan setelah waktu aktif berakhir.</p>` : '<p>Setelah dibayar, iklan Anda langsung ditempatkan di urutan teratas katalog.</p>'}
  </div>`
  const body = enough
    ? form('promote-listing', `${infoHtml}${promoNotice(`Saldo tersedia Anda akan dipotong sebesar <strong>${rupiah(price)}</strong> (sisa saldo: <strong>${rupiah(actor.available - price)}</strong>).`)}`, isPromoted ? 'Perpanjang Promosi' : 'Bayar & Promosikan')
    : `${infoHtml}${notice(`Saldo tersedia Anda (${rupiah(actor.available || 0)}) tidak mencukupi untuk biaya promosi ${rupiah(price)}.`)}<div class="action-row"><a href="/dashboard/dompet" data-link class="btn primary">Isi Saldo di Dompet ${icon('arrow-right')}</a></div>`
  const target = modal(isPromoted ? 'Perpanjang Promosi Iklan' : 'Promosikan Iklan', body, 'IKLAN UNGGULAN')
  if (enough) {
    bindForms(target, {
      'promote-listing': async () => save(state, `listings/${encodeURIComponent(listingId)}/promote`, { key: promoKey }, 'Iklan berhasil dipromosikan di urutan teratas.'),
    })
  }
}

function merchantAdForm(state) {
  const { actor } = state.snapshot
  const actorBanks = normalizeClientBanks(actor.banks, actor.bank)
  const element = modal('Kelola Iklan Merchant', form('merchant-ad', `${profileContactStatusBox(actor)}${field('Deskripsi iklan', textarea('bio', actor.bio || '', 'Jelaskan layanan deposit dan penarikan cepat Anda.', false))}${bankEditorHtml('banks', actorBanks, 'Rekening Penerima (Maks. 5)', 'Wajib diisi minimal 1 rekening agar iklan dapat ditampilkan.', true)}${field('Potongan Deposit (%)', input('depositFeePct', { value: (actor.depositFeeBps || 0) / 100, type: 'number', min: 0, max: 50, step: '0.01', required: false }))}${field('Potongan Penarikan / WD (%)', input('withdrawalFeePct', { value: (actor.withdrawalFeeBps || 0) / 100, type: 'number', min: 0, max: 50, step: '0.01', required: false }))}${field('Minimal Deposit dari Pemain (Rp)', input('merchantMinDeposit', { value: actor.merchantMinDeposit || 10000, type: 'number', min: 10000, max: 100000000, step: '1' }))}${field('Minimal Penarikan / WD Pemain (Rp)', input('merchantMinWithdrawal', { value: actor.merchantMinWithdrawal || 10000, type: 'number', min: 10000, max: 100000000, step: '1' }))}${checkbox('advertised', 'Tampilkan iklan merchant di daftar deposit & penarikan', actor.advertised)}`, 'Simpan Iklan'), 'IKLAN MERCHANT')
  bindForms(element, {
    'merchant-ad': async (data, _, formEl) => save(state, 'merchant-ad', {
      action: 'save',
      bio: data.bio || '',
      banks: collectBanks(formEl, 'banks'),
      depositFeeBps: Math.round(Number(data.depositFeePct || 0) * 100),
      withdrawalFeeBps: Math.round(Number(data.withdrawalFeePct || 0) * 100),
      merchantMinDeposit: Number(data.merchantMinDeposit || 10000),
      merchantMinWithdrawal: Number(data.merchantMinWithdrawal || 10000),
      advertised: data.advertised === 'on',
    }, 'Iklan merchant disimpan.'),
  })
}

function confirmDealAction(state, dealId, action) {
  const review = action === 'review'
  const deal = state.deal?.id === dealId ? state.deal : state.snapshot.deals.find(item => item.id === dealId)
  if (!deal) return
  const requireBank = deal.kind !== 'order' && ['verify_proof', 'refund', 'release'].includes(action)
  const explanatory = { accept: deal.kind === 'order' ? 'Konfirmasi bahwa kamu siap mengerjakan pesanan ini.' : 'Konfirmasi agar pengirim dapat melanjutkan ke transfer bank.', confirm: 'Saldo yang ditahan akan dilepas kepada penyedia jasa. Konfirmasi hanya jika hasil sudah sesuai.', finish: 'Pemain akan diminta memeriksa dan mengonfirmasi hasil layanan.', cancel: 'Pesanan/permintaan belum diproses. Saldo yang ditahan akan dikembalikan kepada pemilik saldo.', refund: 'Saldo yang ditahan dikembalikan. Untuk transfer bank, selesaikan rekonsiliasi di luar situs dahulu.', release: 'Saldo dituntaskan ke penerima. Pastikan dasar keputusan tercatat.', verify_proof: 'Buka bukti transfer dan cocokkan rekening tujuan serta nominal dengan mutasi bank Anda. Jika sesuai, klik Konfirmasi Selesai untuk meneruskan saldo.', dispute: 'Saldo tetap ditahan sampai staf meninjau banding.' }
  const details = `${explanatory[action] ? notice(explanatory[action]) : ''}${review ? field('Rating', select('rating', [[5, '5 — Sangat baik'], [4, '4 — Baik'], [3, '3 — Cukup'], [2, '2 — Kurang'], [1, '1 — Buruk']], 5)) : ''}${['refund', 'release', 'dispute', 'review'].includes(action) ? field(review ? 'Ulasan' : 'Alasan', textarea('body')) : ''}${requireBank ? checkbox('checked', 'Saya sudah memeriksa mutasi bank dan menyelesaikan rekonsiliasi yang diperlukan.', false, true) : ''}`
  const element = modal(actionLabels[action], form('action', details, actionLabels[action]), 'KONFIRMASI TRANSAKSI')
  bindForms(element, { action: async data => save(state, `transactions/${deal.id}`, { ...data, action, checked: data.checked === 'on', ...(review ? { rating: Number(data.rating) } : {}) }, 'Transaksi diperbarui.') })
}

function dealAction(state, action) {
  const { deal } = state
  if (!deal?.actions.includes(action)) return
  if (action === 'proof') {
    const element = modal(actionLabels[action], form('proof', `${field('Bukti transfer', '<input type="file" name="proof" accept="image/png,image/jpeg" required>', 'PNG atau JPG, maksimal 3 MB.')}${checkbox('sent', 'Transfer sudah berhasil dan nominal sesuai permintaan ini.', false, true)}`, 'Kirim Bukti'))
    bindForms(element, { proof: async (_, data) => save(state, `transactions/${deal.id}/proof`, data, 'Bukti dikirim. Menunggu pemeriksaan merchant.') })
    return
  }
  confirmDealAction(state, deal.id, action)
}

function syncBankEditorControls(editor) {
  const rowsWrap = editor.querySelector('.bank-rows')
  const rows = [...rowsWrap.querySelectorAll('.bank-row')]
  const max = Number(editor.dataset.max || MAX_BANK_OPTIONS)
  const requiredFirst = editor.dataset.required === '1'
  rows.forEach((row, idx) => {
    const inputEl = row.querySelector('input[name="bankItem"]')
    const remBtn = row.querySelector('[data-bank-remove]')
    if (inputEl) inputEl.required = requiredFirst && idx === 0
    if (remBtn) remBtn.hidden = rows.length <= 1
  })
  const addBtn = editor.querySelector('[data-bank-add]')
  if (addBtn) addBtn.hidden = rows.length >= max
  const counter = editor.querySelector('.bank-count-chip')
  if (counter) counter.textContent = `${rows.length}/${max} opsi`
}

document.addEventListener('click', async event => {
  const addBankBtn = event.target.closest('[data-bank-add]')
  if (addBankBtn) {
    const editor = addBankBtn.closest('.bank-editor')
    const rowsWrap = editor?.querySelector('.bank-rows')
    const max = Number(editor?.dataset.max || MAX_BANK_OPTIONS)
    if (editor && rowsWrap && rowsWrap.querySelectorAll('.bank-row').length < max) {
      rowsWrap.insertAdjacentHTML('beforeend', bankRowMarkup('', false, true))
      syncBankEditorControls(editor)
      rowsWrap.lastElementChild?.querySelector('input')?.focus()
    }
    return
  }
  const removeBankBtn = event.target.closest('[data-bank-remove]')
  if (removeBankBtn) {
    const editor = removeBankBtn.closest('.bank-editor')
    const row = removeBankBtn.closest('.bank-row')
    if (editor && row && editor.querySelectorAll('.bank-row').length > 1) {
      row.remove()
      syncBankEditorControls(editor)
    }
    return
  }

  const element = event.target.closest('[data-action^="dash-"]')
  const state = active
  if (!element || !state) return
  const [action, param] = element.dataset.action.split(':')
  try {
    if (action === 'dash-go-merchants') {
      focusMerchantsNext = true
      state.context.navigate('/dashboard/dompet')
      return
    }
    if (action === 'dash-merchant-select') { await merchantSelectDepositModal(state, param); return }
    if (action === 'dash-deposit' || action === 'dash-withdrawal') await cashForm(state, action.slice(5), param)
    if (action === 'dash-listing-new') listingForm(state, null, param === 'other' ? 'other' : 'joki')
    if (action === 'dash-listing') listingForm(state, param)
    if (action === 'dash-listing-promote') promoteListingForm(state, param)
    if (action === 'dash-listing-show' || action === 'dash-listing-hide') {
      const show = action === 'dash-listing-show'
      await save(state, `listings/${encodeURIComponent(param)}/toggle`, { active: show }, show ? 'Iklan layanan ditampilkan.' : 'Iklan layanan disembunyikan.')
    }
    if (action === 'dash-listing-delete') {
      const targetListing = state.snapshot.ownListings.find(item => item.id === param)
      if (!targetListing) return
      const target = modal('Hapus Layanan', form('delete-listing', `<p>Apakah Anda yakin ingin menghapus iklan layanan <strong>${esc(targetListing.title)}</strong> secara permanen?</p>`, 'Hapus Layanan'), 'HAPUS IKLAN')
      bindForms(target, {
        'delete-listing': async () => save(state, `listings/${encodeURIComponent(param)}/delete`, {}, 'Iklan layanan dihapus.'),
      })
    }
    if (action === 'dash-merchant-ad') {
      if (param === 'edit') merchantAdForm(state)
      else if (param === 'show') await save(state, 'merchant-ad', { action: 'show' }, 'Iklan merchant ditampilkan.')
      else if (param === 'hide') await save(state, 'merchant-ad', { action: 'hide' }, 'Iklan merchant disembunyikan.')
      else if (param === 'delete') {
        const target = modal('Hapus Iklan Merchant', form('delete-merchant-ad', '<p>Iklan merchant akan dihapus dari daftar deposit dan penarikan, serta deskripsi iklan dan pengaturan potongan akan direset. Lanjutkan?</p>', 'Hapus Iklan'), 'HAPUS IKLAN')
        bindForms(target, {
          'delete-merchant-ad': async () => save(state, 'merchant-ad', { action: 'delete' }, 'Iklan merchant dihapus.'),
        })
      }
    }
    if (action === 'dash-action') dealAction(state, param)
    if (action === 'dash-cancel') confirmDealAction(state, param, 'cancel')
    if (action === 'dash-copy') { await navigator.clipboard.writeText(document.querySelector('.invite-link input').value); toast('Tautan referral disalin.') }
    if (action === 'dash-identity') await showIdentity(state, param, element)
    if (action === 'dash-older' && state.deal.thread.length) {
      const result = await api(`transactions/${state.deal.id}?before=${encodeURIComponent(state.deal.thread[0].created)}`)
      if (active !== state) return
      state.deal.thread = [...result.thread, ...state.deal.thread]
      document.querySelector('#thread').innerHTML = chatMessages(state.deal, state.snapshot.actor)
      if (result.thread.length < 150) element.hidden = true
    }
    if (action === 'dash-ticket') {
      const ticket = state.snapshot.help.find(item => item.id === param)
      if (!ticket) return
      const target = modal('Balas Tiket', form('reply', `${field('Balasan', textarea('reply', ticket.reply))}${checkbox('closed', 'Tandai tiket ditutup', ticket.closed)}`, 'Kirim Balasan'))
      bindForms(target, { reply: async data => save(state, `tickets/${ticket.id}`, { ...data, closed: data.closed === 'on' }, 'Balasan disimpan.') })
    }
    if (action === 'dash-remove' || action === 'dash-identity-update' || action === 'dash-delete') {
      const person = state.accountList?.find(item => item.id === param) || state.snapshot.people.find(item => item.id === param)
      if (!person) return
      const operation = action === 'dash-remove' ? 'remove_assistant' : action === 'dash-identity-update' ? 'request_identity_update' : 'delete_account'
      const label = operation === 'remove_assistant' ? 'Cabut Peran' : operation === 'request_identity_update' ? 'Minta Pembaruan Identitas' : 'Hapus Akun Permanen'
      const details = operation === 'request_identity_update'
        ? `<p>Status verifikasi <strong>${esc(person.name)}</strong> akan dibuka kembali. Akun menjadi belum terverifikasi dan pengguna perlu mengirim dokumen identitas terbaru; fitur yang memerlukan verifikasi tidak tersedia sampai disetujui kembali.</p>`
        : operation === 'delete_account'
          ? `<p>Akses masuk dan data profil pribadi <strong>${esc(person.name)}</strong> akan dihapus. Riwayat transaksi tetap disimpan; akun dengan saldo atau transaksi aktif tidak dapat dihapus.</p>${field('Ketik ulang email akun untuk konfirmasi', input('confirmationEmail', { type: 'email', length: 254, placeholder: person.email }))}`
          : `<p>Konfirmasi pencabutan peran asisten untuk <strong>${esc(person.name)}</strong>.</p>`
      const target = modal(label, form('moderation', details, label))
      const successMessage = operation === 'request_identity_update' ? 'Permintaan pembaruan identitas dikirim.' : operation === 'delete_account' ? 'Akun dihapus dan riwayat transaksinya dipertahankan.' : 'Peran akun diperbarui.'
      bindForms(target, { moderation: async data => save(state, 'admin/accounts', { id: person.id, action: operation, ...(operation === 'delete_account' ? { confirmationEmail: data.confirmationEmail } : {}) }, successMessage) })
    }
  } catch (error) { toast(error.message) }
})
