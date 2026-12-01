import { icon, fileIcon, folderIcon, fileType, providerLogo } from './icons.js'
import { bridge, $, $$, esc, tip, toast, modal, confirmDialog, promptDialog, contextMenu, api, formatBytes, formatDate, runJob, cleanError, debounce } from './lib.js'

// ------------------------------------------------------------ state
const S = {
  mode: 'library', // library | quick | cloud
  folderId: null,
  quick: null,
  cloud: null,
  cloudPath: '',
  files: [], folders: [], accounts: [], clouds: [],
  items: [],
  sel: new Set(),
  anchor: null,
  sort: { key: 'name', dir: 1 },
  view: 'details',
  preview: false,
  search: '',
  scope: 'folder',
  filters: { type: '', min: '', max: '', from: '', to: '', account: '' },
  showFilters: false,
  back: [], fwd: [],
  expanded: new Set(),
  loading: false,
}
let root = null
const thumbCache = new Map()

const QUICK = {
  recent: { label: 'Recent', icon: 'clock', test: (f) => Date.now() - new Date(f.updatedAt || f.createdAt) < 30 * 864e5 },
  images: { label: 'Pictures', icon: 'image', test: (f) => fileType(f.name, f.mimeType).icon === 'image' },
  videos: { label: 'Videos', icon: 'video', test: (f) => fileType(f.name, f.mimeType).icon === 'video' },
  audio: { label: 'Music', icon: 'audio', test: (f) => fileType(f.name, f.mimeType).icon === 'audio' },
  docs: { label: 'Documents', icon: 'doc', test: (f) => ['doc', 'pdf', 'sheet', 'code'].includes(fileType(f.name, f.mimeType).icon) },
  archives: { label: 'Archives', icon: 'zip', test: (f) => fileType(f.name, f.mimeType).icon === 'zip' },
  large: { label: 'Large files (100 MB+)', icon: 'big', test: (f) => Number(f.sizeBytes) >= 100 * 1048576 },
}

const TYPE_FILTERS = [['', 'Any type'], ['image', 'Pictures'], ['video', 'Videos'], ['audio', 'Music'], ['pdf', 'PDF'], ['doc', 'Documents'], ['sheet', 'Spreadsheets'], ['zip', 'Archives'], ['code', 'Code / data'], ['file', 'Other']]
const isArchive = (name) => /\.(zip|7z|rar|tar|gz|tgz)$/i.test(name)

// ------------------------------------------------------------ data
async function loadLibrary() {
  S.loading = true
  renderStatus()
  try {
    const [f, d, a, c] = await Promise.all([api('/files'), api('/folders?all=1'), api('/connected-accounts'), bridge.invoke('clouds:list')])
    S.files = f.files
    S.folders = d.folders
    S.accounts = a.accounts
    S.clouds = c
  } catch (err) {
    toast('Could not load your library', cleanError(err), 'bad')
  } finally { S.loading = false }
}

function accountLabel(id) {
  const c = S.clouds.find((x) => x.connectedAccountId === id)
  if (c) return c.displayName
  const a = S.accounts.find((x) => x.id === id)
  return a ? (a.displayName ? `${a.displayName}` : a.email) : '—'
}

function folderPath(id) {
  const parts = []
  let cur = S.folders.find((f) => f.id === id)
  let guard = 0
  while (cur && guard++ < 64) { parts.unshift(cur); cur = S.folders.find((f) => f.id === cur.parentId) }
  return parts
}

function descendantsOf(id) {
  const out = new Set([id])
  let changed = true
  while (changed) {
    changed = false
    for (const f of S.folders) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) { out.add(f.id); changed = true }
  }
  return out
}

const fileEntry = (f) => ({
  key: `f:${f.id}`, kind: 'file', id: f.id, name: f.name, size: Number(f.sizeBytes), modified: f.updatedAt || f.createdAt, mime: f.mimeType,
  type: fileType(f.name, f.mimeType).label, cloud: accountLabel(f.connectedAccountId), location: folderPath(f.folderId).map((x) => x.name).join(' › ') || 'CloudeDrive', raw: f,
})
const folderEntry = (d) => ({
  key: `d:${d.id}`, kind: 'folder', id: d.id, name: d.name, size: null, modified: d.updatedAt, type: 'File folder', cloud: '', location: folderPath(d.parentId).map((x) => x.name).join(' › ') || 'CloudeDrive', raw: d,
})

function wildcard(q) {
  if (!/[*?]/.test(q)) { const l = q.toLowerCase(); return (s) => s.toLowerCase().includes(l) }
  const re = new RegExp(`^${q.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i')
  return (s) => re.test(s)
}

function passFilters(e) {
  const F = S.filters
  if (e.kind === 'folder') return !F.type && !F.min && !F.max && !F.account
  if (F.type && fileType(e.name, e.mime).icon !== F.type) return false
  if (F.min && e.size < Number(F.min) * 1048576) return false
  if (F.max && e.size > Number(F.max) * 1048576) return false
  if (F.from && new Date(e.modified) < new Date(F.from)) return false
  if (F.to && new Date(e.modified) > new Date(F.to + 'T23:59:59')) return false
  if (F.account && e.raw.connectedAccountId !== F.account) return false
  return true
}

const filtersActive = () => Object.values(S.filters).some(Boolean)

async function computeItems() {
  let items = []
  if (S.mode === 'cloud') {
    try {
      const list = await bridge.invoke('clouds:browse', S.cloud, S.cloudPath)
      items = list.map((e) => ({ key: `c:${e.path}`, kind: e.isDir ? 'folder' : 'file', id: e.path, path: e.path, name: e.name, size: e.isDir ? null : e.size, modified: e.modTime, mime: e.mimeType, type: e.isDir ? 'File folder' : fileType(e.name, e.mimeType).label, cloud: '', location: '' }))
    } catch (err) { toast('Could not list this cloud', cleanError(err), 'bad', 8000) }
    if (S.search) { const m = wildcard(S.search); items = items.filter((e) => m(e.name)) }
  } else if (S.mode === 'quick') {
    items = S.files.filter(QUICK[S.quick].test).map(fileEntry)
    if (S.search) { const m = wildcard(S.search); items = items.filter((e) => m(e.name)) }
  } else if (S.search || filtersActive()) {
    const m = S.search ? wildcard(S.search) : () => true
    const scope = S.scope === 'all' || !S.folderId ? null : descendantsOf(S.folderId)
    const inScope = (fid) => !scope || (fid && scope.has(fid))
    items = [
      ...S.folders.filter((d) => m(d.name) && (S.scope === 'all' || !S.folderId ? true : scope.has(d.parentId))).map(folderEntry),
      ...S.files.filter((f) => m(f.name) && (S.scope === 'all' || !S.folderId ? true : inScope(f.folderId))).map(fileEntry),
    ]
  } else {
    items = [
      ...S.folders.filter((d) => (d.parentId || null) === S.folderId).map(folderEntry),
      ...S.files.filter((f) => (f.folderId || null) === S.folderId).map(fileEntry),
    ]
  }
  if (S.mode !== 'cloud') items = items.filter(passFilters)
  sortItems(items)
  S.items = items
  for (const k of [...S.sel]) if (!items.find((i) => i.key === k)) S.sel.delete(k)
}

function sortItems(items) {
  const { key, dir } = S.sort
  const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  items.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1
    let r = 0
    if (key === 'size') r = (a.size ?? -1) - (b.size ?? -1)
    else if (key === 'modified') r = new Date(a.modified || 0) - new Date(b.modified || 0)
    else r = coll.compare(String(a[key] ?? ''), String(b[key] ?? ''))
    if (r === 0 && key !== 'name') r = coll.compare(a.name, b.name)
    return r * dir
  })
}

// ------------------------------------------------------------ navigation
function snapshot() { return { mode: S.mode, folderId: S.folderId, quick: S.quick, cloud: S.cloud, cloudPath: S.cloudPath } }
async function go(loc, { push = true } = {}) {
  if (push) { S.back.push(snapshot()); S.fwd = [] }
  Object.assign(S, { mode: 'library', folderId: null, quick: null, cloud: null, cloudPath: '' }, loc)
  S.sel.clear()
  S.anchor = null
  if (S.mode === 'library' && S.folderId) for (const f of folderPath(S.folderId)) S.expanded.add(f.id)
  await refresh({ reload: false })
}
async function goBack() { const p = S.back.pop(); if (!p) return; S.fwd.push(snapshot()); await go(p, { push: false }) }
async function goForward() { const n = S.fwd.pop(); if (!n) return; S.back.push(snapshot()); await go(n, { push: false }) }
async function goUp() {
  if (S.mode === 'cloud' && S.cloudPath) return go({ mode: 'cloud', cloud: S.cloud, cloudPath: S.cloudPath.includes('/') ? S.cloudPath.slice(0, S.cloudPath.lastIndexOf('/')) : '' })
  if (S.mode === 'library' && S.folderId) return go({ folderId: S.folders.find((f) => f.id === S.folderId)?.parentId || null })
}

export async function refresh({ reload = true } = {}) {
  if (reload && S.mode !== 'cloud') await loadLibrary()
  await computeItems()
  render()
}

// ------------------------------------------------------------ rendering
function renderToolbar() {
  const lib = S.mode !== 'cloud'
  const one = S.sel.size === 1
  const any = S.sel.size > 0
  const selItems = selected()
  const oneArchive = one && selItems[0].kind === 'file' && isArchive(selItems[0].name)
  // Secondary commands show only their icon (the tooltip names them) so the toolbar fits on one line.
  const COMPACT = new Set(['tbRename', 'tbMove', 'tbDelete', 'tbShare', 'tbProps', 'tbPreview', 'tbUploadDir'])
  const B = (id, ic, label, t, dis = false) => `<button class="tb" id="${id}" ${dis ? 'disabled' : ''} data-tip="${esc(label && COMPACT.has(id) ? `${label}: ${t}` : t)}" aria-label="${esc(label || t)}">${icon(ic)}${label && !COMPACT.has(id) ? `<span>${label}</span>` : ''}</button>`
  $('.ex-toolbar', root).innerHTML = `
    ${B('tbBack', 'back', '', 'Back (Alt+Left)', !S.back.length)}${B('tbFwd', 'fwd', '', 'Forward (Alt+Right)', !S.fwd.length)}${B('tbUp', 'up', '', 'Up one level (Alt+Up)', !(S.folderId || S.cloudPath))}${B('tbRefresh', 'refresh', '', 'Refresh (F5)')}
    <span class="sep"></span>
    ${B('tbNew', 'folderPlus', 'New folder', 'Create a new folder here (Ctrl+N)', S.mode === 'quick')}
    ${B('tbUpload', 'upload', 'Upload', 'Upload files from this PC into the current folder. You can also drag files from Windows into the list.', S.mode === 'quick')}
    ${B('tbUploadDir', 'folder', 'Upload folder', 'Upload a whole folder from this PC, keeping its structure.', S.mode === 'quick')}
    ${B('tbDownload', 'download', 'Download', 'Download the selected items to a folder on this PC.', !any)}
    <span class="sep"></span>
    ${B('tbRename', 'rename', 'Rename', 'Rename the selected item (F2).', !one)}
    ${B('tbMove', 'move', 'Move to', 'Move the selected items to another CloudeDrive folder.', !any || !lib)}
    ${B('tbDelete', 'trash', 'Delete', lib ? 'Move the selected items to Trash (Del). Restore them from Trash in the Dashboard.' : 'Permanently delete the selected items from this cloud.', !any)}
    <span class="sep"></span>
    ${B('tbZip', 'zip', 'Add to archive', 'Compress the selection into ZIP, 7z, TAR or RAR (with optional password).', !any || !lib)}
    ${B('tbUnzip', 'unzip', 'Extract', 'Extract the selected archive (ZIP, 7z, RAR, TAR, GZ) into CloudeDrive or this PC.', !oneArchive || !lib)}
    ${lib ? B('tbShare', 'link', 'Share link', 'Copy a share link for the selected file (works on this PC).', !(one && selItems[0].kind === 'file')) : B('tbImport', 'copy', 'Copy to CloudeDrive', 'Copy the selected files from this cloud into your unified CloudeDrive library.', !any)}
    ${B('tbProps', 'props', 'Properties', 'Show details of the selection.', !any)}
    <span class="right"></span>
    ${B('tbView', S.view === 'details' ? 'grid' : 'list', S.view === 'details' ? 'Icons' : 'Details', 'Switch between Details (sortable columns) and Large icons with photo thumbnails.')}
    ${B('tbPreview', 'preview', 'Preview', 'Show or hide the preview pane (Alt+P).')}`
  const on = (id, fn) => $(`#${id}`, root)?.addEventListener('click', fn)
  on('tbBack', goBack); on('tbFwd', goForward); on('tbUp', goUp); on('tbRefresh', () => refresh())
  on('tbNew', newFolder); on('tbUpload', () => uploadPick(false)); on('tbUploadDir', () => uploadPick(true)); on('tbDownload', downloadSel)
  on('tbRename', renameSel); on('tbMove', moveSel); on('tbDelete', deleteSel); on('tbZip', archiveSel); on('tbUnzip', extractSel)
  on('tbShare', shareSel); on('tbImport', importSel); on('tbProps', propsSel)
  on('tbView', () => { S.view = S.view === 'details' ? 'icons' : 'details'; bridge.invoke('app:setSetting', 'explorerView', S.view); render() })
  on('tbPreview', () => { S.preview = !S.preview; bridge.invoke('app:setSetting', 'explorerPreview', S.preview); render() })
}

function renderAddress() {
  const crumbs = []
  if (S.mode === 'cloud') {
    const c = S.clouds.find((x) => x.remote === S.cloud)
    crumbs.push({ label: c?.displayName || 'Cloud', loc: { mode: 'cloud', cloud: S.cloud, cloudPath: '' } })
    let acc = ''
    for (const part of S.cloudPath.split('/').filter(Boolean)) { acc = acc ? `${acc}/${part}` : part; crumbs.push({ label: part, loc: { mode: 'cloud', cloud: S.cloud, cloudPath: acc } }) }
  } else if (S.mode === 'quick') {
    crumbs.push({ label: 'Quick access', loc: null }, { label: QUICK[S.quick].label, loc: { mode: 'quick', quick: S.quick } })
  } else {
    crumbs.push({ label: 'CloudeDrive', loc: { folderId: null } })
    for (const f of folderPath(S.folderId)) crumbs.push({ label: f.name, loc: { folderId: f.id } })
  }
  const cr = $('.crumbs', root)
  cr.innerHTML = crumbs.map((c, i) => `${i ? `<span class="chev">${icon('chevRight', 'ficon').replace('ficon', '" style="width:12px;height:12px')}</span>` : ''}<button data-i="${i}">${esc(c.label)}</button>`).join('')
  $$('button', cr).forEach((b) => b.addEventListener('click', () => { const c = crumbs[Number(b.dataset.i)]; if (c.loc) go(c.loc) }))
  const sb = $('#exSearch', root)
  if (document.activeElement !== sb) sb.value = S.search
  $('#exScope', root).value = S.scope
  $('#exScope', root).disabled = S.mode !== 'library'
  $('#exFilterBtn', root).classList.toggle('primary', filtersActive())
}

function treeFolder(parentId, depth) {
  const kids = S.folders.filter((f) => (f.parentId || null) === parentId).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  return kids.map((f) => {
    const hasKids = S.folders.some((x) => x.parentId === f.id)
    const open = S.expanded.has(f.id)
    const active = S.mode === 'library' && S.folderId === f.id
    return `<div class="tree-item ${active ? 'active' : ''}" data-folder="${f.id}" style="padding-left:${8 + depth * 14}px" draggable="true">
      <span class="tw" data-toggle="${f.id}">${hasKids ? icon(open ? 'chevDown' : 'chevRight') : ''}</span>${folderIcon()}<span class="lbl">${esc(f.name)}</span></div>
      ${open ? treeFolder(f.id, depth + 1) : ''}`
  }).join('')
}

function renderTree() {
  const t = $('.ex-tree', root)
  const libActive = S.mode === 'library' && !S.folderId
  t.innerHTML = `
    <div class="tree-h">CloudeDrive ${tip('Your unified library: every file from every connected cloud, organised in CloudeDrive folders.')}</div>
    <div class="tree-item ${libActive ? 'active' : ''}" data-folder="" style="padding-left:8px"><span class="tw"></span>${icon('home')}<span class="lbl">All folders</span></div>
    ${treeFolder(null, 1)}
    <div class="tree-h">Quick access ${tip('Smart views across the whole library: recent files, pictures, videos, music, documents, archives and large files.')}</div>
    ${Object.entries(QUICK).map(([k, q]) => `<div class="tree-item ${S.mode === 'quick' && S.quick === k ? 'active' : ''}" data-quick="${k}" style="padding-left:8px"><span class="tw"></span>${icon(q.icon)}<span class="lbl">${esc(q.label)}</span></div>`).join('')}
    <div class="tree-h">Clouds ${tip('Browse the entire contents of each account added under Cloud accounts (not only the CloudeDrive folder). Changes here happen directly in that cloud.')}</div>
    ${S.clouds.length ? S.clouds.map((c) => `<div class="tree-item ${S.mode === 'cloud' && S.cloud === c.remote ? 'active' : ''}" data-cloud="${c.remote}" style="padding-left:8px" title="${esc(c.displayName)}"><span class="tw"></span>${providerLogo(c.type, 'pl-mini', 18)}<span class="lbl">${esc(c.displayName)}</span></div>`).join('') : `<div class="small muted" style="padding:4px 10px">No clouds yet. <a href="#" id="exAddCloud">Add one</a></div>`}`
  $$('.tree-item[data-folder]', t).forEach((el) => {
    el.addEventListener('click', (e) => {
      const tg = e.target.closest('[data-toggle]')
      if (tg && tg.innerHTML) { const id = tg.dataset.toggle; S.expanded.has(id) ? S.expanded.delete(id) : S.expanded.add(id); renderTree(); return }
      go({ folderId: el.dataset.folder || null })
    })
    el.addEventListener('dblclick', () => { const id = el.dataset.folder; if (id) { S.expanded.has(id) ? S.expanded.delete(id) : S.expanded.add(id); renderTree() } })
    setupDropTarget(el, () => el.dataset.folder || null)
    el.addEventListener('dragstart', (e) => { if (el.dataset.folder) { e.dataTransfer.setData('application/x-cloudedrive', JSON.stringify([`d:${el.dataset.folder}`])); e.dataTransfer.effectAllowed = 'move' } })
  })
  $$('.tree-item[data-quick]', t).forEach((el) => el.addEventListener('click', () => go({ mode: 'quick', quick: el.dataset.quick })))
  $$('.tree-item[data-cloud]', t).forEach((el) => el.addEventListener('click', () => go({ mode: 'cloud', cloud: el.dataset.cloud, cloudPath: '' })))
  $('#exAddCloud', t)?.addEventListener('click', (e) => { e.preventDefault(); window.dispatchEvent(new CustomEvent('cloudedrive:navigate', { detail: 'clouds' })) })
}

function columns() {
  const searching = S.mode === 'quick' || ((S.search || filtersActive()) && S.mode === 'library')
  const cols = [
    { key: 'name', label: 'Name', w: 'auto' },
    { key: 'modified', label: 'Date modified', w: '165px' },
    { key: 'type', label: 'Type', w: '140px' },
    { key: 'size', label: 'Size', w: '95px' },
  ]
  if (S.mode !== 'cloud') cols.push({ key: 'cloud', label: 'Cloud', w: '210px' })
  if (searching) cols.push({ key: 'location', label: 'Location', w: '180px' })
  return cols
}

function renderList() {
  const main = $('.ex-main', root)
  if (S.loading && !S.items.length) { main.innerHTML = '<div class="empty"><div>Loading…</div></div>'; return }
  if (!S.items.length) {
    const msg = S.search || filtersActive() ? 'No items match your search.' : S.mode === 'cloud' ? 'This folder is empty.' : S.mode === 'quick' ? 'Nothing here yet.' : (S.accounts.length ? 'This folder is empty. Drag files here or click Upload.' : 'No storage connected yet. Add a cloud account to start.')
    main.innerHTML = `<div class="empty"><div>${icon('explorer')}<p>${esc(msg)}</p>${!S.accounts.length && S.mode === 'library' ? '<button class="btn primary" id="exGoClouds">Add a cloud account</button>' : ''}</div></div>`
    $('#exGoClouds', main)?.addEventListener('click', () => window.dispatchEvent(new CustomEvent('cloudedrive:navigate', { detail: 'clouds' })))
    return
  }
  if (S.view === 'icons') {
    main.innerHTML = `<div class="icons-view">${S.items.map((e) => `
      <div class="tile ${S.sel.has(e.key) ? 'sel' : ''}" data-key="${esc(e.key)}" draggable="${S.mode !== 'cloud'}" title="${esc(e.name)}">
        <div class="thumb">${e.kind === 'folder' ? folderIcon() : (S.mode !== 'cloud' && fileType(e.name, e.mime).icon === 'image' ? `<span data-thumb="${e.id}">${fileIcon(e.name, e.mime)}</span>` : fileIcon(e.name, e.mime))}</div>
        <div class="t-name">${esc(e.name)}</div></div>`).join('')}</div>`
    loadThumbs()
  } else {
    const cols = columns()
    main.innerHTML = `<table class="grid"><colgroup>${cols.map((c) => `<col style="width:${c.w}">`).join('')}</colgroup>
      <thead><tr>${cols.map((c) => `<th><button data-sort="${c.key}">${c.label}${S.sort.key === c.key ? `<span class="arrow">${S.sort.dir > 0 ? '▲' : '▼'}</span>` : ''}</button></th>`).join('')}</tr></thead>
      <tbody>${S.items.map((e) => `<tr class="item ${S.sel.has(e.key) ? 'sel' : ''}" data-key="${esc(e.key)}" draggable="${S.mode !== 'cloud'}">
        ${cols.map((c) => {
          if (c.key === 'name') return `<td><div class="nm">${e.kind === 'folder' ? folderIcon() : fileIcon(e.name, e.mime)}<span>${esc(e.name)}</span></div></td>`
          if (c.key === 'size') return `<td class="muted" style="text-align:right">${e.size == null ? '' : formatBytes(e.size)}</td>`
          if (c.key === 'modified') return `<td class="muted">${formatDate(e.modified)}</td>`
          return `<td class="muted" title="${esc(e[c.key])}">${esc(e[c.key])}</td>`
        }).join('')}</tr>`).join('')}</tbody></table>`
    $$('th button', main).forEach((b) => b.addEventListener('click', () => {
      const k = b.dataset.sort
      S.sort = { key: k, dir: S.sort.key === k ? -S.sort.dir : (k === 'modified' || k === 'size' ? -1 : 1) }
      bridge.invoke('app:setSetting', 'explorerSort', S.sort)
      sortItems(S.items); renderList()
    }))
  }
  for (const el of $$('[data-key]', main)) {
    const key = el.dataset.key
    el.addEventListener('mousedown', (e) => { if (e.button === 0 || (e.button === 2 && !S.sel.has(key))) clickSelect(key, e) })
    el.addEventListener('dblclick', () => openEntry(S.items.find((i) => i.key === key)))
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); showMenu(e.clientX, e.clientY) })
    el.addEventListener('dragstart', (e) => {
      if (!S.sel.has(key)) clickSelect(key, {})
      e.dataTransfer.setData('application/x-cloudedrive', JSON.stringify([...S.sel]))
      e.dataTransfer.effectAllowed = 'move'
    })
    const entry = S.items.find((i) => i.key === key)
    if (entry.kind === 'folder' && S.mode !== 'cloud') setupDropTarget(el, () => entry.id)
  }
}

function renderStatus() {
  const st = $('.ex-status', root)
  if (!st) return
  const sel = selected()
  const selSize = sel.reduce((s, e) => s + (e.size || 0), 0)
  const folders = S.items.filter((i) => i.kind === 'folder').length
  st.innerHTML = `<span>${S.items.length} item${S.items.length === 1 ? '' : 's'}${folders ? ` (${folders} folder${folders === 1 ? '' : 's'})` : ''}</span>
    ${sel.length ? `<span>${sel.length} selected${selSize ? ` · ${formatBytes(selSize)}` : ''}</span>` : ''}
    ${S.loading ? '<span><span class="dot busy"></span>Loading…</span>' : ''}
    <span class="right muted">${S.mode === 'cloud' ? 'Browsing the cloud directly — changes apply immediately' : `${S.files.length} files in library`}</span>`
}

async function renderPreview() {
  const pv = $('.ex-preview', root)
  if (!pv) return
  const sel = selected()
  if (sel.length !== 1) {
    pv.innerHTML = `<div class="empty small"><div>${icon('preview')}<p>${sel.length ? `${sel.length} items selected` : 'Select a file to preview it'}</p></div></div>`
    return
  }
  const e = sel[0]
  const meta = `<dl class="pv-meta">
      <dt>Name</dt><dd>${esc(e.name)}</dd><dt>Type</dt><dd>${esc(e.type)}</dd>
      ${e.size != null ? `<dt>Size</dt><dd>${formatBytes(e.size)} <span class="muted">(${Number(e.size).toLocaleString()} bytes)</span></dd>` : ''}
      <dt>Modified</dt><dd>${formatDate(e.modified)}</dd>
      ${e.cloud ? `<dt>Cloud</dt><dd>${esc(e.cloud)}</dd>` : ''}${S.mode !== 'cloud' ? `<dt>Location</dt><dd>${esc(e.location)}</dd>` : ''}</dl>`
  if (e.kind === 'folder') { pv.innerHTML = `<div class="pv-media">${folderIcon('ficon" style="width:90px;height:90px')}</div>${meta}`; return }
  const t = fileType(e.name, e.mime).icon
  pv.innerHTML = `<div class="pv-media" id="pvMedia">${fileIcon(e.name, e.mime, 'ficon" style="width:72px;height:72px')}</div>${meta}
    <div class="row wrap"><button class="btn sm" id="pvOpen">${icon('open')}Open on PC</button>${S.mode !== 'cloud' ? `<button class="btn sm" id="pvDl">${icon('download')}Download</button>` : ''}</div>`
  $('#pvOpen', pv).addEventListener('click', () => openOnPc(e))
  $('#pvDl', pv)?.addEventListener('click', downloadSel)
  if (S.mode === 'cloud') return
  const want = ['image', 'video', 'audio', 'pdf'].includes(t) || ((t === 'doc' || t === 'code') && /^(text\/|application\/(json|xml|javascript))/.test(e.mime || '') ) || /\.(txt|md|log|csv|json|xml|ini|ya?ml|js|ts|py|ps1|bat|css|html?)$/i.test(e.name)
  if (!want) return
  try {
    const url = await previewUrl(e.id)
    const media = $('#pvMedia', pv)
    if (!media || selected()[0]?.key !== e.key) return
    if (t === 'image') media.innerHTML = `<img src="${url}" alt="">`
    else if (t === 'video') media.innerHTML = `<video src="${url}" controls preload="metadata"></video>`
    else if (t === 'audio') media.innerHTML = `<audio src="${url}" controls style="width:95%"></audio>`
    else if (t === 'pdf') media.innerHTML = `<iframe src="${url}" title="PDF preview"></iframe>`
    else {
      const r = await fetch(url, { headers: { Range: 'bytes=0-200000' } })
      const text = await r.text()
      media.innerHTML = `<pre></pre>`
      $('pre', media).textContent = text + (e.size > 200000 ? '\n\n… (preview shows the first 200 KB)' : '')
    }
  } catch (err) { console.warn(err) }
}

async function previewUrl(fileId) {
  const c = thumbCache.get(fileId)
  if (c && c.exp > Date.now()) return c.url
  const r = await api(`/files/${fileId}/preview-token`, { method: 'POST' })
  const url = `/api${r.path}`
  thumbCache.set(fileId, { url, exp: Date.now() + 8 * 60000 })
  return url
}

let thumbObserver = null
function loadThumbs() {
  thumbObserver?.disconnect()
  thumbObserver = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue
      const el = en.target
      thumbObserver.unobserve(el)
      previewUrl(el.dataset.thumb).then((url) => { el.innerHTML = `<img src="${url}" alt="" loading="lazy">` }).catch(() => undefined)
    }
  }, { root: $('.ex-main', root), rootMargin: '200px' })
  $$('[data-thumb]', root).forEach((el) => thumbObserver.observe(el))
}

function renderFilters() {
  const box = $('.filters', root)
  box.classList.toggle('hidden', !S.showFilters)
  if (!S.showFilters) return
  const F = S.filters
  box.innerHTML = `
    <label class="field"><span class="lbl">Type ${tip('Show only files of this kind.')}</span><select class="input" data-f="type">${TYPE_FILTERS.map(([v, l]) => `<option value="${v}" ${F.type === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="field"><span class="lbl">Min size (MB) ${tip('Hide files smaller than this many megabytes.')}</span><input class="input" type="number" min="0" data-f="min" value="${esc(F.min)}"></label>
    <label class="field"><span class="lbl">Max size (MB) ${tip('Hide files larger than this many megabytes.')}</span><input class="input" type="number" min="0" data-f="max" value="${esc(F.max)}"></label>
    <label class="field"><span class="lbl">Modified from ${tip('Only files changed on or after this date.')}</span><input class="input" type="date" data-f="from" value="${esc(F.from)}"></label>
    <label class="field"><span class="lbl">Modified to ${tip('Only files changed on or before this date.')}</span><input class="input" type="date" data-f="to" value="${esc(F.to)}"></label>
    <label class="field"><span class="lbl">Cloud ${tip('Only files stored on this account.')}</span><select class="input" data-f="account"><option value="">All clouds</option>${S.accounts.map((a) => `<option value="${a.id}" ${F.account === a.id ? 'selected' : ''}>${esc(accountLabel(a.id))}</option>`).join('')}</select></label>
    <div class="row" style="align-self:end"><button class="btn" id="fClear">Clear filters</button></div>`
  $$('[data-f]', box).forEach((el) => el.addEventListener('change', async () => { S.filters[el.dataset.f] = el.value; await computeItems(); render() }))
  $('#fClear', box).addEventListener('click', async () => { S.filters = { type: '', min: '', max: '', from: '', to: '', account: '' }; await computeItems(); render() })
}

function render() {
  if (!root) return
  root.querySelector('.ex-body').classList.toggle('with-preview', S.preview)
  $('.ex-preview', root).classList.toggle('hidden', !S.preview)
  renderToolbar(); renderAddress(); renderFilters(); renderTree(); renderList(); renderStatus()
  if (S.preview) renderPreview()
}

function renderSelection() {
  for (const el of $$('[data-key]', root)) el.classList.toggle('sel', S.sel.has(el.dataset.key))
  renderToolbar(); renderStatus()
  if (S.preview) renderPreview()
}

// ------------------------------------------------------------ selection
function selected() { return S.items.filter((i) => S.sel.has(i.key)) }
function clickSelect(key, e) {
  if (e.shiftKey && S.anchor) {
    const a = S.items.findIndex((i) => i.key === S.anchor)
    const b = S.items.findIndex((i) => i.key === key)
    if (!e.ctrlKey) S.sel.clear()
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) S.sel.add(S.items[i].key)
  } else if (e.ctrlKey) {
    S.sel.has(key) ? S.sel.delete(key) : S.sel.add(key)
    S.anchor = key
  } else { S.sel = new Set([key]); S.anchor = key }
  renderSelection()
}

// ------------------------------------------------------------ drag & drop
function setupDropTarget(el, getFolderId) {
  el.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes('application/x-cloudedrive') || S.mode === 'cloud') return
    e.preventDefault(); e.stopPropagation(); el.classList.add('drop')
  })
  el.addEventListener('dragleave', () => el.classList.remove('drop'))
  el.addEventListener('drop', async (e) => {
    el.classList.remove('drop')
    const data = e.dataTransfer.getData('application/x-cloudedrive')
    if (!data) return
    e.preventDefault(); e.stopPropagation()
    await moveKeys(JSON.parse(data), getFolderId())
  })
}

function setupExternalDrop(main) {
  let depth = 0
  main.addEventListener('dragenter', (e) => { if (e.dataTransfer.types.includes('Files') && S.mode !== 'quick') { depth++; main.classList.add('dragover') } })
  main.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; main.classList.remove('dragover') } })
  main.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() })
  main.addEventListener('drop', async (e) => {
    depth = 0
    main.classList.remove('dragover')
    if (!e.dataTransfer.files.length) return
    e.preventDefault()
    const paths = [...e.dataTransfer.files].map((f) => bridge.pathForFile(f)).filter(Boolean)
    if (paths.length) await uploadPaths(paths)
  })
}

// ------------------------------------------------------------ actions
async function openEntry(e) {
  if (!e) return
  if (e.kind === 'folder') {
    if (S.mode === 'cloud') return go({ mode: 'cloud', cloud: S.cloud, cloudPath: e.path })
    return go({ folderId: e.id })
  }
  if (!S.preview) { S.preview = true; render() } else renderPreview()
}

async function openOnPc(e) {
  try {
    if (S.mode === 'cloud') await runJob(`Opening ${e.name}`, 'lib:openCloudTemp', [S.cloud, e.path], { quiet: true })
    else await runJob(`Opening ${e.name}`, 'lib:openTemp', [e.id], { quiet: true })
  } catch { /* toast shown */ }
}

async function newFolder() {
  const name = await promptDialog('New folder', 'Folder name', 'New folder', { info: 'Folders organise files across all clouds. Names may contain any characters except / and \\.', ok: 'Create' })
  if (!name) return
  try {
    if (S.mode === 'cloud') await bridge.invoke('clouds:rawMkdir', S.cloud, S.cloudPath ? `${S.cloudPath}/${name}` : name)
    else await api('/folders', { method: 'POST', body: { name, parentId: S.folderId } })
    toast('Folder created', name, 'ok')
    await refresh()
  } catch (err) { toast('Could not create folder', cleanError(err), 'bad') }
}

async function uploadPick(dir) {
  const paths = await bridge.invoke('dialog:open', { title: dir ? 'Upload folder' : 'Upload files', properties: dir ? ['openDirectory', 'multiSelections'] : ['openFile', 'multiSelections'] })
  if (paths?.length) await uploadPaths(paths)
}

async function uploadPaths(paths) {
  try {
    if (S.mode === 'cloud') {
      await runJob(`Uploading ${paths.length} item(s) to cloud`, 'clouds:rawUploadJob', [S.cloud, S.cloudPath, paths])
    } else {
      if (!S.accounts.length) { toast('No storage connected', 'Add a cloud account first (Cloud accounts tab).', 'warn'); return }
      const r = await runJob(`Uploading ${paths.length} item(s)`, 'lib:upload', [paths, S.mode === 'library' ? S.folderId : null], { quiet: true })
      if (r.failed.length) toast(`Uploaded ${r.uploaded}, ${r.failed.length} failed`, r.failed.slice(0, 3).map((f) => `${f.name}: ${f.message}`).join(' · '), 'warn', 12000)
      else toast(`Uploaded ${r.uploaded} file(s)`, '', 'ok')
    }
  } catch { /* toast shown */ }
  await refresh()
}

function itemsForMain(sel = selected()) {
  return sel.map((e) => ({ type: e.kind === 'folder' ? 'folder' : 'file', id: e.id }))
}

async function downloadSel() {
  const sel = selected()
  if (!sel.length) return
  const [dest] = await bridge.invoke('dialog:open', { title: 'Download to folder', properties: ['openDirectory', 'createDirectory'] }) || []
  if (!dest) return
  try {
    if (S.mode === 'cloud') {
      for (const e of sel) await runJob(`Downloading ${e.name}`, 'clouds:rawDownloadJob', [S.cloud, e.path, dest], { quiet: true })
      toast('Download complete', dest, 'ok')
    } else {
      const r = await runJob(`Downloading ${sel.length} item(s)`, 'lib:download', [itemsForMain(sel), dest], { quiet: true })
      toast(`Downloaded ${r.count} file(s)`, dest, 'ok')
    }
    bridge.invoke('app:showItem', dest)
  } catch { /* toast shown */ }
}

async function renameSel() {
  const [e] = selected()
  if (!e) return
  const name = await promptDialog('Rename', 'New name', e.name, { ok: 'Rename', selectBase: e.kind === 'file' })
  if (!name || name === e.name) return
  try {
    if (S.mode === 'cloud') await bridge.invoke('clouds:rawRename', S.cloud, e.path, name)
    else if (e.kind === 'folder') await api(`/folders/${e.id}`, { method: 'PATCH', body: { name } })
    else await api(`/files/${e.id}`, { method: 'PATCH', body: { name } })
    await refresh()
  } catch (err) { toast('Rename failed', cleanError(err), 'bad') }
}

async function deleteSel() {
  const sel = selected()
  if (!sel.length) return
  if (S.mode === 'cloud') {
    if (!await confirmDialog('Delete permanently?', `Delete ${sel.length} item(s) directly from this cloud? This cannot be undone from CloudeDrive.`, { ok: 'Delete', danger: true })) return
    for (const e of sel) {
      try { await bridge.invoke('clouds:rawDelete', S.cloud, e.path, e.kind === 'folder') } catch (err) { toast(`Could not delete ${e.name}`, cleanError(err), 'bad') }
    }
    return refresh()
  }
  if (!await confirmDialog('Move to Trash?', `Move ${sel.length} item(s) to Trash? You can restore them from Trash in the Dashboard.`, { ok: 'Move to Trash', danger: true })) return
  try {
    const fileIds = sel.filter((e) => e.kind === 'file').map((e) => e.id)
    for (let i = 0; i < fileIds.length; i += 100) await api('/files/batch', { method: 'DELETE', body: { fileIds: fileIds.slice(i, i + 100) } })
    for (const e of sel.filter((x) => x.kind === 'folder')) await api(`/folders/${e.id}`, { method: 'DELETE' })
    toast(`Moved ${sel.length} item(s) to Trash`, '', 'ok')
  } catch (err) { toast('Delete failed', cleanError(err), 'bad') }
  await refresh()
}

export async function pickFolder(title, { exclude = new Set(), info } = {}) {
  let chosen = null
  const tree = (parentId, depth) => S.folders.filter((f) => (f.parentId || null) === parentId && !exclude.has(f.id)).sort((a, b) => a.name.localeCompare(b.name))
    .map((f) => `<div class="tree-item" data-pick="${f.id}" style="padding-left:${10 + depth * 16}px">${folderIcon()}<span class="lbl">${esc(f.name)}</span></div>${tree(f.id, depth + 1)}`).join('')
  const body = `<div class="picker" style="max-height:380px;padding:6px"><div class="tree-item active" data-pick="">${icon('home')}<span class="lbl">CloudeDrive (top level)</span></div>${tree(null, 1)}</div>`
  const ok = await modal({
    title, body, info, buttons: [{ label: 'Cancel', value: false }, { label: 'Select', kind: 'primary', value: true }],
    onMount: (bd) => $$('[data-pick]', bd).forEach((el) => el.addEventListener('click', () => { $$('[data-pick]', bd).forEach((x) => x.classList.remove('active')); el.classList.add('active'); chosen = el.dataset.pick || null })),
  })
  return ok ? { folderId: chosen } : null
}

async function moveKeys(keys, folderId) {
  const fileIds = keys.filter((k) => k.startsWith('f:')).map((k) => k.slice(2))
  const folderIds = keys.filter((k) => k.startsWith('d:')).map((k) => k.slice(2))
  try {
    for (const id of folderIds) {
      if (folderId && descendantsOf(id).has(folderId)) { toast('Cannot move a folder into itself', '', 'warn'); continue }
      if ((S.folders.find((f) => f.id === id)?.parentId || null) === folderId) continue
      await api(`/folders/${id}`, { method: 'PATCH', body: { parentId: folderId } })
    }
    for (let i = 0; i < fileIds.length; i += 100) await api('/files/batch', { method: 'PATCH', body: { fileIds: fileIds.slice(i, i + 100), folderId } })
    toast(`Moved ${fileIds.length + folderIds.length} item(s)`, '', 'ok')
  } catch (err) { toast('Move failed', cleanError(err), 'bad') }
  await refresh()
}

async function moveSel() {
  const sel = selected()
  const exclude = new Set(sel.filter((e) => e.kind === 'folder').flatMap((e) => [...descendantsOf(e.id)]))
  const r = await pickFolder('Move to folder', { exclude, info: 'Moving only changes the CloudeDrive folder; files stay in the same cloud.' })
  if (r) await moveKeys(sel.map((e) => e.key), r.folderId)
}

async function archiveSel() {
  const sel = selected()
  if (!sel.length) return
  const caps = await bridge.invoke('tools:caps')
  const defName = sel.length === 1 ? sel[0].name.replace(/\.[^.]+$/, '') : (folderPath(S.folderId).at(-1)?.name || 'Archive')
  const body = `<div class="stack">
    <label class="field"><span class="lbl">Archive name ${tip('File name of the archive (the extension is added automatically).')}</span><input class="input" id="arName" value="${esc(defName)}"></label>
    <div class="row wrap" style="gap:14px">
      <label class="field grow"><span class="lbl">Format ${tip('ZIP opens everywhere. 7z compresses best and can hide file names. TAR/TAR.GZ suit Linux. RAR needs WinRAR installed.')}</span>
        <select class="input" id="arFmt">${['zip', '7z', 'tar', 'tar.gz', 'rar'].map((f) => `<option value="${f}" ${caps.formats.includes(f) ? '' : 'disabled'}>${f.toUpperCase()}${caps.formats.includes(f) ? '' : ' (needs WinRAR)'}</option>`).join('')}</select></label>
      <label class="field grow"><span class="lbl">Compression level: <b id="arLvlV">5</b> ${tip('0 = store only (fastest), 5 = normal, 9 = maximum (slowest, smallest).')}</span><input type="range" min="0" max="9" value="5" id="arLvl"></label>
    </div>
    <label class="field"><span class="lbl">Password (optional) ${tip('Encrypts the archive with AES-256 (ZIP, 7z) or RAR5 encryption. Leave empty for no password. Not supported for TAR.')}</span><input class="input" type="password" id="arPw" autocomplete="new-password"></label>
    <div class="stack" style="gap:6px"><span class="small muted">Save the archive to: ${tip('Choose one or both destinations.')}</span>
      <label class="check"><input type="checkbox" id="arLib" checked> CloudeDrive — current folder</label>
      <label class="check"><input type="checkbox" id="arPc"> This PC (choose location)</label></div></div>`
  const opts = await modal({
    title: `Add ${sel.length} item(s) to archive`, body, info: 'Selected files and folders are downloaded, compressed on this PC and the archive is saved where you choose.',
    buttons: [{ label: 'Cancel', value: null }, { label: 'Create archive', kind: 'primary', value: (bd) => ({ name: $('#arName', bd).value.trim() || 'Archive', format: $('#arFmt', bd).value, level: Number($('#arLvl', bd).value), password: $('#arPw', bd).value, lib: $('#arLib', bd).checked, pc: $('#arPc', bd).checked }) }],
    onMount: (bd) => $('#arLvl', bd).addEventListener('input', (e) => { $('#arLvlV', bd).textContent = e.target.value }),
  })
  if (!opts) return
  if (!opts.lib && !opts.pc) { toast('Choose where to save the archive', '', 'warn'); return }
  let saveTo = null
  const ext = opts.format === 'tar.gz' ? 'tar.gz' : opts.format
  if (opts.pc) {
    saveTo = await bridge.invoke('dialog:save', { title: 'Save archive', defaultPath: `${opts.name}.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext.split('.').pop()] }] })
    if (!saveTo) return
  }
  try {
    const r = await runJob(`Creating ${opts.name}.${ext}`, 'tools:archive', [{ items: itemsForMain(sel), format: opts.format, level: opts.level, password: opts.password, name: opts.name, saveTo, uploadToLibrary: opts.lib, folderId: S.mode === 'library' ? S.folderId : null }], { quiet: true })
    toast('Archive created', `${r.name} · ${formatBytes(r.size)} · ${r.files} file(s)`, 'ok', 8000)
    if (r.localPath) bridge.invoke('app:showItem', r.localPath)
  } catch { /* toast shown */ }
  await refresh()
}

async function extractSel() {
  const [e] = selected()
  if (!e) return
  const body = `<div class="stack">
    <p class="muted" style="margin:0">Extract <b>${esc(e.name)}</b> into a new folder named <b>${esc(e.name.replace(/\.(tar\.gz|tgz|zip|7z|rar|tar|gz)$/i, ''))}</b>.</p>
    <label class="check"><input type="radio" name="dst" value="lib" checked> Into CloudeDrive (current folder) ${tip('Extracted files are uploaded to your clouds, keeping the folder structure.')}</label>
    <label class="check"><input type="radio" name="dst" value="pc"> To a folder on this PC</label>
    <label class="field"><span class="lbl">Password (if the archive has one) ${tip('Only needed for encrypted archives.')}</span><input class="input" type="password" id="exPw" autocomplete="off"></label></div>`
  const r = await modal({ title: 'Extract archive', body, buttons: [{ label: 'Cancel', value: null }, { label: 'Extract', kind: 'primary', value: (bd) => ({ dst: $('input[name=dst]:checked', bd).value, password: $('#exPw', bd).value }) }] })
  if (!r) return
  let toLocalDir = null
  if (r.dst === 'pc') { [toLocalDir] = await bridge.invoke('dialog:open', { title: 'Extract to', properties: ['openDirectory', 'createDirectory'] }) || []; if (!toLocalDir) return }
  try {
    const res = await runJob(`Extracting ${e.name}`, 'tools:extract', [{ fileId: e.id, password: r.password, toLocalDir, toLibrary: r.dst === 'lib', folderId: S.folderId }], { quiet: true })
    if (res.library) toast('Extracted into CloudeDrive', `${res.library.uploaded} file(s)${res.library.failed.length ? `, ${res.library.failed.length} skipped` : ''}`, res.library.failed.length ? 'warn' : 'ok', 8000)
    if (res.localPath) { toast('Extracted', res.localPath, 'ok'); bridge.invoke('app:showItem', res.localPath) }
  } catch { /* toast shown */ }
  await refresh()
}

async function shareSel() {
  const [e] = selected()
  if (!e || e.kind !== 'file') return
  try {
    const r = await api(`/files/${e.id}/share`, { method: 'POST' })
    await navigator.clipboard.writeText(r.url)
    toast('Share link copied', `${r.url} — opens on this PC only.`, 'ok', 8000)
  } catch (err) { toast('Could not create link', cleanError(err), 'bad') }
}

async function importSel() {
  const sel = selected().filter((e) => e.kind === 'file')
  if (!sel.length) { toast('Select files to copy', 'Folders cannot be copied directly; open them and select files.', 'warn'); return }
  const target = await pickFolder('Copy into CloudeDrive folder', { info: 'The files are copied into your CloudeDrive library (stored on whichever cloud has space). The originals stay where they are.' })
  if (!target) return
  let ok = 0
  for (const e of sel) {
    try { await runJob(`Copying ${e.name} to CloudeDrive`, 'clouds:importJob', [S.cloud, e.path, target.folderId], { quiet: true }); ok++ } catch { /* toast shown */ }
  }
  if (ok) toast(`Copied ${ok} file(s) to CloudeDrive`, '', 'ok')
}

async function propsSel() {
  const sel = selected()
  if (!sel.length) return
  const total = sel.reduce((s, e) => s + (e.size || 0), 0)
  let body
  if (sel.length === 1) {
    const e = sel[0]
    const f = e.raw || {}
    let childInfo = ''
    if (e.kind === 'folder' && S.mode !== 'cloud') {
      const ids = descendantsOf(e.id)
      const files = S.files.filter((x) => ids.has(x.folderId))
      childInfo = `<dt>Contains</dt><dd>${files.length} file(s), ${ids.size - 1} folder(s)</dd><dt>Total size</dt><dd>${formatBytes(files.reduce((s, x) => s + Number(x.sizeBytes), 0))}</dd>`
    }
    body = `<dl class="kv"><dt>Name</dt><dd>${esc(e.name)}</dd><dt>Type</dt><dd>${esc(e.type)}${e.mime ? ` <span class="muted mono">(${esc(e.mime)})</span>` : ''}</dd>
      ${e.size != null ? `<dt>Size</dt><dd>${formatBytes(e.size)} (${Number(e.size).toLocaleString()} bytes)</dd>` : ''}${childInfo}
      ${S.mode !== 'cloud' ? `<dt>Location</dt><dd>${esc(e.location)}</dd>` : `<dt>Path</dt><dd class="mono">${esc(e.path)}</dd>`}
      ${e.cloud ? `<dt>Stored on</dt><dd>${esc(e.cloud)}</dd>` : ''}
      ${f.createdAt ? `<dt>Created</dt><dd>${formatDate(f.createdAt)}</dd>` : ''}<dt>Modified</dt><dd>${formatDate(e.modified)}</dd>
      ${f.provider ? `<dt>Provider</dt><dd>${esc(f.provider)}</dd>` : ''}${S.mode !== 'cloud' ? `<dt>ID</dt><dd class="mono">${esc(e.id)}</dd>` : ''}</dl>`
  } else {
    body = `<dl class="kv"><dt>Items</dt><dd>${sel.length} (${sel.filter((e) => e.kind === 'folder').length} folders)</dd><dt>Total size</dt><dd>${formatBytes(total)} (${total.toLocaleString()} bytes)</dd></dl>`
  }
  modal({ title: 'Properties', body })
}

function showMenu(x, y) {
  const sel = selected()
  const one = sel.length === 1
  const lib = S.mode !== 'cloud'
  if (!sel.length) {
    return contextMenu(x, y, [
      { label: 'New folder', icon: 'folderPlus', key: 'Ctrl+N', action: newFolder, disabled: S.mode === 'quick' },
      { label: 'Upload files…', icon: 'upload', action: () => uploadPick(false), disabled: S.mode === 'quick' },
      { label: 'Upload folder…', icon: 'folder', action: () => uploadPick(true), disabled: S.mode === 'quick' },
      '-', { label: 'Refresh', icon: 'refresh', key: 'F5', action: () => refresh() },
      { label: 'Select all', icon: 'check', key: 'Ctrl+A', action: selectAll },
    ])
  }
  const e = sel[0]
  contextMenu(x, y, [
    { label: e.kind === 'folder' ? 'Open' : 'Preview', icon: e.kind === 'folder' ? 'folder' : 'preview', key: 'Enter', action: () => openEntry(e), disabled: !one },
    e.kind === 'file' ? { label: 'Open on this PC', icon: 'open', action: () => openOnPc(e), disabled: !one } : null,
    { label: 'Download…', icon: 'download', action: downloadSel },
    '-',
    { label: 'Rename', icon: 'rename', key: 'F2', action: renameSel, disabled: !one },
    lib ? { label: 'Move to…', icon: 'move', action: moveSel } : null,
    { label: lib ? 'Move to Trash' : 'Delete permanently', icon: 'trash', key: 'Del', action: deleteSel },
    '-',
    lib ? { label: 'Add to archive…', icon: 'zip', action: archiveSel } : null,
    lib && one && e.kind === 'file' && isArchive(e.name) ? { label: 'Extract…', icon: 'unzip', action: extractSel } : null,
    lib && one && e.kind === 'file' ? { label: 'Copy share link', icon: 'link', action: shareSel } : null,
    !lib ? { label: 'Copy to CloudeDrive…', icon: 'copy', action: importSel } : null,
    '-',
    { label: 'Properties', icon: 'props', action: propsSel },
  ])
}

function selectAll() { S.sel = new Set(S.items.map((i) => i.key)); renderSelection() }

function onKey(e) {
  if (!root?.closest('.view')?.classList.contains('active')) return
  if (document.querySelector('.modal-backdrop')) return
  const inInput = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)
  if (e.key === 'F5') { e.preventDefault(); refresh(); return }
  if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); $('#exSearch', root).focus(); return }
  if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); goBack(); return }
  if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); goForward(); return }
  if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); goUp(); return }
  if (e.altKey && e.key.toLowerCase() === 'p') { e.preventDefault(); S.preview = !S.preview; render(); return }
  if (inInput) return
  if (e.ctrlKey && e.key.toLowerCase() === 'a') { e.preventDefault(); selectAll() }
  else if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newFolder() }
  else if (e.key === 'Delete') { e.preventDefault(); deleteSel() }
  else if (e.key === 'F2') { e.preventDefault(); renameSel() }
  else if (e.key === 'Enter') { e.preventDefault(); openEntry(selected()[0]) }
  else if (e.key === 'Backspace') { e.preventDefault(); goBack() }
  else if (e.key === ' ') { e.preventDefault(); S.preview = true; render() }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    const idx = S.items.findIndex((i) => i.key === S.anchor)
    const next = S.items[Math.max(0, Math.min(S.items.length - 1, idx + (e.key === 'ArrowDown' ? 1 : -1)))]
    if (next) { clickSelect(next.key, { shiftKey: e.shiftKey }); $(`[data-key="${CSS.escape(next.key)}"]`, root)?.scrollIntoView({ block: 'nearest' }) }
  }
}

// ------------------------------------------------------------ mount
export async function mount(el) {
  root = el
  el.innerHTML = `<div class="explorer">
    <div class="ex-toolbar"></div>
    <div><div class="ex-addr">
      <div class="crumbs" aria-label="Address"></div>
      <select class="input" id="exScope" style="width:130px" data-tip="Search scope: this folder and its subfolders, or the whole library."><option value="folder">This folder</option><option value="all">Everywhere</option></select>
      <div class="searchbox">${icon('search')}<input class="input" id="exSearch" placeholder="Search (wildcards * ?)" aria-label="Search"></div>
      ${tip('Search by name. Use * and ? as wildcards, for example *.pdf or IMG_20??*. Press Ctrl+F to jump here.')}
      <button class="btn" id="exFilterBtn" data-tip="Filters: type, size range, date range and cloud account.">${icon('filter')}Filters</button>
    </div><div class="filters hidden"></div></div>
    <div class="ex-body"><nav class="ex-tree" aria-label="Navigation"></nav><div class="ex-main" tabindex="0"></div><aside class="ex-preview hidden"></aside></div>
    <div class="ex-status"></div></div>`
  S.view = (await bridge.invoke('app:getSetting', 'explorerView')) || 'details'
  S.preview = Boolean(await bridge.invoke('app:getSetting', 'explorerPreview'))
  S.sort = (await bridge.invoke('app:getSetting', 'explorerSort')) || S.sort
  const main = $('.ex-main', el)
  setupExternalDrop(main)
  main.addEventListener('mousedown', (e) => { if (e.target === main || e.target.closest('.empty') || e.target.classList.contains('icons-view')) { S.sel.clear(); renderSelection() } })
  main.addEventListener('contextmenu', (e) => { if (!e.target.closest('[data-key]')) { e.preventDefault(); S.sel.clear(); renderSelection(); showMenu(e.clientX, e.clientY) } })
  $('#exSearch', el).addEventListener('input', debounce(async (e) => { S.search = e.target.value.trim(); await computeItems(); render() }, 180))
  $('#exScope', el).addEventListener('change', async (e) => { S.scope = e.target.value; await computeItems(); render() })
  $('#exFilterBtn', el).addEventListener('click', () => { S.showFilters = !S.showFilters; renderFilters() })
  document.addEventListener('keydown', onKey)
  window.addEventListener('cloudedrive:clouds-changed', () => { if (root?.closest('.view')?.classList.contains('active') && S.mode !== 'cloud') refresh() })
  if (pendingCloud) { const r = pendingCloud; pendingCloud = null; await loadLibrary(); await go({ mode: 'cloud', cloud: r, cloudPath: '' }, { push: false }) } else await refresh()
}

export function activate() { if (pendingCloud) { const r = pendingCloud; pendingCloud = null; go({ mode: 'cloud', cloud: r, cloudPath: '' }) } else refresh() }

let pendingCloud = null
/** Open a connected cloud in Explorer (used by Cloud accounts → Browse). */
export async function browseCloud(remote) {
  if (!root || !S.files) { pendingCloud = remote; return }
  await loadLibrary()
  await go({ mode: 'cloud', cloud: remote, cloudPath: '' })
}

// Exposed for the self-test.
export const _state = S
