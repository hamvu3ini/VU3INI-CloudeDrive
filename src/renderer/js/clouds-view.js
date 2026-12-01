import { icon, providerLogo } from './icons.js'
import { bridge, $, $$, esc, tip, toast, modal, confirmDialog, api, formatBytes, formatDate, cleanError } from './lib.js'

let root = null
let providers = []

const ROUTING = [
  ['most_available', 'Most free space', 'Each upload goes to the account with the most free space. Best for filling all clouds evenly.'],
  ['round_robin', 'Round robin', 'Accounts take turns receiving uploads.'],
  ['priority', 'Priority order', 'Fill accounts in the order listed below (the first account with enough space wins).'],
]

async function load() {
  const [accounts, summary, clouds, policy] = await Promise.all([
    api('/connected-accounts').then((r) => r.accounts),
    api('/storage/summary'),
    bridge.invoke('clouds:list'),
    api('/storage/routing-policy').then((r) => r.policy).catch(() => ({ mode: 'most_available', priorityAccountIds: [] })),
  ])
  return { accounts, summary, clouds, policy }
}

function usageBar(total, used) {
  if (!total || Number(total) <= 0) return `<div class="small muted">${formatBytes(used)} used · capacity not reported (treated as unlimited)</div>`
  const pct = Math.min(100, (Number(used) / Number(total)) * 100)
  return `<div class="bar ${pct > 90 ? 'bad' : pct > 75 ? 'warn' : ''}" title="${pct.toFixed(1)}% used"><i style="width:${pct}%"></i></div>
    <div class="small muted" style="margin-top:3px">${formatBytes(Number(total) - Number(used))} free of ${formatBytes(total)}</div>`
}

async function render() {
  root.innerHTML = `<div class="view-inner"><h1>Cloud accounts</h1><p class="lead">Loading…</p></div>`
  let d
  try { d = await load() } catch (err) {
    root.innerHTML = `<div class="view-inner"><h1>Cloud accounts</h1><div class="notice bad">${esc(cleanError(err))}</div></div>`
    return
  }
  const byAccount = new Map(d.clouds.map((c) => [c.connectedAccountId, c]))
  const s = d.summary
  const usedPct = Number(s.totalBytes) ? (Number(s.usedBytes) / Number(s.totalBytes)) * 100 : 0
  root.innerHTML = `<div class="view-inner">
    <div class="row"><h1>Cloud accounts</h1>${tip('Every account here adds its space to one combined CloudeDrive. Files are stored in a “CloudeDrive” folder inside each cloud.')}
      <span class="right"></span><button class="btn" id="cvRefresh" data-tip="Re-read free space from every provider now (done automatically every 30 minutes).">${icon('refresh')}Refresh</button></div>
    <p class="lead">Connect as many accounts as you like — CloudeDrive presents them as one drive.</p>

    <div class="cards" style="margin-bottom:18px">
      <div class="card stat"><span>Combined capacity ${tip('Sum of the capacity of all accounts that report one.')}</span><b>${formatBytes(s.totalBytes)}</b></div>
      <div class="card stat"><span>Used ${tip('Space used by CloudeDrive files (and other files for providers that report whole-account usage).')}</span><b>${formatBytes(s.usedBytes)}</b><div class="bar"><i style="width:${usedPct}%"></i></div></div>
      <div class="card stat"><span>Free ${tip('Space still available for uploads across all accounts.')}</span><b>${formatBytes(s.availableBytes)}</b></div>
      <div class="card stat"><span>Accounts ${tip('Number of connected storage accounts.')}</span><b>${d.accounts.length}</b></div>
    </div>

    <div class="card" style="margin-bottom:18px">
      <h2>Connected storage ${tip('Browse opens the whole cloud in Explorer. Refresh re-reads free space. Remove disconnects the account (files stay in that cloud).')}</h2>
      ${d.accounts.length ? d.accounts.map((a) => {
        const c = byAccount.get(a.id)
        const type = c ? c.type : a.provider
        const sa = a.storageAccount || {}
        const name = c ? c.displayName : (a.displayName || a.email)
        const sub = c ? `${c.providerLabel} · via CloudeDrive connector` : a.provider === 'google_drive' ? `Google Drive (native) · ${a.email}` : `S3-compatible bucket · ${a.email}`
        return `<div class="acct" data-acc="${a.id}">
          ${providerLogo(type)}
          <div style="min-width:0"><div class="row"><b style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(name)}</b>
            ${a.status === 'connected' ? '<span class="pill ok">Connected</span>' : `<span class="pill bad">${esc(a.status)}</span>`}
            ${c?.lastError ? `<span class="pill warn" title="${esc(c.lastError)}">Check</span>` : ''}</div>
            <div class="small muted" style="margin:2px 0 6px">${esc(sub)}${sa.lastSyncedAt ? ` · updated ${formatDate(sa.lastSyncedAt)}` : ''}</div>
            ${usageBar(sa.totalBytes, sa.usedBytes)}</div>
          <div class="row">
            ${c ? `<button class="btn sm" data-browse="${c.remote}" data-tip="Open this whole cloud in Explorer.">${icon('explorer')}Browse</button>` : ''}
            <button class="btn sm" data-sync="${a.id}" data-tip="Refresh free space for this account.">${icon('refresh')}</button>
            <button class="btn sm danger" data-remove="${a.id}" data-remote="${c?.remote || ''}" data-tip="Disconnect this account from CloudeDrive. Files already stored in it are not deleted.">${icon('trash')}Remove</button>
          </div></div>`
      }).join('') : `<div class="notice">No storage connected yet. Choose a provider below to add your first cloud.</div>`}
    </div>

    <div class="card" style="margin-bottom:18px">
      <h2>Add storage ${tip('Pick a provider. Browser sign-in providers open your web browser; others ask for server details.')}</h2>
      <div class="provider-grid" id="provGrid">
        ${providers.map((p) => `<button class="provider" data-prov="${p.type}" data-tip="${esc(p.note || `Connect ${p.label}.`)}">${providerLogo(p.type)}<span><b>${esc(p.label)}</b><small>${p.auth === 'oauth' ? 'Sign in with browser' : 'Enter details'}</small></span></button>`).join('')}
        <button class="provider" data-native="google" data-tip="Use the 9drive engine's own Google Drive integration. Requires a Google Cloud OAuth client (free).">${providerLogo('google_drive')}<span><b>Google Drive (native)</b><small>Your own Google Cloud app</small></span></button>
        <button class="provider" data-native="s3" data-tip="AWS S3, Cloudflare R2, Backblaze B2, Wasabi, MinIO and other S3-compatible services.">${providerLogo('s3')}<span><b>S3-compatible bucket</b><small>Access key + secret</small></span></button>
      </div>
    </div>

    <div class="card">
      <h2>Upload routing ${tip('Decides which account receives each new upload.')}</h2>
      <div class="row wrap" style="gap:16px;margin-bottom:10px">
        ${ROUTING.map(([v, l, t]) => `<label class="check"><input type="radio" name="route" value="${v}" ${d.policy.mode === v ? 'checked' : ''}> ${l} ${tip(t)}</label>`).join('')}
      </div>
      <div id="prioBox" class="${d.policy.mode === 'priority' ? '' : 'hidden'}">
        <div class="small muted" style="margin-bottom:6px">Order (first = filled first):</div>
        <div class="order-list" id="prioList"></div>
      </div>
      <div class="row" style="margin-top:12px"><button class="btn primary" id="routeSave">Save routing</button></div>
    </div></div>`

  // priority list
  let order = [...d.policy.priorityAccountIds.filter((id) => d.accounts.some((a) => a.id === id)), ...d.accounts.map((a) => a.id).filter((id) => !d.policy.priorityAccountIds.includes(id))]
  const nameOf = (id) => { const a = d.accounts.find((x) => x.id === id); const c = byAccount.get(id); return c ? c.displayName : (a?.displayName || a?.email || id) }
  const drawPrio = () => {
    $('#prioList', root).innerHTML = order.map((id, i) => `<div><span class="grow">${esc(nameOf(id))}</span>
      <button class="btn sm ghost" data-up="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">▲</button><button class="btn sm ghost" data-down="${i}" ${i === order.length - 1 ? 'disabled' : ''} aria-label="Move down">▼</button></div>`).join('')
    $$('[data-up]', root).forEach((b) => b.addEventListener('click', () => { const i = Number(b.dataset.up); [order[i - 1], order[i]] = [order[i], order[i - 1]]; drawPrio() }))
    $$('[data-down]', root).forEach((b) => b.addEventListener('click', () => { const i = Number(b.dataset.down); [order[i + 1], order[i]] = [order[i], order[i + 1]]; drawPrio() }))
  }
  drawPrio()
  $$('input[name=route]', root).forEach((r) => r.addEventListener('change', () => $('#prioBox', root).classList.toggle('hidden', r.value !== 'priority' || !r.checked)))
  $('#routeSave', root).addEventListener('click', async () => {
    const mode = $('input[name=route]:checked', root).value
    try { await api('/storage/routing-policy', { method: 'PATCH', body: { mode, priorityAccountIds: mode === 'priority' ? order : [] } }); toast('Upload routing saved', ROUTING.find((x) => x[0] === mode)[1], 'ok') } catch (err) { toast('Could not save routing', cleanError(err), 'bad') }
  })

  $('#cvRefresh', root).addEventListener('click', async () => {
    const t = toast('Refreshing free space…', '', 'info', 0)
    try { await bridge.invoke('clouds:sync'); for (const a of d.accounts.filter((x) => !byAccount.has(x.id))) await api(`/connected-accounts/${a.id}/sync-quota`, { method: 'POST' }).catch(() => undefined) } catch (err) { toast('Refresh failed', cleanError(err), 'bad') }
    t.remove(); render()
  })
  $$('[data-sync]', root).forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true
    const id = b.dataset.sync
    try { if (byAccount.has(id)) await bridge.invoke('clouds:sync'); else await api(`/connected-accounts/${id}/sync-quota`, { method: 'POST' }) } catch (err) { toast('Refresh failed', cleanError(err), 'bad') }
    render()
  }))
  $$('[data-remove]', root).forEach((b) => b.addEventListener('click', async () => {
    const id = b.dataset.remove
    if (!await confirmDialog('Remove this account?', `Disconnect “${nameOf(id)}” from CloudeDrive? Files already stored in that cloud stay there, but they will no longer appear in your CloudeDrive library.`, { ok: 'Remove', danger: true })) return
    try {
      if (b.dataset.remote) await bridge.invoke('clouds:remove', b.dataset.remote)
      else await api(`/connected-accounts/${id}`, { method: 'DELETE' })
      toast('Account removed', '', 'ok')
    } catch (err) { toast('Could not remove', cleanError(err), 'bad') }
    render()
  }))
  $$('[data-browse]', root).forEach((b) => b.addEventListener('click', async () => {
    window.dispatchEvent(new CustomEvent('cloudedrive:navigate', { detail: 'explorer' }))
    const mod = await import('./explorer.js')
    setTimeout(() => mod.browseCloud?.(b.dataset.browse), 150)
  }))
  $$('[data-prov]', root).forEach((b) => b.addEventListener('click', () => addProvider(b.dataset.prov)))
  $('[data-native="google"]', root).addEventListener('click', nativeGoogle)
  $('[data-native="s3"]', root).addEventListener('click', addS3)
}

// ------------------------------------------------------------ add flows
async function addProvider(type) {
  const p = providers.find((x) => x.type === type)
  const fields = p.fields || []
  let values = {}
  if (fields.length || p.auth === 'oauth') {
    const body = document.createElement('div')
    body.className = 'stack'
    body.innerHTML = `${p.auth === 'oauth' ? `<div class="notice">Your web browser will open so you can sign in to <b>${esc(p.label)}</b> and allow access. Come back here afterwards — the account is added automatically.</div>` : ''}
      ${p.note ? `<p class="muted small" style="margin:0">${esc(p.note)}</p>` : ''}
      ${fields.map((f) => `<label class="field"><span class="lbl">${esc(f.label)}${f.required ? ' *' : ''} ${f.help ? tip(f.help) : ''}</span>
        ${f.type === 'select' ? `<select class="input" data-k="${f.key}">${f.options.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select>`
          : f.type === 'folder' ? `<div class="row"><input class="input grow" data-k="${f.key}" placeholder="Choose a folder…"><button type="button" class="btn" data-browsefor="${f.key}">Browse…</button></div>`
          : `<input class="input" data-k="${f.key}" type="${f.type === 'password' ? 'password' : 'text'}" placeholder="${esc(f.placeholder || '')}" autocomplete="off">`}</label>`).join('')}`
    $$('[data-browsefor]', body).forEach((b) => b.addEventListener('click', async () => {
      const [dir] = await bridge.invoke('dialog:open', { title: 'Choose folder', properties: ['openDirectory', 'createDirectory'] }) || []
      if (dir) $(`[data-k="${b.dataset.browsefor}"]`, body).value = dir
    }))
    const ok = await modal({
      title: `Add ${p.label}`, body,
      buttons: [{ label: 'Cancel', value: null }, {
        label: p.auth === 'oauth' ? 'Sign in with browser' : 'Connect', kind: 'primary',
        validate: (bd) => { for (const f of fields) if (f.required && !$(`[data-k="${f.key}"]`, bd).value.trim()) { toast(`${f.label} is required`, '', 'warn'); return false } return true },
        value: (bd) => Object.fromEntries($$('[data-k]', bd).map((el) => [el.dataset.k, el.value])),
      }],
    })
    if (!ok) return
    values = ok
  }
  const waiting = modal({
    title: `Connecting ${p.label}…`,
    body: `<div class="stack"><p>${p.auth === 'oauth' ? 'Finish signing in on the page that opened in your web browser. This window closes automatically when done.' : 'Checking access and preparing the CloudeDrive folder…'}</p><div class="bar"><i style="width:40%;animation:none"></i></div></div>`,
    buttons: [{ label: 'Cancel', value: 'cancel' }],
  })
  let finished = false
  waiting.then((v) => { if (v === 'cancel' && !finished) bridge.invoke('clouds:cancelAuth') })
  try {
    const cloud = await bridge.invoke('clouds:add', type, values)
    finished = true
    $$('.modal-backdrop').forEach((m) => m.remove())
    toast(`${p.label} connected`, cloud.displayName, 'ok', 7000)
  } catch (err) {
    finished = true
    $$('.modal-backdrop').forEach((m) => m.remove())
    toast(`Could not connect ${p.label}`, cleanError(err), 'bad', 12000)
  }
  render()
}

async function nativeGoogle() {
  let st
  try { st = await bridge.invoke('google:status') } catch (err) { toast('Could not read Google settings', cleanError(err), 'bad'); return }
  const copy = (v) => `<div class="row"><input class="input grow mono" readonly value="${esc(v)}"><button class="btn sm" data-copy="${esc(v)}">${icon('copy')}Copy</button></div>`
  const body = document.createElement('div')
  body.className = 'stack'
  body.innerHTML = `
    <div class="notice">Tip: <b>Google Drive (quick connect)</b> needs no setup. Use this native option if you prefer your own Google Cloud app (higher rate limits, your own branding).</div>
    <ol class="small" style="margin:0;padding-left:18px;color:var(--text-2)">
      <li>Open <a href="#" data-ext="https://console.cloud.google.com/apis/library/drive.googleapis.com">Google Cloud Console</a>, create a project and <b>enable the Google Drive API</b>.</li>
      <li>Set up the <b>OAuth consent screen</b> (External) and add your Google account as a test user.</li>
      <li>Create <b>Credentials → OAuth client ID → Web application</b> with these values:</li></ol>
    <label class="field"><span class="lbl">Authorised JavaScript origin ${tip('Paste this into “Authorised JavaScript origins”.')}</span>${copy(st.origin)}</label>
    <label class="field"><span class="lbl">Authorised redirect URI ${tip('Paste this into “Authorised redirect URIs”. It must match exactly.')}</span>${copy(st.redirectUri)}</label>
    <label class="field"><span class="lbl">Client ID ${tip('Ends with .apps.googleusercontent.com')}</span><input class="input" id="gId" value="${esc(st.clientId || '')}" placeholder="1234-abc.apps.googleusercontent.com"></label>
    <label class="field"><span class="lbl">Client secret ${tip(st.configured ? 'Leave empty to keep the saved secret.' : 'The client secret shown when the OAuth client was created.')}</span><input class="input" id="gSecret" type="password" placeholder="${st.configured ? '(saved — leave empty to keep)' : ''}" autocomplete="off"></label>
    ${st.configured ? '<div class="pill ok" style="justify-self:start">Credentials saved</div>' : ''}`
  $$('[data-copy]', body).forEach((b) => b.addEventListener('click', () => { navigator.clipboard.writeText(b.dataset.copy); toast('Copied', b.dataset.copy, 'ok', 2500) }))
  $$('[data-ext]', body).forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); bridge.invoke('app:openExternal', a.dataset.ext) }))
  const action = await modal({
    title: 'Google Drive (native)', body, wide: true,
    buttons: [{ label: 'Cancel', value: null }, { label: 'Save', value: 'save' }, { label: 'Save & connect account', kind: 'primary', value: 'connect' }],
    onMount: () => {},
  }).then((v) => v && ({ v, id: $('#gId', body).value.trim(), secret: $('#gSecret', body).value.trim() }))
  if (!action) return
  try {
    if (action.id && (action.id !== st.clientId || action.secret)) await bridge.invoke('google:save', { clientId: action.id, clientSecret: action.secret })
    else if (!st.configured) throw new Error('Enter the Client ID and secret first.')
    if (action.v === 'connect') {
      await bridge.invoke('google:connect')
      toast('Continue in your web browser', 'Choose your Google account and allow access. CloudeDrive updates automatically when you finish.', 'info', 12000)
    } else toast('Google credentials saved', '', 'ok')
  } catch (err) { toast('Google Drive setup failed', cleanError(err), 'bad', 10000) }
}

async function addS3() {
  const body = `<div class="stack">
    <label class="field"><span class="lbl">Display name * ${tip('Any name to recognise this storage, e.g. “Backblaze backup”.')}</span><input class="input" id="s3Name"></label>
    <div class="row" style="gap:10px"><label class="field grow"><span class="lbl">Bucket * ${tip('The bucket must already exist.')}</span><input class="input" id="s3Bucket"></label>
    <label class="field grow"><span class="lbl">Region * ${tip('For example us-east-1. For R2 use “auto”.')}</span><input class="input" id="s3Region" value="us-east-1"></label></div>
    <label class="field"><span class="lbl">Endpoint URL ${tip('Leave empty for Amazon S3. Examples: https://<account>.r2.cloudflarestorage.com, https://s3.us-west-004.backblazeb2.com')}</span><input class="input" id="s3Endpoint" placeholder="https://…"></label>
    <div class="row" style="gap:10px"><label class="field grow"><span class="lbl">Access key ID *</span><input class="input" id="s3Key" autocomplete="off"></label>
    <label class="field grow"><span class="lbl">Secret access key *</span><input class="input" id="s3Secret" type="password" autocomplete="off"></label></div>
    <label class="field"><span class="lbl">Capacity limit (GB) ${tip('S3 has no fixed size. Set how much CloudeDrive may use here so uploads are balanced; leave empty for unlimited.')}</span><input class="input" id="s3Quota" type="number" min="1"></label></div>`
  const v = await modal({
    title: 'Add S3-compatible bucket', body,
    buttons: [{ label: 'Cancel', value: null }, { label: 'Connect', kind: 'primary', value: (bd) => ({ name: $('#s3Name', bd).value.trim(), bucket: $('#s3Bucket', bd).value.trim(), region: $('#s3Region', bd).value.trim(), endpoint: $('#s3Endpoint', bd).value.trim(), accessKeyId: $('#s3Key', bd).value.trim(), secretAccessKey: $('#s3Secret', bd).value.trim(), quota: $('#s3Quota', bd).value }) }],
  })
  if (!v) return
  try {
    await api('/connected-accounts/s3', { method: 'POST', body: { name: v.name, bucket: v.bucket, region: v.region, endpoint: v.endpoint, accessKeyId: v.accessKeyId, secretAccessKey: v.secretAccessKey, forcePathStyle: Boolean(v.endpoint), quotaBytes: v.quota ? String(Math.round(Number(v.quota) * 1024 ** 3)) : null } })
    toast('S3 storage connected', v.name, 'ok')
  } catch (err) { toast('Could not connect S3', cleanError(err), 'bad', 10000) }
  render()
}

export async function mount(el) {
  root = el
  providers = await bridge.invoke('clouds:providers')
  window.addEventListener('cloudedrive:clouds-changed', () => { if (root.classList.contains('active')) render() })
  await render()
}
export function activate() { render() }
