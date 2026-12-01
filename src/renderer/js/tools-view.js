import { icon, fileIcon, fileType } from './icons.js'
import { bridge, $, $$, esc, tip, toast, confirmDialog, api, formatBytes, formatDate, runJob, cleanError, debounce } from './lib.js'

let root = null
let tab = 'dupes'
const D = { files: [], folders: [], accounts: [], clouds: [] }

async function loadData() {
  const [f, d, a, c] = await Promise.all([api('/files'), api('/folders?all=1'), api('/connected-accounts'), bridge.invoke('clouds:list')])
  D.files = f.files.map((x) => ({ ...x, size: Number(x.sizeBytes) }))
  D.folders = d.folders
  D.accounts = a.accounts
  D.clouds = c
}

const pathOf = (folderId) => {
  const parts = []
  let cur = D.folders.find((f) => f.id === folderId)
  let g = 0
  while (cur && g++ < 64) { parts.unshift(cur.name); cur = D.folders.find((f) => f.id === cur.parentId) }
  return parts.length ? parts.join(' › ') : 'CloudeDrive'
}
const cloudOf = (id) => D.clouds.find((c) => c.connectedAccountId === id)?.displayName || D.accounts.find((a) => a.id === id)?.displayName || D.accounts.find((a) => a.id === id)?.email || '—'

async function trashFiles(ids) {
  for (let i = 0; i < ids.length; i += 100) await api('/files/batch', { method: 'DELETE', body: { fileIds: ids.slice(i, i + 100) } })
}

// ------------------------------------------------------------ shared group renderer
function renderGroups(container, groups, { title, emptyText, keepRules = true }) {
  if (!groups.length) { container.innerHTML = `<div class="notice">${esc(emptyText)}</div>`; return }
  const wasted = groups.reduce((s, g) => s + g.files.slice(1).reduce((a, f) => a + f.size, 0), 0)
  container.innerHTML = `
    <div class="row wrap" style="margin-bottom:12px">
      <b>${groups.length} ${esc(title)}</b><span class="muted">· up to ${formatBytes(wasted)} can be freed</span>
      <span class="right"></span>
      ${keepRules ? `<label class="field" style="grid-auto-flow:column;align-items:center;gap:6px"><span class="lbl">Keep ${tip('Choose which copy in each group is kept. All other copies are ticked for removal; you can change any tick by hand.')}</span>
        <select class="input" id="keepRule"><option value="newest">Newest</option><option value="oldest">Oldest</option><option value="largest">Largest</option><option value="shortest">Shortest name</option>
        ${D.accounts.map((a) => `<option value="acc:${a.id}">On ${esc(cloudOf(a.id))}</option>`).join('')}</select></label>` : ''}
      <button class="btn danger" id="trashSel" data-tip="Move every ticked file to Trash. Restore from Trash in the Dashboard if needed.">${icon('trash')}Move ticked to Trash</button>
    </div>
    <div id="groupList">${groups.map((g, gi) => `<div class="dup-group" data-g="${gi}">
      <header>${fileIcon(g.files[0].name, g.files[0].mimeType)}<span class="grow">${esc(g.label)}</span><span class="muted small">${g.files.length} files · ${formatBytes(g.files.reduce((s, f) => s + f.size, 0))}</span>
        ${g.gather ? `<button class="btn sm" data-gather="${gi}" data-tip="Create a folder named after this group and move all its files into it.">${icon('folder')}Gather into folder</button>` : ''}</header>
      ${g.files.map((f) => `<div class="dup-row" data-f="${f.id}"><input type="checkbox" class="rm" data-id="${f.id}" aria-label="Remove ${esc(f.name)}">
        <span title="${esc(f.name)}" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f.name)}<br><span class="muted small">${esc(pathOf(f.folderId))}</span></span>
        <span class="muted small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(cloudOf(f.connectedAccountId))}</span>
        <span class="small" style="text-align:right">${formatBytes(f.size)}</span><span class="muted small">${formatDate(f.updatedAt || f.createdAt)}</span></div>`).join('')}
    </div>`).join('')}</div>`
  const applyRule = () => {
    const rule = $('#keepRule', container)?.value || 'newest'
    groups.forEach((g, gi) => {
      const t = (f) => new Date(f.updatedAt || f.createdAt).getTime()
      let keep = g.files[0]
      for (const f of g.files) {
        if (rule === 'newest' && t(f) > t(keep)) keep = f
        if (rule === 'oldest' && t(f) < t(keep)) keep = f
        if (rule === 'largest' && f.size > keep.size) keep = f
        if (rule === 'shortest' && f.name.length < keep.name.length) keep = f
        if (rule.startsWith('acc:') && f.connectedAccountId === rule.slice(4) && keep.connectedAccountId !== rule.slice(4)) keep = f
      }
      for (const f of g.files) {
        const row = $(`[data-g="${gi}"] [data-f="${f.id}"]`, container)
        $('.rm', row).checked = f.id !== keep.id
        row.classList.toggle('keep', f.id === keep.id)
      }
    })
  }
  applyRule()
  $('#keepRule', container)?.addEventListener('change', applyRule)
  $$('.rm', container).forEach((c) => c.addEventListener('change', () => c.closest('.dup-row').classList.toggle('keep', !c.checked)))
  $('#trashSel', container).addEventListener('click', async () => {
    const ids = $$('.rm:checked', container).map((c) => c.dataset.id)
    if (!ids.length) { toast('Nothing ticked', '', 'warn'); return }
    const groupsAllTicked = groups.filter((g, gi) => $$(`[data-g="${gi}"] .rm`, container).every((c) => c.checked))
    if (groupsAllTicked.length && !await confirmDialog('Remove every copy?', `${groupsAllTicked.length} group(s) have every copy ticked, so no copy would be kept. Continue anyway?`, { ok: 'Continue', danger: true })) return
    if (!await confirmDialog('Move to Trash?', `Move ${ids.length} file(s) to Trash?`, { ok: 'Move to Trash', danger: true })) return
    try { await trashFiles(ids); toast(`Moved ${ids.length} file(s) to Trash`, '', 'ok') } catch (err) { toast('Could not move to Trash', cleanError(err), 'bad') }
    renderTab()
  })
  $$('[data-gather]', container).forEach((b) => b.addEventListener('click', async () => {
    const g = groups[Number(b.dataset.gather)]
    try {
      const folder = (await api('/folders', { method: 'POST', body: { name: g.gather, parentId: g.files[0].folderId || null } })).folder
      await api('/files/batch', { method: 'PATCH', body: { fileIds: g.files.map((f) => f.id), folderId: folder.id } })
      toast(`Gathered ${g.files.length} files`, `into “${g.gather}”`, 'ok')
    } catch (err) { toast('Could not gather', cleanError(err), 'bad') }
    renderTab()
  }))
}

// ------------------------------------------------------------ duplicates
function dupesTab(el) {
  el.innerHTML = `<div class="card stack">
    <div class="row wrap" style="gap:16px">
      <label class="check"><input type="radio" name="dm" value="quick" checked> Quick — same name and size ${tip('Instant. Finds files with identical name and size. Good first pass.')}</label>
      <label class="check"><input type="radio" name="dm" value="exact"> Exact — same content ${tip('Compares the real file contents (SHA-256), even if names differ. Files of equal size are downloaded once to fingerprint them; results are cached.')}</label>
      <label class="field" style="grid-auto-flow:column;align-items:center;gap:6px"><span class="lbl">Ignore files under ${tip('Skip small files to speed up the scan.')}</span><select class="input" id="dMin"><option value="0">—</option><option value="102400">100 KB</option><option value="1048576">1 MB</option><option value="10485760">10 MB</option></select></label>
      <button class="btn primary" id="dScan">${icon('search')}Scan library</button>
    </div></div><div id="dOut" style="margin-top:14px"></div>`
  $('#dScan', el).addEventListener('click', async () => {
    await loadData()
    const mode = $('input[name=dm]:checked', el).value
    const min = Number($('#dMin', el).value)
    const files = D.files.filter((f) => f.size > 0 && f.size >= min)
    let groups = []
    if (mode === 'quick') {
      const m = new Map()
      for (const f of files) { const k = `${f.name.toLowerCase()}|${f.size}`; m.set(k, [...(m.get(k) || []), f]) }
      groups = [...m.values()].filter((g) => g.length > 1).map((g) => ({ label: `${g[0].name} (${formatBytes(g[0].size)})`, files: g }))
    } else {
      const bySize = new Map()
      for (const f of files) bySize.set(f.size, [...(bySize.get(f.size) || []), f])
      const candidates = [...bySize.values()].filter((g) => g.length > 1).flat()
      if (!candidates.length) { renderGroups($('#dOut', el), [], { emptyText: 'No duplicates found — no two files have the same size.' }); return }
      let hashes
      try { hashes = await runJob(`Comparing ${candidates.length} files`, 'tools:hash', [candidates.map((f) => ({ id: f.id, name: f.name, sizeBytes: f.sizeBytes }))], { quiet: true }) } catch { return }
      const m = new Map()
      for (const f of candidates) { const h = hashes[f.id]; if (h) m.set(h, [...(m.get(h) || []), f]) }
      groups = [...m.entries()].filter(([, g]) => g.length > 1).map(([h, g]) => ({ label: `${g[0].name}${g.some((x) => x.name !== g[0].name) ? ' (and differently named copies)' : ''} · SHA-256 ${h.slice(0, 10)}…`, files: g }))
    }
    groups.sort((a, b) => b.files[0].size * (b.files.length - 1) - a.files[0].size * (a.files.length - 1))
    renderGroups($('#dOut', el), groups, { title: 'duplicate groups', emptyText: 'No duplicate files found.' })
  })
}

// ------------------------------------------------------------ similar files
export function normalizeName(name) {
  const m = name.match(/^(.*?)(\.[^.]{1,8})?$/)
  let base = (m[1] || name).toLowerCase().trim()
  const ext = (m[2] || '').toLowerCase()
  let prev
  do {
    prev = base
    base = base
      .replace(/^copy of\s+/, '')
      .replace(/\s*-\s*copy(\s*\(\d+\))?$/, '')
      .replace(/\s+copy(\s*\(?\d+\)?)?$/, '')
      .replace(/\s*\(\d+\)$/, '')
      .replace(/\s*\[\d+\]$/, '')
      .replace(/\s*\(conflicted copy[^)]*\)$/, '')
      .replace(/[\s_-]+(v\d+(\.\d+)*|final|old|new|backup|bak|edited|copy|draft|latest|rev\d*)$/, '')
      .replace(/~\d*$/, '')
      .trim()
  } while (base !== prev && base)
  return (base || prev) + ext
}

function similarTab(el) {
  el.innerHTML = `<div class="card row wrap"><span class="muted grow">Finds versions of the same file whose names differ only by markers such as “(1)”, “ - Copy”, “Copy of”, “_v2”, “_final”, “_old”. ${tip('Use Keep → Newest or Largest to retain the best version, then move the rest to Trash. Or gather each group into its own folder.')}</span>
    <button class="btn primary" id="sScan">${icon('search')}Find similar files</button></div><div id="sOut" style="margin-top:14px"></div>`
  $('#sScan', el).addEventListener('click', async () => {
    await loadData()
    const m = new Map()
    for (const f of D.files) { const k = normalizeName(f.name); m.set(k, [...(m.get(k) || []), f]) }
    const groups = [...m.entries()].filter(([, g]) => g.length > 1 && new Set(g.map((f) => f.name.toLowerCase())).size > 1)
      .map(([k, g]) => ({ label: `Versions of “${k}”`, files: g, gather: k.replace(/\.[^.]+$/, '') || k }))
      .sort((a, b) => b.files.length - a.files.length)
    renderGroups($('#sOut', el), groups, { title: 'groups of similar files', emptyText: 'No similar file names found.' })
  })
}

// ------------------------------------------------------------ merge folders
function folderGroups() {
  const m = new Map()
  for (const f of D.folders) { const k = `${f.parentId || ''}|${f.name.trim().toLowerCase()}`; m.set(k, [...(m.get(k) || []), f]) }
  return [...m.values()].filter((g) => g.length > 1).map((g) => g.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)))
}

export async function mergeFolderGroup(group) {
  const [target, ...others] = group
  let moved = 0
  for (const src of others) {
    const fileIds = D.files.filter((f) => f.folderId === src.id).map((f) => f.id)
    for (let i = 0; i < fileIds.length; i += 100) await api('/files/batch', { method: 'PATCH', body: { fileIds: fileIds.slice(i, i + 100), folderId: target.id } })
    moved += fileIds.length
    for (const child of D.folders.filter((f) => f.parentId === src.id)) { await api(`/folders/${child.id}`, { method: 'PATCH', body: { parentId: target.id } }); moved++ }
    await api(`/folders/${src.id}`, { method: 'DELETE' })
  }
  // Sub-folders that now share a name inside the target are merged too.
  await loadData()
  for (const g of folderGroups().filter((g) => g[0].parentId === target.id)) moved += await mergeFolderGroup(g)
  return moved
}

function mergeTab(el) {
  el.innerHTML = `<div class="card row wrap"><span class="muted grow">Finds folders with the same name in the same place and merges each set into one (sub-folders with matching names are merged too). ${tip('The oldest folder is kept; contents of the others are moved into it and the emptied folders are removed.')}</span>
    <button class="btn primary" id="mScan">${icon('search')}Find folders to merge</button></div><div id="mOut" style="margin-top:14px"></div>`
  const show = async () => {
    await loadData()
    const groups = folderGroups()
    const out = $('#mOut', el)
    if (!groups.length) { out.innerHTML = '<div class="notice">No duplicate folder names found.</div>'; return }
    const count = (id) => D.files.filter((f) => f.folderId === id).length + D.folders.filter((f) => f.parentId === id).length
    out.innerHTML = `<div class="row" style="margin-bottom:10px"><b>${groups.length} folder name(s) appear more than once</b><span class="right"></span><button class="btn primary" id="mAll">${icon('merge')}Merge all</button></div>
      ${groups.map((g, i) => `<div class="dup-group"><header>${icon('folder')}<span class="grow">${esc(g[0].name)} <span class="muted small">in ${esc(pathOf(g[0].parentId))}</span></span>
        <button class="btn sm" data-merge="${i}">${icon('merge')}Merge ${g.length} folders</button></header>
        ${g.map((f, j) => `<div class="dup-row ${j === 0 ? 'keep' : ''}" style="grid-template-columns:1fr 160px 160px"><span>${esc(f.name)} ${j === 0 ? '<span class="pill ok">kept</span>' : ''}</span><span class="muted small">${count(f.id)} item(s)</span><span class="muted small">created ${formatDate(f.createdAt)}</span></div>`).join('')}</div>`).join('')}`
    $$('[data-merge]', out).forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true
      try { const n = await mergeFolderGroup(groups[Number(b.dataset.merge)]); toast('Folders merged', `${n} item(s) moved`, 'ok') } catch (err) { toast('Merge failed', cleanError(err), 'bad') }
      show()
    }))
    $('#mAll', out).addEventListener('click', async () => {
      if (!await confirmDialog('Merge all?', `Merge ${groups.length} set(s) of same-named folders?`, { ok: 'Merge all' })) return
      let n = 0
      try { for (const g of groups) { await loadData(); const fresh = g.map((f) => D.folders.find((x) => x.id === f.id)).filter(Boolean); if (fresh.length > 1) n += await mergeFolderGroup(fresh) } toast('Folders merged', `${n} item(s) moved`, 'ok') } catch (err) { toast('Merge failed', cleanError(err), 'bad') }
      show()
    })
  }
  $('#mScan', el).addEventListener('click', show)
}

// ------------------------------------------------------------ combine
function combineTab(el) {
  let kind = 'pdf'
  let order = []
  const ok = { pdf: (f) => ['pdf', 'image'].includes(fileType(f.name, f.mimeType).icon) && /\.(pdf|jpe?g|png|bmp|gif)$/i.test(f.name), text: (f) => /\.(txt|md|log|json|xml|ini|ya?ml|html?|css|js|ts|py)$/i.test(f.name), csv: (f) => /\.csv$/i.test(f.name) }
  el.innerHTML = `<div class="card stack">
    <div class="row wrap" style="gap:16px">
      <label class="check"><input type="radio" name="ck" value="pdf" checked> PDF + photos → one PDF ${tip('Merge PDF documents and JPG/PNG/BMP/GIF photos into a single PDF in the order shown. Photos are fitted on A4 pages.')}</label>
      <label class="check"><input type="radio" name="ck" value="text"> Text files → one text file ${tip('Join text files one after another, each preceded by its file name.')}</label>
      <label class="check"><input type="radio" name="ck" value="csv"> CSV files → one CSV ${tip('Join CSV tables; the header row is kept once.')}</label>
    </div>
    <div class="row" style="gap:16px;align-items:flex-start">
      <div class="grow stack" style="gap:6px"><div class="row"><b>1. Pick files</b>${tip('Tick files in the order you want them combined.')}<input class="input grow" id="cSearch" placeholder="Filter by name…"></div><div class="picker" id="cPicker"></div></div>
      <div style="width:360px" class="stack"><b>2. Order</b><div class="order-list" id="cOrder"></div>
        <label class="field"><span class="lbl">Output name ${tip('File name of the combined file.')}</span><input class="input" id="cName" value="Combined"></label>
        <label class="check"><input type="checkbox" id="cLib" checked> Save to CloudeDrive (top level)</label>
        <label class="check"><input type="checkbox" id="cPc"> Save on this PC</label>
        <button class="btn primary" id="cGo">${icon('merge')}Combine</button></div>
    </div></div>`
  const drawPicker = () => {
    const q = $('#cSearch', el).value.trim().toLowerCase()
    const list = D.files.filter(ok[kind]).filter((f) => !q || f.name.toLowerCase().includes(q)).slice(0, 500)
    $('#cPicker', el).innerHTML = list.length ? list.map((f) => `<label><input type="checkbox" data-id="${f.id}" ${order.includes(f.id) ? 'checked' : ''}>${fileIcon(f.name, f.mimeType)}<span class="grow">${esc(f.name)}</span><span class="muted small">${formatBytes(f.size)}</span></label>`).join('') : '<div class="muted small" style="padding:10px">No matching files in your library.</div>'
    $$('#cPicker input', el).forEach((c) => c.addEventListener('change', () => { if (c.checked) order.push(c.dataset.id); else order = order.filter((x) => x !== c.dataset.id); drawOrder() }))
  }
  const drawOrder = () => {
    $('#cOrder', el).innerHTML = order.length ? order.map((id, i) => { const f = D.files.find((x) => x.id === id); return `<div><span class="grow" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f?.name)}</span><button class="btn sm ghost" data-u="${i}" ${i ? '' : 'disabled'}>▲</button><button class="btn sm ghost" data-d="${i}" ${i < order.length - 1 ? '' : 'disabled'}>▼</button></div>` }).join('') : '<span class="muted small">Tick at least two files.</span>'
    $$('[data-u]', el).forEach((b) => b.addEventListener('click', () => { const i = Number(b.dataset.u); [order[i - 1], order[i]] = [order[i], order[i - 1]]; drawOrder() }))
    $$('[data-d]', el).forEach((b) => b.addEventListener('click', () => { const i = Number(b.dataset.d); [order[i + 1], order[i]] = [order[i], order[i + 1]]; drawOrder() }))
  }
  $$('input[name=ck]', el).forEach((r) => r.addEventListener('change', () => { kind = r.value; order = []; drawPicker(); drawOrder() }))
  $('#cSearch', el).addEventListener('input', debounce(drawPicker, 150))
  $('#cGo', el).addEventListener('click', async () => {
    if (order.length < 2) { toast('Pick at least two files', '', 'warn'); return }
    const name = $('#cName', el).value.trim() || 'Combined'
    const lib = $('#cLib', el).checked
    let saveTo = null
    const ext = kind === 'pdf' ? 'pdf' : kind === 'csv' ? 'csv' : 'txt'
    if ($('#cPc', el).checked) { saveTo = await bridge.invoke('dialog:save', { title: 'Save combined file', defaultPath: `${name}.${ext}` }); if (!saveTo) return }
    if (!lib && !saveTo) { toast('Choose where to save', '', 'warn'); return }
    try {
      const r = await runJob(`Combining ${order.length} files`, 'tools:combine', [{ fileIds: order, kind, name, saveTo, uploadToLibrary: lib, folderId: null }], { quiet: true })
      toast('Combined', `${r.name} · ${formatBytes(r.size)}`, 'ok', 8000)
      if (r.localPath) bridge.invoke('app:showItem', r.localPath)
    } catch { /* toast shown */ }
  })
  loadData().then(() => { drawPicker(); drawOrder() })
}

// ------------------------------------------------------------ archives on this PC
function archivesTab(el) {
  el.innerHTML = `<div class="card stack">
    <h2>Extract an archive from this PC ${tip('Supports ZIP, 7z, RAR, TAR, GZ, TGZ. Encrypted archives need their password.')}</h2>
    <div class="row"><input class="input grow" id="aFile" placeholder="Choose an archive…" readonly><button class="btn" id="aPick">Browse…</button></div>
    <label class="field"><span class="lbl">Password (if any)</span><input class="input" id="aPw" type="password" autocomplete="off"></label>
    <div class="row wrap"><label class="check"><input type="radio" name="ad" value="lib" checked> Upload contents into CloudeDrive</label><label class="check"><input type="radio" name="ad" value="pc"> Extract to a folder on this PC</label></div>
    <div><button class="btn primary" id="aGo">${icon('unzip')}Extract</button></div>
    <p class="small muted" style="margin:0">To create archives from files already in CloudeDrive, select them in Explorer and choose <b>Add to archive</b>. ${tip('Archives can be ZIP, 7z, TAR, TAR.GZ, or RAR when WinRAR is installed.')}</p></div>`
  $('#aPick', el).addEventListener('click', async () => {
    const [f] = await bridge.invoke('dialog:open', { title: 'Choose archive', properties: ['openFile'], filters: [{ name: 'Archives', extensions: ['zip', '7z', 'rar', 'tar', 'gz', 'tgz'] }] }) || []
    if (f) $('#aFile', el).value = f
  })
  $('#aGo', el).addEventListener('click', async () => {
    const localFile = $('#aFile', el).value
    if (!localFile) { toast('Choose an archive first', '', 'warn'); return }
    const toLib = $('input[name=ad]:checked', el).value === 'lib'
    let toLocalDir = null
    if (!toLib) { [toLocalDir] = await bridge.invoke('dialog:open', { title: 'Extract to', properties: ['openDirectory', 'createDirectory'] }) || []; if (!toLocalDir) return }
    try {
      const r = await runJob('Extracting archive', 'tools:extract', [{ localFile, password: $('#aPw', el).value, toLibrary: toLib, toLocalDir, folderId: null }], { quiet: true })
      if (r.library) toast('Extracted into CloudeDrive', `${r.library.uploaded} file(s) in “${r.name}”`, 'ok', 8000)
      if (r.localPath) { toast('Extracted', r.localPath, 'ok'); bridge.invoke('app:showItem', r.localPath) }
    } catch { /* toast shown */ }
  })
}

const TABS = {
  dupes: ['dup', 'Duplicates', dupesTab],
  similar: ['copy', 'Similar files', similarTab],
  merge: ['merge', 'Merge folders', mergeTab],
  combine: ['pdf', 'Combine files', combineTab],
  archives: ['zip', 'Archives', archivesTab],
}

function renderTab() {
  $$('.tabs button', root).forEach((b) => b.classList.toggle('active', b.dataset.tab === tab))
  TABS[tab][2]($('#toolBody', root))
}

export async function mount(el) {
  root = el
  el.innerHTML = `<div class="view-inner"><h1>Tools</h1><p class="lead">Clean up and organise your whole CloudeDrive library across every cloud.</p>
    <div class="tabs">${Object.entries(TABS).map(([k, [ic, l]]) => `<button data-tab="${k}">${icon(ic)}${l}</button>`).join('')}</div><div id="toolBody"></div></div>`
  $$('.tabs button', el).forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; renderTab() }))
  renderTab()
}
export function activate() { /* keep current results */ }

// Exposed for the self-test.
export const _test = { loadData, folderGroups }
