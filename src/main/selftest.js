'use strict'
// End-to-end functional test, run with:  VU3INI-CloudeDrive.exe --selftest=<reportDir> --selftest-data=<emptyDataDir>
// Uses an isolated data directory and local-folder "clouds", so no real accounts are needed.
const fs = require('node:fs')
const os = require('node:os')
const net = require('node:net')
const path = require('node:path')
const http = require('node:http')
const crypto = require('node:crypto')
const { app, nativeImage } = require('electron')
const { PORTS } = require('./paths')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex')

function httpReq(port, urlPath, headers = {}) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: urlPath, headers }, (res) => {
      let body = ''
      res.on('data', (c) => { body += c })
      res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }))
    })
    req.on('error', (e) => resolve({ status: 0, body: e.message }))
    req.end()
  })
}

function canConnect(host, port) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port })
    s.once('connect', () => { s.destroy(); resolve(true) })
    s.once('error', () => resolve(false))
    s.setTimeout(1500, () => { s.destroy(); resolve(false) })
  })
}

async function run({ win, services, api, clouds, tools, updater, settings, quit }) {
  const reportDir = (process.argv.find((a) => a.startsWith('--selftest=')) || '').split('=')[1] || path.join(os.tmpdir(), 'cloudedrive-selftest')
  fs.mkdirSync(reportDir, { recursive: true })
  const results = []
  const consoleErrors = []
  win.webContents.on('console-message', (e) => {
    const level = e.level ?? e.params?.level
    const message = e.message ?? e.params?.message
    if (level === 'error' || level === 3) consoleErrors.push(String(message))
  })
  const t0 = Date.now()
  async function test(name, fn) {
    const start = Date.now()
    try {
      const detail = await fn()
      results.push({ name, ok: true, ms: Date.now() - start, detail: detail ?? '' })
      console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`)
    } catch (err) {
      results.push({ name, ok: false, ms: Date.now() - start, detail: err.stack || String(err) })
      console.log(`FAIL  ${name} — ${err.message}`)
    }
  }
  const assert = (c, m) => { if (!c) throw new Error(m) }
  const js = (code) => win.webContents.executeJavaScript(code, true)
  const shot = async (name) => {
    await sleep(400)
    const img = await win.webContents.capturePage()
    fs.writeFileSync(path.join(reportDir, `${name}.png`), img.toPNG())
    return img.getSize()
  }

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-selftest-'))
  const cloudA = path.join(work, 'cloudA')
  const cloudB = path.join(work, 'cloud B with spaces')
  const src = path.join(work, 'src')
  for (const d of [cloudA, cloudB, src]) fs.mkdirSync(d, { recursive: true })

  // ---------------------------------------------------------------- fixtures
  const textA = 'Hello CloudeDrive!\nLine two.\n'
  fs.writeFileSync(path.join(src, 'hello.txt'), textA)
  fs.writeFileSync(path.join(src, 'hello copy.txt'), textA) // exact duplicate, different name
  fs.writeFileSync(path.join(src, 'report.txt'), 'Report v1\n')
  fs.writeFileSync(path.join(src, 'report (1).txt'), 'Report v1 edited\n')
  fs.writeFileSync(path.join(src, 'report - Copy.txt'), 'Report copy\n')
  fs.writeFileSync(path.join(src, 'renew.txt'), 'not a version of anything\n')
  fs.writeFileSync(path.join(src, 'table1.csv'), 'name,qty\napple,1\npear,2\n')
  fs.writeFileSync(path.join(src, 'table2.csv'), 'name,qty\nplum,3\n')
  // 64x48 gradient test picture (BGRA bitmap -> PNG)
  const bmp = Buffer.alloc(64 * 48 * 4)
  for (let y = 0; y < 48; y++) for (let x = 0; x < 64; x++) { const o = (y * 64 + x) * 4; bmp[o] = x * 4; bmp[o + 1] = y * 5; bmp[o + 2] = 200; bmp[o + 3] = 255 }
  const pngBuf = nativeImage.createFromBitmap(bmp, { width: 64, height: 48 }).toPNG()
  if (!pngBuf.length) throw new Error('could not create test PNG')
  fs.writeFileSync(path.join(src, 'photo.png'), pngBuf)
  const { PDFDocument, StandardFonts } = require('pdf-lib')
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  for (let i = 1; i <= 2; i++) pdf.addPage([300, 400]).drawText(`Page ${i}`, { x: 40, y: 300, size: 24, font })
  fs.writeFileSync(path.join(src, 'doc.pdf'), await pdf.save())
  const big = crypto.randomBytes(3 * 1024 * 1024)
  fs.writeFileSync(path.join(src, 'random.bin'), big)
  fs.mkdirSync(path.join(src, 'Album', 'Sub'), { recursive: true })
  fs.writeFileSync(path.join(src, 'Album', 'a.txt'), 'A')
  fs.writeFileSync(path.join(src, 'Album', 'Sub', 'b.txt'), 'BB')
  fs.writeFileSync(path.join(src, 'empty.txt'), '')

  // ---------------------------------------------------------------- services & security
  await test('Services running (MariaDB, engine)', async () => {
    const st = services.status()
    assert(st.mariadb && st.backend, JSON.stringify(st))
    return JSON.stringify(st)
  })
  await test('Engine health via gateway /api/health', async () => {
    const r = await httpReq(PORTS.gateway, '/api/health', { host: `localhost:${PORTS.gateway}` })
    assert(r.status === 200 && r.body.includes('ok'), `${r.status} ${r.body}`)
  })
  await test('Gateway serves shell UI and 9drive frontend', async () => {
    const a = await httpReq(PORTS.gateway, '/_vu3ini/index.html', { host: 'localhost' })
    const b = await httpReq(PORTS.gateway, '/all-files', { host: 'localhost' })
    assert(a.status === 200 && a.body.includes('By Sasanka Boruah -VU3INI'), 'shell index')
    assert(b.status === 200 && /<div id="root">/.test(b.body), 'frontend index')
  })
  await test('Gateway blocks foreign Host headers (DNS rebinding)', async () => {
    const r = await httpReq(PORTS.gateway, '/api/health', { host: 'evil.example.com' })
    assert(r.status === 403, `status ${r.status}`)
  })
  await test('Gateway path traversal blocked', async () => {
    const r = await httpReq(PORTS.gateway, '/_vu3ini/..%2f..%2fpackage.json', { host: 'localhost' })
    assert(r.status !== 200 || !r.body.includes('"electron"'), `status ${r.status}`)
  })
  await test('Service worker replaced by self-unregistering stub', async () => {
    const r = await httpReq(PORTS.gateway, '/sw.js', { host: 'localhost' })
    assert(r.status === 200 && r.body.includes('unregister'), 'sw stub')
  })
  await test('Services not reachable from the network (loopback only)', async () => {
    const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address)
    if (!ips.length) return 'no non-loopback IPv4 interface to test'
    const open = []
    for (const ip of ips) for (const p of [PORTS.gateway, PORTS.backend, PORTS.db]) if (await canConnect(ip, p)) open.push(`${ip}:${p}`)
    assert(!open.length, `reachable: ${open.join(', ')}`)
    return `checked ${ips.join(', ')}`
  })

  // ---------------------------------------------------------------- auth
  await test('Owner account signed in automatically', async () => {
    const s = api.getSession()
    assert(s?.accessToken && s.user?.role === 'admin', 'no admin session')
    return s.user.email
  })
  await test('Registration closed after owner creation', async () => {
    const r = await httpReq(PORTS.backend, '/auth/registration')
    assert(JSON.parse(r.body).open === false, r.body)
  })
  await test('Placeholder Google config present (S3/bridged storage can be added)', async () => {
    const cfg = await api.json('GET', '/system/google-config')
    assert(cfg.exists, 'missing')
    assert(cfg.redirectUri === `http://localhost:${PORTS.gateway}/api/connected-accounts/google/callback`, cfg.redirectUri)
  })

  // ---------------------------------------------------------------- clouds via rclone bridge
  let cA, cB
  await test('Add cloud #1 (local folder through rclone S3 bridge)', async () => {
    cA = await clouds.add('local', { path: cloudA })
    assert(cA.connectedAccountId, 'no engine account')
    assert(fs.existsSync(path.join(cloudA, 'CloudeDrive')), 'CloudeDrive folder not created')
    return cA.displayName
  })
  await test('Add cloud #2 (path with spaces)', async () => {
    cB = await clouds.add('local', { path: cloudB })
    assert(cB.bucket !== cA.bucket, 'bucket clash')
    return cB.displayName
  })
  await test('Add cloud rejects missing folder', async () => {
    let failed = false
    try { await clouds.add('local', { path: path.join(work, 'does-not-exist') }) } catch { failed = true }
    assert(failed, 'should fail')
  })
  await test('Engine lists both bridged accounts with quota', async () => {
    const accts = await api.listAccounts()
    assert(accts.length === 2, `got ${accts.length}`)
    for (const a of accts) assert(a.provider === 's3' && a.storageAccount && Number(a.storageAccount.totalBytes) > 0, `quota missing for ${a.displayName}`)
    return accts.map((a) => `${a.displayName}: ${(Number(a.storageAccount.availableBytes) / 1e9).toFixed(1)} GB free`).join('; ')
  })

  // ---------------------------------------------------------------- upload / list / download
  let files = []
  await test('Upload files and a folder tree', async () => {
    const paths = fs.readdirSync(src).map((n) => path.join(src, n))
    const r = await tools.uploadLocal(paths, null)
    files = await api.listFiles()
    assert(r.failed.length === 1 && r.failed[0].name === 'empty.txt', `unexpected failures: ${JSON.stringify(r.failed)}`)
    assert(r.uploaded === 13, `uploaded ${r.uploaded}`)
    const folders = await api.listFolders()
    assert(folders.some((f) => f.name === 'Album') && folders.some((f) => f.name === 'Sub'), 'folder tree')
    return `${r.uploaded} uploaded, empty file correctly rejected`
  })
  await test('Uploads land in the cloud folders (rclone write-back)', async () => {
    let found = []
    for (let i = 0; i < 20; i++) {
      found = []
      const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? walk(p) : found.push(p) } }
      walk(path.join(cloudA, 'CloudeDrive')); walk(path.join(cloudB, 'CloudeDrive'))
      if (found.length >= 13) break
      await sleep(1000)
    }
    assert(found.length >= 13, `only ${found.length} files on disk`)
    return `${found.length} objects stored across 2 clouds`
  })
  await test('Download matches original content (3 MB binary)', async () => {
    const f = files.find((x) => x.name === 'random.bin')
    const out = path.join(work, 'dl', 'random.bin')
    await api.downloadFile(f.id, out)
    assert(sha(fs.readFileSync(out)) === sha(big), 'hash mismatch')
  })
  await test('Download folder structure to PC', async () => {
    const folders = await api.listFolders()
    const album = folders.find((f) => f.name === 'Album')
    const r = await tools.downloadTo([{ type: 'folder', id: album.id }], path.join(work, 'dl2'))
    assert(fs.readFileSync(path.join(work, 'dl2', 'Album', 'Sub', 'b.txt'), 'utf8') === 'BB', 'nested file')
    return `${r.count} files`
  })
  await test('Search API (name contains)', async () => {
    const r = await api.json('GET', '/files?q=report')
    assert(r.files.length === 3, `got ${r.files.length}`)
  })

  // ---------------------------------------------------------------- organise
  await test('Rename, move, trash and restore a file', async () => {
    const f = (await api.listFiles()).find((x) => x.name === 'renew.txt')
    await api.json('PATCH', `/files/${f.id}`, { name: 'renewed.txt' })
    const folder = (await api.json('POST', '/folders', { name: 'Moved here' })).folder
    await api.json('PATCH', '/files/batch', { fileIds: [f.id], folderId: folder.id })
    let g = (await api.listFiles()).find((x) => x.id === f.id)
    assert(g.name === 'renewed.txt' && g.folderId === folder.id, 'rename/move')
    await api.json('DELETE', '/files/batch', { fileIds: [f.id] })
    assert(!(await api.listFiles()).some((x) => x.id === f.id), 'trash')
    await api.json('POST', '/files/batch/restore', { fileIds: [f.id] })
    g = (await api.listFiles()).find((x) => x.id === f.id)
    assert(g, 'restore')
  })

  // ---------------------------------------------------------------- duplicates
  await test('Exact duplicate detection (SHA-256)', async () => {
    const all = await api.listFiles()
    const pair = all.filter((x) => x.name === 'hello.txt' || x.name === 'hello copy.txt')
    const h = await tools.hashFiles(pair)
    assert(h[pair[0].id] && h[pair[0].id] === h[pair[1].id], 'hashes differ')
    const other = all.find((x) => x.name === 'report.txt')
    const h2 = await tools.hashFiles([other])
    assert(h2[other.id] !== h[pair[0].id], 'false positive')
  })

  // ---------------------------------------------------------------- archives
  const caps = tools.capabilities()
  let zipFile
  await test('Create password-protected ZIP into library and PC', async () => {
    const all = await api.listFiles()
    const folders = await api.listFolders()
    const items = [...all.filter((f) => ['hello.txt', 'doc.pdf', 'random.bin'].includes(f.name)).map((f) => ({ type: 'file', id: f.id })), { type: 'folder', id: folders.find((f) => f.name === 'Album').id }]
    const saveTo = path.join(work, 'out', 'bundle.zip')
    const r = await tools.createArchive({ items, format: 'zip', level: 9, password: 'S3cret!', name: 'bundle', saveTo, uploadToLibrary: true })
    assert(fs.existsSync(saveTo) && r.libraryFile && r.files === 5, JSON.stringify(r))
    zipFile = r.libraryFile
    return `${r.files} files, ${r.size} bytes`
  })
  await test('Extract password ZIP from library into library (structure kept)', async () => {
    const r = await tools.extractArchive({ fileId: zipFile.id, password: 'S3cret!', toLibrary: true })
    assert(r.library.uploaded === 5 && !r.library.failed.length, JSON.stringify(r.library))
    const folders = await api.listFolders()
    const root = folders.find((f) => f.id === r.library.folderId)
    assert(root?.name === 'bundle', 'root folder name')
    assert(folders.some((f) => f.name === 'Sub' && folders.find((p) => p.id === f.parentId)?.name === 'Album' && folders.find((p) => p.id === folders.find((q) => q.id === f.parentId).parentId)?.id === root.id), 'nested structure')
  })
  await test('Wrong ZIP password is rejected', async () => {
    let failed = false
    try { await tools.extractArchive({ localFile: path.join(work, 'out', 'bundle.zip'), password: 'nope', toLocalDir: path.join(work, 'x1') }) } catch { failed = true }
    assert(failed, 'should fail')
  })
  for (const fmt of ['7z', 'tar', 'tar.gz']) {
    await test(`Create ${fmt.toUpperCase()} on PC and extract it back`, async () => {
      const all = await api.listFiles()
      const items = all.filter((f) => ['hello.txt', 'random.bin'].includes(f.name)).map((f) => ({ type: 'file', id: f.id }))
      const ext = fmt === 'tar.gz' ? 'tar.gz' : fmt
      const saveTo = path.join(work, 'out', `t.${ext}`)
      await tools.createArchive({ items, format: fmt, level: 5, name: 't', saveTo })
      const r = await tools.extractArchive({ localFile: saveTo, toLocalDir: path.join(work, `x-${fmt}`) })
      assert(sha(fs.readFileSync(path.join(r.localPath, 'random.bin'))) === sha(big), 'content mismatch')
      return `${fs.statSync(saveTo).size} bytes`
    })
  }
  await test('RAR support', async () => {
    if (!caps.rarCreate) {
      // Extraction path still exercised: node-unrar-js loads and rejects a non-RAR file cleanly.
      const fake = path.join(work, 'fake.rar')
      fs.writeFileSync(fake, 'not a rar')
      let failed = false
      try { await tools.extractArchive({ localFile: fake, toLocalDir: path.join(work, 'x-rar') }) } catch { failed = true }
      assert(failed, 'fake rar should fail')
      return 'WinRAR not installed: creation correctly unavailable; extractor loads and validates input'
    }
    const all = await api.listFiles()
    const saveTo = path.join(work, 'out', 'r.rar')
    await tools.createArchive({ items: all.filter((f) => f.name === 'random.bin').map((f) => ({ type: 'file', id: f.id })), format: 'rar', level: 5, name: 'r', saveTo })
    const r = await tools.extractArchive({ localFile: saveTo, toLocalDir: path.join(work, 'x-rar') })
    assert(sha(fs.readFileSync(path.join(r.localPath, 'random.bin'))) === sha(big), 'content mismatch')
    return 'created with WinRAR and extracted'
  })

  // ---------------------------------------------------------------- combine
  await test('Combine PDF + photo into one PDF', async () => {
    const all = await api.listFiles()
    const ids = ['doc.pdf', 'photo.png'].map((n) => all.find((f) => f.name === n).id)
    const saveTo = path.join(work, 'out', 'merged.pdf')
    const r = await tools.combine({ fileIds: ids, kind: 'pdf', name: 'merged', saveTo, uploadToLibrary: true })
    const doc = await PDFDocument.load(fs.readFileSync(saveTo))
    assert(doc.getPageCount() === 3 && r.libraryFile, `pages ${doc.getPageCount()}`)
  })
  await test('Combine CSV keeps a single header', async () => {
    const all = await api.listFiles()
    const ids = ['table1.csv', 'table2.csv'].map((n) => all.find((f) => f.name === n).id)
    const saveTo = path.join(work, 'out', 'all.csv')
    await tools.combine({ fileIds: ids, kind: 'csv', name: 'all', saveTo })
    const lines = fs.readFileSync(saveTo, 'utf8').trim().split(/\r?\n/)
    assert(lines.length === 4 && lines.filter((l) => l === 'name,qty').length === 1, lines.join('|'))
  })
  await test('Combine rejects a single file', async () => {
    let failed = false
    try { await tools.combine({ fileIds: ['x'], kind: 'text', name: 'x', saveTo: path.join(work, 'x.txt') }) } catch { failed = true }
    assert(failed, 'should fail')
  })

  // ---------------------------------------------------------------- raw cloud browsing
  await test('Browse a cloud directly: mkdir, upload, rename, delete, import', async () => {
    const root = await clouds.browse(cA.remote, '')
    assert(root.some((e) => e.name === 'CloudeDrive' && e.isDir), 'CloudeDrive dir missing')
    await clouds.rawMkdir(cA.remote, 'Raw test')
    await clouds.rawUpload(cA.remote, 'Raw test', [path.join(src, 'report.txt')])
    await clouds.rawRename(cA.remote, 'Raw test/report.txt', 'raw-report.txt')
    const list = await clouds.browse(cA.remote, 'Raw test')
    assert(list.length === 1 && list[0].name === 'raw-report.txt', JSON.stringify(list))
    const imported = await clouds.importToLibrary(cA.remote, 'Raw test/raw-report.txt', null)
    assert(imported.name === 'raw-report.txt', 'import')
    await clouds.rawDelete(cA.remote, 'Raw test', true)
    assert(!fs.existsSync(path.join(cloudA, 'Raw test')), 'delete')
    let refused = false
    try { await clouds.rawDelete(cA.remote, '', true) } catch { refused = true }
    assert(refused, 'root delete must be refused')
    let traversal = false
    try { await clouds.browse(cA.remote, '../..') } catch { traversal = true }
    assert(traversal, 'path traversal must be refused')
  })
  await test('Quota sync updates both clouds', async () => {
    const list = await clouds.syncQuotas()
    assert(list.every((c) => !c.lastError && c.lastQuota), JSON.stringify(list.map((c) => c.lastError)))
  })

  // ---------------------------------------------------------------- maintenance
  await test('Database backup (.sql)', async () => {
    const f = await services.backupDatabase(path.join(work, 'backup.sql'))
    const text = fs.readFileSync(f, 'utf8')
    assert(text.includes('CREATE TABLE `files`') && text.includes('hello.txt'), 'backup content')
    return `${(fs.statSync(f).size / 1024).toFixed(0)} KB`
  })
  await test('Engine restart keeps data', async () => {
    const before = (await api.listFiles()).length
    await services.stopBackend()
    await services.startBackend(null)
    await api.refresh()
    const after = (await api.listFiles()).length
    assert(before === after, `${before} != ${after}`)
  })
  await test('Update check reaches GitHub and rclone.org', async () => {
    const core = await updater.checkCore()
    const rc = await updater.checkRclone()
    assert(core.latest.commit && rc.current, 'no data')
    return `engine ${core.current.commit?.slice(0, 7)} latest ${core.latest.commit.slice(0, 7)} (update ${core.updateAvailable ? 'available' : 'not needed'}); rclone ${rc.current} latest ${rc.latest}`
  })

  if (process.argv.includes('--selftest-update')) {
    await test('Engine update: download + build from GitHub, migrate, switch, data kept', async () => {
      const before = (await api.listFiles()).length
      const lines = []
      const r = await updater.applyCore((p) => lines.push(p.message), { commit: (await updater.checkCore()).latest.commit })
      assert(r.ok && fs.existsSync(r.backupFile), 'update result')
      assert(services.activeCoreDir() !== require('./paths').bundledCoreDir(), 'still on bundled core')
      await api.refresh()
      const after = (await api.listFiles()).length
      assert(before === after, `files ${before} -> ${after}`)
      return `built ${r.commit.slice(0, 7)} in ${lines.length} steps; backup ${path.basename(r.backupFile)}`
    })
    await test('Engine reset to bundled version', async () => {
      await updater.resetToBundledCore(() => {})
      assert(services.activeCoreDir() === require('./paths').bundledCoreDir(), 'not reset')
      await api.refresh()
      assert((await api.listFiles()).length > 0, 'data')
    })
  }

  // ---------------------------------------------------------------- UI
  win.setSize(1400, 880)
  win.center()
  win.showInactive()
  await sleep(2500)
  await test('UI: logo top-left, badge top-right, footer credit bottom-left', async () => {
    const r = await js(`(() => { const l = document.getElementById('appLogo').getBoundingClientRect(); const b = document.querySelector('.badge-logo').getBoundingClientRect(); const f = document.querySelector('.appfooter .credit'); const fr = f.getBoundingClientRect();
      return { logo: [l.left, l.top, document.getElementById('appLogo').naturalWidth], badge: [b.right, b.top, innerWidth], footer: [f.textContent, fr.left, fr.bottom, innerHeight] } })()`)
    assert(r.logo[0] < 40 && r.logo[1] < 20 && r.logo[2] > 0, `logo ${r.logo}`)
    assert(r.badge[2] - r.badge[0] < 40 && r.badge[1] < 20, `badge ${r.badge}`)
    assert(r.footer[0] === 'By Sasanka Boruah -VU3INI' && r.footer[1] < 40 && r.footer[3] - r.footer[2] < 6, `footer ${r.footer}`)
  })
  await test('UI: dashboard loads signed in (9drive frontend)', async () => {
    let ok = false
    for (let i = 0; i < 20 && !ok; i++) { await sleep(500); ok = await js(`(() => { try { const d = document.getElementById('dashboardFrame').contentDocument; return d.location.pathname === '/all-files' && d.body.innerText.length > 50 } catch { return false } })()`) }
    assert(ok, 'dashboard not loaded')
    await shot('01-dashboard-light')
  })
  await test('UI: theme toggle switches shell and dashboard to dark', async () => {
    await js(`document.getElementById('themeToggle').click()`)
    await sleep(400)
    const r = await js(`[document.documentElement.dataset.theme, document.getElementById('dashboardFrame').contentDocument.documentElement.classList.contains('dark')]`)
    assert(r[0] === 'dark' && r[1] === true, JSON.stringify(r))
    assert(settings.get('theme') === 'dark', 'not persisted')
    await shot('02-dashboard-dark')
  })
  for (const [view, label] of [['explorer', '03-explorer'], ['clouds', '04-clouds'], ['tools', '05-tools'], ['updates', '06-updates']]) {
    await test(`UI: ${view} view renders (dark)`, async () => {
      await js(`window.__cloudedrive.showView('${view}')`)
      await sleep(view === 'explorer' ? 2500 : 1500)
      const txt = await js(`document.getElementById('view-${view}').innerText.length`)
      assert(txt > 40, `view text length ${txt}`)
      await shot(`${label}-dark`)
    })
  }
  await test('UI: explorer lists library, sorts and searches', async () => {
    await js(`window.__cloudedrive.showView('explorer')`)
    await sleep(1500)
    const rows = await js(`document.querySelectorAll('#view-explorer tr.item').length`)
    assert(rows >= 10, `rows ${rows}`)
    await js(`document.querySelector('#view-explorer th button[data-sort="size"]').click()`)
    await sleep(300)
    const sizes = await js(`[...document.querySelectorAll('#view-explorer tr.item')].filter(r => r.dataset.key.startsWith('f:')).map(r => r.children[3].textContent)`)
    assert(sizes[0].includes('MB'), `largest first expected, got ${sizes[0]}`)
    await js(`(() => { const i = document.getElementById('exSearch'); i.value = '*.csv'; i.dispatchEvent(new Event('input')) })()`)
    await sleep(600)
    const found = await js(`[...document.querySelectorAll('#view-explorer tr.item')].map(r => r.innerText.split('\\n')[0].trim())`)
    assert(found.length >= 2 && found.every((n) => /\.csv/.test(n)), JSON.stringify(found))
    await js(`(() => { const i = document.getElementById('exSearch'); i.value = ''; i.dispatchEvent(new Event('input')) })()`)
    await sleep(500)
    return `${rows} items; wildcard search found ${found.length}`
  })
  await test('UI: explorer icon view + preview pane (image)', async () => {
    await js(`(async () => { const b = document.getElementById('tbView'); if (b.textContent.includes('Icons')) b.click() })()`)
    await sleep(800)
    await js(`(() => { const t = [...document.querySelectorAll('#view-explorer .tile')].find(x => x.title === 'photo.png'); t.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); if (!document.querySelector('.ex-preview:not(.hidden)')) document.getElementById('tbPreview').click() })()`)
    await sleep(2000)
    const ok = await js(`!!document.querySelector('.ex-preview img') && document.querySelector('.ex-preview img').naturalWidth > 0`)
    await shot('07-explorer-icons-preview-dark')
    assert(ok, 'image preview not shown')
    await js(`document.getElementById('tbView').click()`)
  })
  await test('UI: help is searchable; About shows contact email', async () => {
    await js(`document.getElementById('helpBtn').click()`)
    await sleep(400)
    await js(`(() => { const i = document.getElementById('helpSearch'); i.value = 'onedrive'; i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    await sleep(300)
    const n = await js(`document.querySelectorAll('#helpTopics button').length`)
    const marked = await js(`document.querySelectorAll('#helpContent mark').length`)
    await shot('08-help-dark')
    await js(`document.querySelector('.modal [data-x]').click()`)
    assert(n >= 1 && marked >= 1, `topics ${n}, marks ${marked}`)
    await js(`document.getElementById('aboutBtn').click()`)
    await sleep(600)
    const about = await js(`document.querySelector('.modal').innerText`)
    await shot('09-about-dark')
    await js(`document.querySelector('.modal [data-x]').click()`)
    assert(about.includes('hamvu3ini@gmail.com') && /Version \d+\.\d+\.\d+/.test(about), 'about content')
  })
  await test('UI: info (i) tooltips present on controls', async () => {
    const n = await js(`document.querySelectorAll('[data-tip]').length`)
    await js(`window.__cloudedrive.showView('tools')`)
    await sleep(600)
    const n2 = await js(`document.querySelectorAll('#view-tools .info').length`)
    assert(n > 20 && n2 >= 3, `${n} / ${n2}`)
    return `${n} tooltips in current UI`
  })
  await test('UI: similar-name rules (renderer unit test)', async () => {
    const r = await js(`import('/_vu3ini/js/tools-view.js').then(m => ['report (1).txt','report - Copy.txt','Copy of report.txt','report_v2.txt','report_final.txt','renew.txt','IMG_001.jpg'].map(m.normalizeName))`)
    const exp = ['report.txt', 'report.txt', 'report.txt', 'report.txt', 'report.txt', 'renew.txt', 'img_001.jpg']
    assert(JSON.stringify(r) === JSON.stringify(exp), JSON.stringify(r))
  })
  await test('UI: merge same-named folders', async () => {
    await api.json('POST', '/folders', { name: 'Dup' })
    const b = (await api.json('POST', '/folders', { name: 'dup' })).folder
    const f = (await api.listFiles()).find((x) => x.name === 'hello.txt')
    await api.json('PATCH', '/files/batch', { fileIds: [f.id], folderId: b.id })
    const n = await js(`import('/_vu3ini/js/tools-view.js').then(async m => { await m._test.loadData(); const g = m._test.folderGroups(); return Promise.all(g.map(m.mergeFolderGroup)).then(() => g.length) })`)
    const folders = (await api.listFolders()).filter((x) => x.name.toLowerCase() === 'dup')
    const moved = (await api.listFiles()).find((x) => x.id === f.id)
    assert(n === 1 && folders.length === 1 && moved.folderId === folders[0].id, `groups ${n}, remaining ${folders.length}`)
  })
  await test('UI: light theme screenshots', async () => {
    await js(`window.__cloudedrive.setTheme('light')`)
    for (const v of ['explorer', 'clouds', 'tools', 'updates']) { await js(`window.__cloudedrive.showView('${v}')`); await sleep(1300); await shot(`1${['explorer', 'clouds', 'tools', 'updates'].indexOf(v)}-${v}-light`) }
    await js(`window.__cloudedrive.showView('dashboard')`); await sleep(800); await shot('14-dashboard-light-final')
  })
  await test('Close button minimises to tray (app keeps running)', async () => {
    win.close()
    await sleep(500)
    assert(!win.isDestroyed() && !win.isVisible(), 'window should be hidden, not closed')
    const r = await httpReq(PORTS.gateway, '/api/health', { host: 'localhost' })
    assert(r.status === 200, 'services stopped')
  })
  await test('Remove a cloud', async () => {
    await clouds.remove(cB.remote)
    const accts = await api.listAccounts()
    assert(accts.length === 1 && clouds.list().length === 1, `accounts ${accts.length}`)
  })
  await test('No renderer console errors', async () => {
    const relevant = consoleErrors.filter((m) => !/favicon|ERR_ABORTED|net::ERR_CACHE_MISS|Failed to load resource: the server responded with a status of 4\d\d/.test(m))
    assert(!relevant.length, relevant.slice(0, 5).join(' | '))
  })

  // ---------------------------------------------------------------- report
  const passed = results.filter((r) => r.ok).length
  const report = { app: app.getVersion(), when: new Date().toISOString(), durationSec: Math.round((Date.now() - t0) / 1000), passed, failed: results.length - passed, results }
  fs.writeFileSync(path.join(reportDir, 'selftest-report.json'), JSON.stringify(report, null, 2))
  const md = [`# VU3INI CloudeDrive ${app.getVersion()} — self-test`, '', `${passed}/${results.length} passed in ${report.durationSec}s (${report.when})`, '', '| # | Test | Result | Detail |', '|---|---|---|---|',
    ...results.map((r, i) => `| ${i + 1} | ${r.name} | ${r.ok ? 'PASS' : '**FAIL**'} | ${String(r.detail).split('\n')[0].replace(/\|/g, '/').slice(0, 160)} |`)].join('\n')
  fs.writeFileSync(path.join(reportDir, 'selftest-report.md'), md)
  console.log(`\nSELFTEST ${passed}/${results.length} passed. Report: ${reportDir}`)
  fs.rmSync(work, { recursive: true, force: true })
  process.exitCode = passed === results.length ? 0 : 1
  await quit()
}

module.exports = { run }
