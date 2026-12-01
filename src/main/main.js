'use strict'
const path = require('node:path')
const fs = require('node:fs')
const crypto = require('node:crypto')
const { app, BrowserWindow, Tray, Menu, ipcMain, dialog, shell, nativeTheme, Notification, nativeImage } = require('electron')

const paths = require('./paths')
const logs = require('./log')

const isSelfTest = process.argv.some((a) => a.startsWith('--selftest'))
if (process.env.CLOUDEDRIVE_DATA_DIR == null && isSelfTest) {
  // Self-test runs against an isolated profile so it never touches the user's data.
  const dir = (process.argv.find((a) => a.startsWith('--selftest-data=')) || '').split('=')[1]
  if (dir) process.env.CLOUDEDRIVE_DATA_DIR = dir
}

app.setName(paths.APP_NAME)
app.setAppUserModelId('in.vu3ini.cloudedrive')

if (!isSelfTest && !app.requestSingleInstanceLock()) {
  app.quit()
} else {
  main()
}

function main() {
  let services, settings, api, clouds, tools, updater, gatewayMod
  let win = null
  let splash = null
  let tray = null
  let quitting = false
  let ready = false
  let gateway = null
  let backendRestarts = 0
  const log = logs.logger('main')

  const SHELL_DIR = path.join(__dirname, '..', 'renderer')
  const ICON = path.join(__dirname, '..', '..', 'build', 'icon.ico')
  const iconPath = () => (fs.existsSync(ICON) ? ICON : path.join(SHELL_DIR, 'img', 'logo.png'))

  function send(channel, payload) {
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
  }

  function showWindow(view) {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    if (view) send('navigate', view)
  }

  app.on('second-instance', () => showWindow())

  // ------------------------------------------------------------------ startup
  async function startServices(progress) {
    gateway = gatewayMod.createGateway({
      shellDir: SHELL_DIR,
      getFrontendDir: () => path.join(services.activeCoreDir(), 'frontend', 'dist'),
      onGoogleConnected: (ok) => send('google-connected', { ok }),
    })
    await gateway.listen()
    await services.startDatabase(progress)
    await services.startBackend(progress)
    progress('Signing in…')
    await ensureOwner()
    await ensureGooglePlaceholder()
    progress('Connecting cloud accounts…')
    try {
      await clouds.rebuildBridge()
    } catch (e) { log.error(`Cloud bridge: ${e.message}`) }
    // Quotas refresh in the background (can be slow for big clouds).
    clouds.syncQuotas().then(() => send('clouds-changed')).catch((e) => log.warn(`quota sync: ${e.message}`))
    setInterval(() => clouds.syncQuotas().then(() => send('clouds-changed')).catch(() => undefined), 30 * 60 * 1000)
  }

  async function ensureOwner() {
    let email = settings.get('ownerEmail')
    let password = settings.getSecret('ownerPassword')
    if (email && password) {
      try { await api.login(email, password); return } catch (e) { log.warn(`Owner sign-in failed: ${e.message}`) }
    }
    // First run: create the local owner account (desktop app = single local user, no password prompts).
    email = 'owner@cloudedrive.local'
    password = crypto.randomBytes(24).toString('base64url')
    try {
      const name = (process.env.USERNAME || 'CloudeDrive Owner').slice(0, 60)
      await api.register(name.length >= 2 ? name : 'CloudeDrive Owner', email, password)
      settings.set('ownerEmail', email)
      settings.setSecret('ownerPassword', password)
      log.info('Created local owner account')
      // Close registration now that the owner exists.
      await services.stopBackend()
      await services.startBackend(null)
      await api.login(email, password)
    } catch (e) {
      log.warn(`Automatic sign-in unavailable (${e.message}); the sign-in page will be shown.`)
    }
  }

  const GOOGLE_PLACEHOLDER = 'NOT_CONFIGURED'
  const googleRedirect = () => `${paths.ORIGIN}/api/connected-accounts/google/callback`

  async function ensureGooglePlaceholder() {
    // 9drive requires a global Google OAuth config row before any storage (including S3) can be added.
    if (!api.getSession()) return
    try {
      const cfg = await api.json('GET', '/system/google-config')
      if (!cfg.exists) await api.json('POST', '/system/google-config', { clientId: GOOGLE_PLACEHOLDER, clientSecret: GOOGLE_PLACEHOLDER, redirectUri: googleRedirect() })
    } catch (e) { log.warn(`Google config check failed: ${e.message}`) }
  }

  function createSplash() {
    splash = new BrowserWindow({
      width: 460, height: 300, frame: false, resizable: false, show: false, center: true, skipTaskbar: false,
      icon: iconPath(), backgroundColor: '#0b1220', webPreferences: { contextIsolation: true, sandbox: true },
    })
    splash.loadFile(path.join(SHELL_DIR, 'splash.html'))
    splash.once('ready-to-show', () => !isSelfTest && splash.show())
  }

  function splashStatus(text) {
    log.info(`[startup] ${text}`)
    if (splash && !splash.isDestroyed()) splash.webContents.executeJavaScript(`window.setStatus && window.setStatus(${JSON.stringify(text)})`).catch(() => undefined)
  }

  function createWindow() {
    const bounds = settings.get('windowBounds', { width: 1360, height: 860 })
    win = new BrowserWindow({
      ...bounds, minWidth: 980, minHeight: 640, show: false, title: paths.APP_NAME, icon: iconPath(),
      autoHideMenuBar: true, backgroundColor: settings.get('theme') === 'light' ? '#f4f7fb' : '#0b1220',
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload', 'preload.js'),
        contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, plugins: true,
      },
    })
    win.removeMenu()
    win.loadURL(`${paths.ORIGIN}/_vu3ini/index.html`)
    win.once('ready-to-show', () => {
      if (splash && !splash.isDestroyed()) splash.close()
      if (!isSelfTest && !process.argv.includes('--hidden')) { win.show(); if (settings.get('maximized')) win.maximize() }
    })

    // Close button -> minimise to the system tray (Quit from the tray menu stops everything).
    win.on('close', (e) => {
      if (quitting) return
      e.preventDefault()
      settings.set('maximized', win.isMaximized())
      if (!win.isMaximized()) settings.set('windowBounds', win.getBounds())
      win.hide()
      if (!settings.get('trayHintShown')) {
        settings.set('trayHintShown', true)
        if (Notification.isSupported()) new Notification({ title: paths.APP_NAME, body: 'CloudeDrive is still running in the system tray. Right-click the tray icon and choose Quit to exit.', icon: iconPath() }).show()
      }
    })

    const isLocal = (u) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(u)
    // Google sign-in and other external pages open in the user's default browser
    // (Google blocks OAuth inside embedded app windows).
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (url === 'about:blank' || url === '') {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: { show: false, width: 10, height: 10, webPreferences: { sandbox: true, contextIsolation: true } },
        }
      }
      if (/^https?:/i.test(url) && !isLocal(url)) shell.openExternal(url)
      else if (isLocal(url)) shell.openExternal(url)
      return { action: 'deny' }
    })
    win.webContents.on('did-create-window', (child) => {
      // 9drive opens an empty popup and then points it at Google; hand that URL to the browser.
      child.webContents.on('will-navigate', (e, url) => {
        if (!isLocal(url)) { e.preventDefault(); shell.openExternal(url); send('oauth-external', { url }); setTimeout(() => !child.isDestroyed() && child.close(), 200) }
      })
      child.webContents.on('did-start-navigation', (d) => {
        const url = d.url
        if (url && /^https?:/.test(url) && !isLocal(url)) { shell.openExternal(url); send('oauth-external', { url }); setTimeout(() => !child.isDestroyed() && child.close(), 200) }
      })
    })
    win.webContents.on('will-frame-navigate', (e) => {
      const url = e.url
      if (/^https?:/i.test(url) && !isLocal(url)) { e.preventDefault(); shell.openExternal(url) }
    })
    win.webContents.on('will-navigate', (e, url) => {
      if (!isLocal(url)) { e.preventDefault(); shell.openExternal(url) }
    })
    win.webContents.on('render-process-gone', (_e, d) => log.error(`Renderer gone: ${d.reason}`))
  }

  function createTray() {
    const img = nativeImage.createFromPath(iconPath()).resize({ width: 16, height: 16 })
    tray = new Tray(img)
    tray.setToolTip(paths.APP_NAME)
    const menu = Menu.buildFromTemplate([
      { label: 'Open VU3INI CloudeDrive', click: () => showWindow() },
      { type: 'separator' },
      { label: 'Explorer', click: () => showWindow('explorer') },
      { label: 'Cloud accounts', click: () => showWindow('clouds') },
      { label: 'Duplicate & merge tools', click: () => showWindow('tools') },
      { label: 'Check for updates', click: () => showWindow('updates') },
      { type: 'separator' },
      { label: 'Open data folder', click: () => shell.openPath(paths.dataDir()) },
      { type: 'separator' },
      { label: 'Quit', click: () => quit() },
    ])
    tray.setContextMenu(menu)
    tray.on('click', () => showWindow())
    tray.on('double-click', () => showWindow())
  }

  async function quit() {
    if (quitting) return
    quitting = true
    log.info('Quitting — stopping services')
    try { tray?.destroy() } catch { /* ignore */ }
    try { gateway?.close() } catch { /* ignore */ }
    await services.stopAll().catch((e) => log.error(e))
    app.exit(process.exitCode || 0)
  }

  app.on('before-quit', (e) => {
    if (!quitting) { e.preventDefault(); quit() }
  })
  app.on('window-all-closed', () => { /* keep running in the tray */ })

  // ------------------------------------------------------------------ IPC
  function handle(channel, fn) {
    ipcMain.handle(channel, async (event, ...args) => {
      try { return { ok: true, data: await fn(...args, event) } } catch (err) {
        log.warn(`${channel}: ${err.message}`)
        return { ok: false, error: err.message || String(err), code: err.code }
      }
    })
  }
  const progressFor = (jobId) => (p) => send('progress', { jobId, ...p })
  let rcloneVersionCache = null

  function registerIpc() {
    handle('app:info', async () => ({
      name: paths.APP_NAME,
      version: app.getVersion(),
      electron: process.versions.electron,
      core: services.coreInfo(),
      bundledCore: services.activeCoreDir() === paths.bundledCoreDir(),
      rcloneVersion: (rcloneVersionCache ??= await updater.rcloneVersion().catch(() => null)),
      dataDir: paths.dataDir(),
      origin: paths.ORIGIN,
      ports: paths.PORTS,
      services: services.status(),
      ready,
      isSelfTest,
      lastUpdateCheck: settings.get('lastUpdateCheck'),
    }))
    handle('app:session', async () => {
      const s = api.getSession()
      if (!s) return null
      await api.refresh().catch(() => undefined)
      return api.getSession()
    })
    handle('app:setTheme', async (theme) => { settings.set('theme', theme); nativeTheme.themeSource = theme === 'dark' ? 'dark' : 'light'; return theme })
    handle('app:getSetting', async (key) => settings.get(`ui.${key}`))
    handle('app:setSetting', async (key, value) => settings.set(`ui.${key}`, value))
    handle('app:openExternal', async (url) => { if (/^https?:\/\//i.test(url) || /^mailto:/i.test(url)) await shell.openExternal(url) })
    handle('app:openPath', async (which) => {
      const p = which === 'logs' ? path.join(paths.dataDir(), 'logs') : which === 'backups' ? path.join(paths.dataDir(), 'backups') : paths.dataDir()
      fs.mkdirSync(p, { recursive: true })
      return shell.openPath(p)
    })
    handle('app:showItem', async (p) => shell.showItemInFolder(p))
    handle('app:logTail', async (name = 'app') => {
      const file = path.join(paths.dataDir(), 'logs', `${String(name).replace(/[^\w-]/g, '')}.log`)
      if (!fs.existsSync(file)) return ''
      const text = fs.readFileSync(file, 'utf8')
      return text.slice(-20000)
    })
    handle('app:quit', async () => quit())
    handle('app:getLoginItem', async () => app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin)
    handle('app:setLoginItem', async (on) => { app.setLoginItemSettings({ openAtLogin: Boolean(on), args: ['--hidden'] }); return Boolean(on) })
    handle('dialog:open', async (opts) => (await dialog.showOpenDialog(win, opts)).filePaths)
    handle('dialog:save', async (opts) => (await dialog.showSaveDialog(win, opts)).filePath || null)

    // Cloud accounts
    handle('clouds:providers', async () => clouds.PROVIDERS)
    handle('clouds:list', async () => clouds.list())
    handle('clouds:add', async (type, values) => { const c = await clouds.add(type, values); send('clouds-changed'); return c })
    handle('clouds:cancelAuth', async () => clouds.cancelAuth())
    handle('clouds:remove', async (remote) => { await clouds.remove(remote); send('clouds-changed') })
    handle('clouds:sync', async () => { const r = await clouds.syncQuotas(); send('clouds-changed'); return r })
    handle('clouds:about', async (remote) => clouds.aboutCloud(remote))
    handle('clouds:browse', async (remote, rel) => clouds.browse(remote, rel))
    handle('clouds:rawDownload', async (remote, rel, dest) => clouds.rawDownload(remote, rel, dest))
    handle('clouds:rawUpload', async (remote, relDir, files) => clouds.rawUpload(remote, relDir, files))
    handle('clouds:rawDelete', async (remote, rel, isDir) => clouds.rawDelete(remote, rel, isDir))
    handle('clouds:rawMkdir', async (remote, rel) => clouds.rawMkdir(remote, rel))
    handle('clouds:rawRename', async (remote, rel, name) => clouds.rawRename(remote, rel, name))
    handle('clouds:import', async (remote, rel, folderId) => clouds.importToLibrary(remote, rel, folderId))

    // Native 9drive Google Drive connection (needs the user's own Google Cloud OAuth client)
    handle('google:status', async () => {
      const cfg = await api.json('GET', '/system/google-config')
      return { configured: Boolean(cfg.exists && cfg.clientId && cfg.clientId !== GOOGLE_PLACEHOLDER), clientId: cfg.clientId === GOOGLE_PLACEHOLDER ? '' : cfg.clientId, redirectUri: googleRedirect(), origin: paths.ORIGIN }
    })
    handle('google:save', async ({ clientId, clientSecret }) => {
      if (!/\.apps\.googleusercontent\.com$/.test(String(clientId).trim())) throw new Error('The Client ID should end with .apps.googleusercontent.com')
      return api.json('POST', '/system/google-config', { clientId: clientId.trim(), clientSecret: clientSecret?.trim() || undefined, redirectUri: googleRedirect() })
    })
    handle('google:connect', async () => {
      const { url } = await api.json('GET', '/connected-accounts/google/connect-url')
      await shell.openExternal(url)
      return true
    })

    // Job-style variants of raw cloud operations (show progress toasts in the renderer)
    handle('clouds:rawUploadJob', async (jobId, remote, relDir, files) => { progressFor(jobId)({ message: `Uploading ${files.length} item(s)…` }); return clouds.rawUpload(remote, relDir, files) })
    handle('clouds:rawDownloadJob', async (jobId, remote, rel, dest) => { progressFor(jobId)({ message: `Downloading ${path.basename(rel)}…` }); return clouds.rawDownload(remote, rel, dest) })
    handle('clouds:importJob', async (jobId, remote, rel, folderId) => { progressFor(jobId)({ message: `Copying ${path.basename(rel)}…` }); return clouds.importToLibrary(remote, rel, folderId) })

    // Open a file with its default Windows program (downloaded to a private temp folder first)
    const openDir = () => { const d = path.join(app.getPath('temp'), 'CloudeDrive-open', String(Date.now())); fs.mkdirSync(d, { recursive: true }); return d }
    handle('lib:openTemp', async (jobId, fileId) => {
      const r = await tools.downloadTo([{ type: 'file', id: fileId }], openDir(), progressFor(jobId))
      const file = fs.readdirSync(r.destDir).map((n) => path.join(r.destDir, n))[0]
      const err = await shell.openPath(file)
      if (err) throw new Error(err)
      return file
    })
    handle('lib:openCloudTemp', async (jobId, remote, rel) => {
      progressFor(jobId)({ message: `Downloading ${path.basename(rel)}…` })
      const file = await clouds.rawDownload(remote, rel, openDir())
      const err = await shell.openPath(file)
      if (err) throw new Error(err)
      return file
    })

    // Library tools
    handle('lib:upload', async (jobId, localPaths, folderId) => tools.uploadLocal(localPaths, folderId, progressFor(jobId)))
    handle('lib:download', async (jobId, items, destDir) => tools.downloadTo(items, destDir, progressFor(jobId)))
    handle('tools:caps', async () => tools.capabilities())
    handle('tools:archive', async (jobId, opts) => tools.createArchive(opts, progressFor(jobId)))
    handle('tools:extract', async (jobId, opts) => tools.extractArchive(opts, progressFor(jobId)))
    handle('tools:hash', async (jobId, files) => tools.hashFiles(files, progressFor(jobId)))
    handle('tools:combine', async (jobId, opts) => tools.combine(opts, progressFor(jobId)))

    // Updates & maintenance
    handle('updates:check', async () => {
      const [core, rclone] = await Promise.allSettled([updater.checkCore(), updater.checkRclone()])
      return {
        core: core.status === 'fulfilled' ? core.value : { error: core.reason.message },
        rclone: rclone.status === 'fulfilled' ? rclone.value : { error: rclone.reason.message },
        app: { version: app.getVersion() },
      }
    })
    handle('updates:applyCore', async (jobId) => { const r = await updater.applyCore(progressFor(jobId)); send('core-updated', r); return r })
    handle('updates:resetCore', async (jobId) => updater.resetToBundledCore(progressFor(jobId)))
    handle('updates:applyRclone', async (jobId) => { rcloneVersionCache = null; return updater.applyRclone(progressFor(jobId), async (what) => {
      if (what === 'stop') await services.startBridge(false)
      else await clouds.rebuildBridge()
    }) })
    handle('db:backup', async (file) => services.backupDatabase(file))
    handle('svc:restartEngine', async () => { await services.stopBackend(); await services.startBackend(null); return true })
  }

  // ------------------------------------------------------------------ boot
  app.whenReady().then(async () => {
    const logFile = logs.init(path.join(paths.dataDir(), 'logs'))
    services = require('./services')
    settings = require('./settings')
    api = require('./api')
    clouds = require('./clouds')
    tools = require('./tools')
    updater = require('./updater')
    gatewayMod = require('./gateway')
    log.info(`==== ${paths.APP_NAME} ${app.getVersion()} starting (data: ${paths.dataDir()}, log: ${logFile}) ====`)
    nativeTheme.themeSource = settings.get('theme', 'light') === 'dark' ? 'dark' : 'light'
    registerIpc()
    createSplash()
    services.onCrash(async (name) => {
      if (quitting) return
      send('service-crashed', { name })
      if (name === 'backend' && backendRestarts < 3) {
        backendRestarts++
        log.warn(`Restarting engine (attempt ${backendRestarts})`)
        try { await services.startBackend(null); send('service-restored', { name }) } catch (e) { log.error(e) }
      }
    })
    try {
      await startServices(splashStatus)
      ready = true
    } catch (err) {
      log.error(err)
      if (splash && !splash.isDestroyed()) splash.close()
      if (isSelfTest) { console.error('STARTUP FAILED', err); await services.stopAll().catch(() => undefined); app.exit(2); return }
      const choice = dialog.showMessageBoxSync({
        type: 'error', title: paths.APP_NAME, message: 'VU3INI CloudeDrive could not start.',
        detail: `${err.message}\n\nLogs: ${path.join(paths.dataDir(), 'logs')}`, buttons: ['Open logs folder', 'Quit'], defaultId: 1,
      })
      if (choice === 0) await shell.openPath(path.join(paths.dataDir(), 'logs'))
      quitting = true
      await services.stopAll().catch(() => undefined)
      app.exit(1)
      return
    }
    createWindow()
    createTray()
    if (isSelfTest) require('./selftest').run({ win, send, services, api, clouds, tools, updater, settings, quit }).catch((e) => { console.error(e); app.exit(3) })
  })
}
