import { getIdToken } from './firebase'
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Bell, Briefcase, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Clock3, Crosshair, ExternalLink, Gamepad2, Gift, Github, Globe, House, LayoutGrid, ListFilter, LogOut, Menu, MessageCircle, Moon, Package, Plus, Search, ShieldCheck, Smartphone, Sparkles, Star, Sun, Swords, Target, Trash2, Trophy, UserRound, Wallet, X, Zap, Settings, Users, Ticket, CircleAlert, Check, Receipt, Download, ChartNoAxesCombined } from 'lucide'

const icons = { 'arrow-down-left': ArrowDownLeft, 'arrow-right': ArrowRight, 'arrow-up-right': ArrowUpRight, bell: Bell, briefcase: Briefcase, 'chevron-down': ChevronDown, 'chevron-left': ChevronLeft, 'chevron-right': ChevronRight, 'circle-help': CircleHelp, clock: Clock3, crosshair: Crosshair, external: ExternalLink, gamepad: Gamepad2, gift: Gift, github: Github, globe: Globe, house: House, grid: LayoutGrid, filters: ListFilter, logout: LogOut, menu: Menu, message: MessageCircle, moon: Moon, package: Package, plus: Plus, search: Search, shield: ShieldCheck, smartphone: Smartphone, sparkles: Sparkles, star: Star, sun: Sun, swords: Swords, target: Target, trash: Trash2, trophy: Trophy, user: UserRound, wallet: Wallet, x: X, zap: Zap, settings: Settings, users: Users, ticket: Ticket, alert: CircleAlert, check: Check, receipt: Receipt, download: Download, chart: ChartNoAxesCombined }
export const tiktokSvg = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64c.298 0 .593.046.875.137V9.4a6.33 6.33 0 0 0-.875-.06A6.34 6.34 0 0 0 3.34 15.67a6.34 6.34 0 0 0 10.82 4.48 6.3 6.3 0 0 0 1.85-4.48V8.7a8.26 8.26 0 0 0 4.83 1.55V6.8a4.85 4.85 0 0 1-1.25-.11z"/></svg>'
export const googleSvg = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.9-5.5 3.9-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.4 14.6 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12S6.8 21.5 12 21.5c6.9 0 9.1-4.8 9.1-7.3 0-.5-.1-.9-.1-1.3H12z"/></svg>'
export const icon = name => icons[name] || ''
export const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])
export const rupiah = value => `Rp${new Intl.NumberFormat('id-ID').format(value || 0)}`
export const date = value => new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
export const formatDuration = hours => {
  const days = Math.max(1, Math.round((Number(hours) || 24) / 24))
  return `${days} hari`
}
export const formatWorkCountdown = ms => {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const days = Math.floor(total / 86400)
  const hrs = String(Math.floor((total % 86400) / 3600)).padStart(2, '0')
  const mins = String(Math.floor((total % 3600) / 60)).padStart(2, '0')
  const secs = String(total % 60).padStart(2, '0')
  return days ? `${days}h ${hrs}:${mins}:${secs}` : `${hrs}:${mins}:${secs}`
}
export const formatCountdown = ms => {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const mins = String(Math.floor(total / 60)).padStart(2, '0')
  const secs = String(total % 60).padStart(2, '0')
  return `${mins}:${secs}`
}
export const asset = (name, width) => `/.netlify/images?url=/img/${name}.webp&w=${width}&fm=webp`
export const picture = (name, width, attrs = '') => `<img src="${asset(name, width)}" data-fallback="/img/${name}.webp" ${attrs} alt="">`
export const button = (label, action, variant = 'secondary', glyph = '') => `<button type="button" class="btn ${variant}" data-action="${action}">${glyph ? icon(glyph) : ''}${label}</button>`
export const presenceBadge = online => `<span class="presence-badge ${online ? 'online' : 'offline'}"><i></i>${online ? 'Online' : 'Offline'}</span>`
export const boxEmpty = (label, note, glyph = 'package') => `<div class="empty-section">${icon(glyph)}<strong>${esc(label)}</strong><p>${esc(note)}</p></div>`
export const field = (label, input, note = '') => `<label class="field"><span>${label}</span>${input}${note ? `<small>${note}</small>` : ''}</label>`
export const input = (name, options = {}) => `<input name="${name}" type="${options.type || 'text'}" value="${esc(options.value)}" placeholder="${esc(options.placeholder)}" ${options.min != null ? `min="${options.min}"` : ''} ${options.max != null ? `max="${options.max}"` : ''} ${options.length ? `maxlength="${options.length}"` : ''} ${options.step ? `step="${options.step}"` : ''} ${options.extra || ''} ${options.required === false ? '' : 'required'}>`
export const textarea = (name, value = '', placeholder = '', required = true) => `<textarea name="${name}" rows="3" placeholder="${esc(placeholder)}" maxlength="2000" ${required ? 'required' : ''}>${esc(value)}</textarea>`
export const select = (name, choices, selected = '') => `<select name="${name}">${choices.map(([value, label]) => `<option value="${esc(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>`
export const submit = label => `<p class="form-error" aria-live="polite"></p><button class="btn primary" type="submit">${label}${icon('arrow-right')}</button>`

let toaster
export function toast(message) {
  const element = document.querySelector('#toast')
  element.textContent = message
  element.hidden = false
  clearTimeout(toaster)
  toaster = setTimeout(() => { element.hidden = true }, 4200)
}

export function modal(title, html, kicker = 'JOKIHUB', wide = false) {
  const dialog = document.querySelector('#modal')
  dialog.classList.toggle('wide', wide)
  dialog.innerHTML = `<div class="dialog-inner"><div class="dialog-top"><div><div class="eyebrow">${esc(kicker)}</div><h2 id="modal-title">${esc(title)}</h2></div><button class="icon-btn" type="button" data-action="close" aria-label="Tutup">${icon('x')}</button></div>${html}</div>`
  if (!dialog.open) dialog.showModal()
  return dialog
}

export async function api(path, data) {
  const token = await getIdToken().catch(() => null)
  const headers = token ? { Authorization: `Bearer ${token}` } : {}
  const init = data === undefined
    ? { headers }
    : data instanceof FormData
      ? { method: 'POST', headers, body: data }
      : { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
  const response = await fetch(`/api/${path}`, init)
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Layanan akun dan transaksi hanya tersedia pada versi Netlify yang terhubung.')
  const result = await response.json()
  if (!response.ok) {
    const error = new Error(result.error || 'Permintaan tidak dapat diproses.')
    error.status = response.status
    throw error
  }
  return result
}

export function bindForms(root, handlers) {
  root.onsubmit = async event => {
    const form = event.target
    const handler = handlers[form.dataset.form]
    if (!handler) return
    event.preventDefault()
    const submitButton = form.querySelector('[type="submit"]')
    const errorElement = form.querySelector('.form-error')
    if (submitButton?.disabled) return
    if (submitButton) submitButton.disabled = true
    if (errorElement) errorElement.textContent = ''
    try {
      const data = new FormData(form)
      await handler(Object.fromEntries(data), data, form)
    } catch (error) {
      if (errorElement) errorElement.textContent = error.message
      else toast(error.message)
    } finally {
      if (submitButton) submitButton.disabled = false
    }
  }
}
