import { icon } from './icons.js'

export const bridge = window.cloudedrive
export const $ = (sel, root = document) => root.querySelector(sel)
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)]

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

export function formatBytes(input) {
  if (input === null || input === undefined || input === '') return '—'
  const bytes = Number(input)
  if (!Number.isFinite(bytes)) return '—'
  if (bytes === 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : i === 1 ? 0 : 1)} ${units[i]}`
}

const dtf = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
export function formatDate(v) {
  if (!v) return '—'
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? '—' : dtf.format(d)
}

/** (i) icon with a tooltip. */
export function tip(text) {
  return `<button type="button" class="info" tabindex="0" data-tip="${esc(text)}" aria-label="Help: ${esc(text)}">i</button>`
}

// ------------------------------------------------------------ tooltip engine
export function initTooltips() {
  const tt = document.createElement('div')
  tt.id = 'tooltip'
  tt.setAttribute('role', 'tooltip')
  document.body.appendChild(tt)
  let current = null
  const show = (el) => {
    const text = el.getAttribute('data-tip')
    if (!text) return
    current = el
    tt.textContent = text
    tt.classList.add('show')
    const r = el.getBoundingClientRect()
    const tw = tt.offsetWidth
    const th = tt.offsetHeight
    let x = Math.min(Math.max(8, r.left + r.width / 2 - tw / 2), window.innerWidth - tw - 8)
    let y = r.bottom + 8
    if (y + th > window.innerHeight - 8) y = r.top - th - 8
    tt.style.left = `${x}px`
    tt.style.top = `${y}px`
  }
  const hide = () => { current = null; tt.classList.remove('show') }
  document.addEventListener('mouseover', (e) => { const el = e.target.closest?.('[data-tip]'); if (el && el !== current) show(el); else if (!el && current) hide() })
  document.addEventListener('focusin', (e) => { const el = e.target.closest?.('[data-tip]'); if (el) show(el) })
  document.addEventListener('focusout', hide)
  document.addEventListener('scroll', hide, true)
  document.addEventListener('click', (e) => { if (e.target.closest?.('.info')) { e.preventDefault(); e.stopPropagation(); show(e.target.closest('.info')) } }, true)
}

// ------------------------------------------------------------ toasts
export function toast(title, message = '', kind = 'info', ms = 4500) {
  const host = $('#toasts')
  const el = document.createElement('div')
  el.className = `toast ${kind}`
  el.innerHTML = `<b>${esc(title)}</b>${message ? `<div class="small muted">${esc(message)}</div>` : ''}`
  host.appendChild(el)
  if (ms) setTimeout(() => el.remove(), ms)
  return el
}

// ------------------------------------------------------------ jobs with progress
const jobs = new Map()
let jobSeq = 0
bridge?.on('progress', (p) => {
  const j = jobs.get(p.jobId)
  if (!j) return
  j.msg.textContent = p.message || ''
  if (p.total) { j.bar.classList.remove('hidden'); j.bar.firstChild.style.width = `${Math.min(100, (p.done / p.total) * 100).toFixed(1)}%` }
  j.onProgress?.(p)
})

/** Runs a long main-process task with a progress toast. */
export async function runJob(title, channel, args, { onProgress, quiet = false } = {}) {
  const jobId = `job${++jobSeq}`
  const el = toast(title, '', 'info', 0)
  const msg = document.createElement('div')
  msg.className = 'small muted'
  msg.textContent = 'Starting…'
  const bar = document.createElement('div')
  bar.className = 'bar hidden'
  bar.innerHTML = '<i style="width:0"></i>'
  el.append(msg, bar)
  jobs.set(jobId, { msg, bar, onProgress })
  setFooterBusy(+1)
  try {
    const r = await bridge.invoke(channel, jobId, ...args)
    el.remove()
    if (!quiet) toast(`${title} — done`, '', 'ok')
    return r
  } catch (err) {
    el.remove()
    toast(`${title} failed`, cleanError(err), 'bad', 9000)
    throw err
  } finally {
    jobs.delete(jobId)
    setFooterBusy(-1)
  }
}

let busyCount = 0
function setFooterBusy(d) {
  busyCount = Math.max(0, busyCount + d)
  const el = $('#footerJobs')
  if (el) el.innerHTML = busyCount ? `<span class="dot busy"></span>${busyCount} task${busyCount > 1 ? 's' : ''} running` : ''
}

export function cleanError(err) {
  return String(err?.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

// ------------------------------------------------------------ modals
export function modal({ title, body, buttons = [{ label: 'Close', value: null }], wide = false, onMount, info }) {
  return new Promise((resolve) => {
    const bd = document.createElement('div')
    bd.className = 'modal-backdrop'
    bd.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <header><h3>${esc(title)}</h3>${info ? tip(info) : ''}<button class="icon-btn right" data-x aria-label="Close">${icon('x')}</button></header>
      <div class="body"></div>
      <footer></footer></div>`
    const bodyEl = $('.body', bd)
    if (typeof body === 'string') bodyEl.innerHTML = body
    else if (body) bodyEl.appendChild(body)
    const foot = $('footer', bd)
    if (!buttons.length) foot.remove()
    const close = (v) => { bd.remove(); document.removeEventListener('keydown', onKey, true); resolve(v) }
    for (const b of buttons) {
      const btn = document.createElement('button')
      btn.className = `btn ${b.kind || ''}`
      btn.textContent = b.label
      btn.addEventListener('click', async () => {
        if (b.validate) { const ok = await b.validate(bd); if (!ok) return }
        close(typeof b.value === 'function' ? b.value(bd) : b.value)
      })
      foot.appendChild(btn)
    }
    $('[data-x]', bd).addEventListener('click', () => close(null))
    bd.addEventListener('mousedown', (e) => { if (e.target === bd) close(null) })
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(null) }
      if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && !e.target.closest('.help-layout')) {
        const primary = $$('footer .btn.primary', bd)[0]
        if (primary) { e.preventDefault(); primary.click() }
      }
    }
    document.addEventListener('keydown', onKey, true)
    document.body.appendChild(bd)
    onMount?.(bd, close)
    setTimeout(() => ($('input,select,textarea', bodyEl) || $('footer .btn.primary', bd))?.focus(), 30)
  })
}

export async function confirmDialog(title, message, { ok = 'OK', danger = false } = {}) {
  return modal({ title, body: `<p>${esc(message)}</p>`, buttons: [{ label: 'Cancel', value: false }, { label: ok, value: true, kind: danger ? 'danger primary' : 'primary' }] })
}

export async function promptDialog(title, label, value = '', { info, ok = 'OK', selectBase = false } = {}) {
  return modal({
    title,
    body: `<label class="field"><span class="lbl">${esc(label)} ${info ? tip(info) : ''}</span><input class="input" id="pd" value="${esc(value)}"></label>`,
    buttons: [{ label: 'Cancel', value: null }, { label: ok, kind: 'primary', value: (bd) => $('#pd', bd).value.trim() || null }],
    onMount: (bd) => setTimeout(() => {
      const i = $('#pd', bd); i.focus()
      if (selectBase && value.lastIndexOf('.') > 0) i.setSelectionRange(0, value.lastIndexOf('.')); else i.select()
    }, 40),
  })
}

// ------------------------------------------------------------ context menu
export function contextMenu(x, y, items) {
  $$('.ctx').forEach((m) => m.remove())
  const m = document.createElement('div')
  m.className = 'ctx'
  for (const it of items) {
    if (!it) continue
    if (it === '-') { m.appendChild(document.createElement('hr')); continue }
    const b = document.createElement('button')
    b.innerHTML = `${icon(it.icon || 'file')}<span>${esc(it.label)}</span>${it.key ? `<span class="k">${esc(it.key)}</span>` : ''}`
    b.disabled = Boolean(it.disabled)
    b.addEventListener('click', () => { m.remove(); it.action() })
    m.appendChild(b)
  }
  document.body.appendChild(m)
  const r = m.getBoundingClientRect()
  m.style.left = `${Math.min(x, window.innerWidth - r.width - 6)}px`
  m.style.top = `${Math.min(y, window.innerHeight - r.height - 6)}px`
  const off = (e) => { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('mousedown', off, true) } }
  setTimeout(() => document.addEventListener('mousedown', off, true))
  return m
}

// ------------------------------------------------------------ 9drive API (same origin through the gateway)
const ACCESS = '9drive.accessToken'
const REFRESH = '9drive.refreshToken'
const USER = '9drive.user'

export function setSession(s) {
  localStorage.setItem(ACCESS, s.accessToken)
  localStorage.setItem(REFRESH, s.refreshToken)
  localStorage.setItem(USER, JSON.stringify(s.user))
}

async function refresh() {
  const rt = localStorage.getItem(REFRESH)
  if (rt) {
    const r = await fetch('/api/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: rt }) })
    if (r.ok) { localStorage.setItem(ACCESS, (await r.json()).accessToken); return true }
  }
  const s = await bridge.invoke('app:session').catch(() => null)
  if (s) { setSession(s); return true }
  return false
}

export async function api(path, { method = 'GET', body, raw = false, retry = true } = {}) {
  const headers = {}
  const t = localStorage.getItem(ACCESS)
  if (t) headers.Authorization = `Bearer ${t}`
  if (body !== undefined && !(body instanceof FormData)) headers['Content-Type'] = 'application/json'
  const res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : (body instanceof FormData ? body : JSON.stringify(body)) })
  if (res.status === 401 && retry && await refresh()) return api(path, { method, body, raw, retry: false })
  if (raw) return res
  if (!res.ok) {
    const e = await res.json().catch(() => ({ message: res.statusText }))
    const err = new Error(e.message || `Request failed (${res.status})`)
    err.code = e.code
    err.status = res.status
    throw err
  }
  return res.json()
}

export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms) } }
