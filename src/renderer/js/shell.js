import { icon } from './icons.js'
import { bridge, $, $$, tip, initTooltips, toast, setSession, api, formatBytes, cleanError } from './lib.js'
import { openHelp, openAbout } from './help.js'

const NAV = {
  dashboard: { icon: 'dashboard', label: 'Dashboard' },
  explorer: { icon: 'explorer', label: 'Explorer' },
  clouds: { icon: 'cloud', label: 'Cloud accounts' },
  tools: { icon: 'tools', label: 'Tools' },
  updates: { icon: 'update', label: 'Updates & settings' },
}
const loaders = {
  explorer: () => import('./explorer.js'),
  clouds: () => import('./clouds-view.js'),
  tools: () => import('./tools-view.js'),
  updates: () => import('./updates-view.js'),
}
const mounted = {}
let currentView = null
export const appState = { info: null }

// ------------------------------------------------------------ theme
function currentTheme() { return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light' }

export function setTheme(theme, { persist = true } = {}) {
  document.documentElement.dataset.theme = theme
  $('#themeToggle').setAttribute('aria-checked', String(theme === 'dark'))
  try { localStorage.setItem('cloudedrive.theme', theme) } catch { /* ignore */ }
  if (persist) bridge.invoke('app:setTheme', theme).catch(() => undefined)
  syncFrameTheme()
  window.dispatchEvent(new CustomEvent('themechange', { detail: theme }))
}

function syncFrameTheme() {
  const doc = frameDoc()
  if (!doc) return
  const theme = currentTheme()
  try { localStorage.setItem('9drive:theme', theme) } catch { /* ignore */ }
  const root = doc.documentElement
  root.classList.toggle('dark', theme === 'dark')
  root.classList.toggle('light', theme !== 'dark')
}

// ------------------------------------------------------------ navigation
export async function showView(name) {
  if (!NAV[name]) name = 'dashboard'
  currentView = name
  $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === name))
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`))
  bridge.invoke('app:setSetting', 'lastView', name).catch(() => undefined)
  if (loaders[name]) {
    const el = $(`#view-${name}`)
    try {
      const mod = await loaders[name]()
      if (!mounted[name]) { mounted[name] = mod; await mod.mount(el) } else mod.activate?.()
    } catch (err) {
      el.innerHTML = `<div class="view-inner"><div class="notice bad"><b>Could not open this view.</b><br>${cleanError(err)}</div></div>`
      console.error(err)
    }
  }
}
window.addEventListener('cloudedrive:navigate', (e) => showView(e.detail))

// ------------------------------------------------------------ dashboard (9drive web app)
const frame = () => $('#dashboardFrame')
function frameDoc() { try { return frame().contentDocument } catch { return null } }

const HINTS = [
  [/^upload/i, 'Upload files from this PC. CloudeDrive stores each file on the connected account with the most free space (change this under Cloud accounts → Upload routing).'],
  [/^new folder|^create folder/i, 'Create a folder. Folders are virtual: they organise files across all your clouds.'],
  [/^sync drive|^sync/i, 'Re-read files from your native Google Drive accounts into CloudeDrive.'],
  [/connect google|add google|google drive account/i, 'Native Google Drive needs your own Google Cloud OAuth client (see Cloud accounts → Google Drive (native)). For one-click sign-in use Cloud accounts → Google Drive (quick connect).'],
  [/^add s3|s3 storage|connect s3/i, 'Connect an S3-compatible bucket (AWS S3, Cloudflare R2, Backblaze B2, Wasabi, MinIO). Also available under Cloud accounts.'],
  [/^share|copy link/i, 'Create a share link. Links point to this PC (localhost), so they only open on this computer.'],
  [/^download/i, 'Download the selected file(s) to this PC.'],
  [/^delete|move to trash/i, 'Move to Trash. Files stay in your cloud until you empty them from Trash.'],
  [/^restore/i, 'Restore from Trash back to its folder.'],
  [/^save/i, 'Save these settings.'],
  [/^refresh|^sync quota/i, 'Refresh storage usage from the providers.'],
  [/^disconnect/i, 'Disconnect this storage account from CloudeDrive. Files already stored in it are not deleted from the cloud.'],
  [/^create key|api key/i, 'API keys let other programs upload into CloudeDrive through POST /api/v1/uploads on this PC.'],
]

function enhanceFrame() {
  const doc = frameDoc()
  if (!doc || !doc.head) return
  syncFrameTheme()
  if (!doc.getElementById('vu3ini-style')) {
    const st = doc.createElement('style')
    st.id = 'vu3ini-style'
    st.textContent = `
      [data-vu3-tip]{position:relative}
      [data-vu3-tip]::after{content:'i';position:absolute;top:-5px;right:-5px;width:13px;height:13px;border-radius:50%;font:italic 700 9px/12px Georgia,serif;text-align:center;
        background:#fff;color:#2563eb;border:1px solid #93b4f5;pointer-events:none;box-shadow:0 1px 2px rgba(0,0,0,.15)}
      .dark [data-vu3-tip]::after{background:#121a2b;color:#7aa2ff;border-color:#2e3d5c}`
    doc.head.appendChild(st)
  }
  const apply = () => {
    for (const el of doc.querySelectorAll('button:not([data-vu3-tip]), a[role="button"]:not([data-vu3-tip])')) {
      const label = (el.textContent || el.getAttribute('aria-label') || '').trim()
      if (!label || label.length > 40) continue
      const hit = HINTS.find(([re]) => re.test(label))
      if (hit) { el.setAttribute('data-vu3-tip', '1'); el.title = hit[1] }
    }
  }
  apply()
  if (!doc.__vu3Observer) {
    doc.__vu3Observer = new (frame().contentWindow.MutationObserver)(() => { apply(); watchLogin() })
    doc.__vu3Observer.observe(doc.body, { childList: true, subtree: true })
    // Keep the shell theme in step if the 9drive theme button is used.
    new (frame().contentWindow.MutationObserver)(() => {
      const dark = doc.documentElement.classList.contains('dark')
      if ((dark ? 'dark' : 'light') !== currentTheme()) setTheme(dark ? 'dark' : 'light')
    }).observe(doc.documentElement, { attributes: true, attributeFilter: ['class'] })
  }
}

let reseeding = false
async function watchLogin() {
  // The desktop app signs in automatically; if the dashboard shows the sign-in page, sign back in.
  const loc = frame().contentWindow?.location
  if (!loc || reseeding || !/^\/(login|register)\/?$/.test(loc.pathname)) return
  reseeding = true
  try {
    const s = await bridge.invoke('app:session')
    if (s) { setSession(s); loc.replace('/all-files') }
  } finally { setTimeout(() => { reseeding = false }, 1500) }
}

function initDashboard() {
  const f = frame()
  f.addEventListener('load', () => { enhanceFrame(); watchLogin() })
  f.src = '/all-files'
}

export function reloadDashboard() { try { frame().contentWindow.location.reload() } catch { /* ignore */ } }

// ------------------------------------------------------------ footer status
async function refreshStatus() {
  try {
    const info = await bridge.invoke('app:info')
    appState.info = info
    const ok = info.services.backend && info.services.mariadb
    $('#footerEngine').innerHTML = `<span class="dot ${ok ? 'ok' : 'bad'}"></span>${ok ? 'Engine running' : 'Engine stopped'}`
    $('#footerEngine').setAttribute('data-tip', `Database: ${info.services.mariadb ? 'running' : 'stopped'} · 9drive engine: ${info.services.backend ? 'running' : 'stopped'} · Cloud bridge: ${info.services['rclone-s3'] ? 'running' : 'idle (no bridged clouds)'}`)
  } catch { /* ignore */ }
}

async function refreshStorage() {
  try {
    const s = await api('/storage/summary')
    $('#footerStorage').textContent = s.accounts.length ? `${formatBytes(s.availableBytes)} free of ${formatBytes(s.totalBytes)} · ${s.accounts.length} account${s.accounts.length > 1 ? 's' : ''}` : 'No storage connected yet'
  } catch { /* ignore */ }
}

// ------------------------------------------------------------ boot
async function boot() {
  initTooltips()
  for (const b of $$('#nav button')) {
    const n = NAV[b.dataset.view]
    b.innerHTML = `${icon(n.icon)}<span>${n.label}</span>`
    b.addEventListener('click', () => showView(b.dataset.view))
  }
  $('#themeSun').innerHTML = icon('sun')
  $('#themeMoon').innerHTML = icon('moon')
  $('#themeTip').innerHTML = tip('Theme: switch between Light and Dark. Applies instantly to every screen, including the dashboard, and is remembered.')
  $('#helpBtn').innerHTML = icon('help')
  $('#aboutBtn').innerHTML = icon('about')
  $('#themeToggle').addEventListener('click', () => setTheme(currentTheme() === 'dark' ? 'light' : 'dark'))
  $('#helpBtn').addEventListener('click', () => openHelp())
  $('#aboutBtn').addEventListener('click', () => openAbout())
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F1') { e.preventDefault(); openHelp() }
    if (e.ctrlKey && /^[1-5]$/.test(e.key)) { e.preventDefault(); showView(Object.keys(NAV)[Number(e.key) - 1]) }
  })
  setTheme(currentTheme(), { persist: true })

  const session = await bridge.invoke('app:session').catch(() => null)
  if (session) setSession(session)
  initDashboard()

  bridge.on('navigate', (v) => showView(v))
  bridge.on('google-connected', ({ ok }) => {
    toast(ok ? 'Google Drive connected' : 'Google Drive connection failed', ok ? 'The new account is now part of your CloudeDrive storage.' : 'Check the Client ID, secret and redirect URI.', ok ? 'ok' : 'bad', 8000)
    reloadDashboard(); refreshStorage()
    window.dispatchEvent(new Event('cloudedrive:clouds-changed'))
  })
  bridge.on('oauth-external', () => toast('Continue in your web browser', 'Sign in on the page that just opened in your browser, then come back here.', 'info', 9000))
  bridge.on('clouds-changed', () => { refreshStorage(); window.dispatchEvent(new Event('cloudedrive:clouds-changed')) })
  bridge.on('service-crashed', ({ name }) => toast('A background service stopped', `${name} stopped unexpectedly and is being restarted.`, 'warn', 8000))
  bridge.on('service-restored', () => toast('Service restored', 'CloudeDrive is running again.', 'ok'))
  bridge.on('core-updated', () => { reloadDashboard(); refreshStatus() })

  const last = await bridge.invoke('app:getSetting', 'lastView').catch(() => null)
  await showView(last || 'dashboard')
  refreshStatus(); refreshStorage()
  setInterval(refreshStatus, 10000)
  setInterval(refreshStorage, 60000)
  // Daily update check (quietly; shows a notice only when something new exists).
  setTimeout(async () => {
    if (appState.info?.isSelfTest) return
    try { (await import('./updates-view.js')).autoCheck() } catch { /* ignore */ }
  }, 20000)
  window.__cloudedrive = { showView, setTheme, appState }
}

boot().catch((e) => { console.error(e); toast('Startup problem', cleanError(e), 'bad', 0) })
