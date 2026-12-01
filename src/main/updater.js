'use strict'
// Keeps the components up to date:
//  * Engine  - the upstream 9drive repository (github.com/zenhosta/9drive, branch main). New commits are
//              downloaded, built with the bundled Node.js/npm, the database is backed up, migrations are
//              applied, and the app switches over. Any failure rolls back to the previous engine + DB.
//  * rclone  - the cloud connector (downloads.rclone.org), verified against the published SHA-256 list.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { Readable } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const { dataDir, runtime, ensureDir, bundledCoreDir } = require('./paths')
const services = require('./services')
const settings = require('./settings')
const { buildCore } = require('./core-builder')
const { logger } = require('./log')

const log = logger('updater')
const REPO = 'zenhosta/9drive'
const BRANCH = 'main'
const UA = { 'User-Agent': 'VU3INI-CloudeDrive-Updater', Accept: 'application/vnd.github+json' }
let busy = false

async function getJson(url) {
  const r = await fetch(url, { headers: UA })
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}${r.status === 403 ? ' (GitHub rate limit; try again later)' : ''}`)
  return r.json()
}

async function download(url, file, onProgress) {
  const r = await fetch(url, { headers: { 'User-Agent': UA['User-Agent'] } })
  if (!r.ok) throw new Error(`Download failed: HTTP ${r.status} for ${url}`)
  const total = Number(r.headers.get('content-length')) || 0
  let done = 0
  const body = Readable.fromWeb(r.body)
  body.on('data', (c) => { done += c.length; onProgress?.(done, total) })
  await pipeline(body, fs.createWriteStream(file))
  return file
}

const sha256 = (file) => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha256')
  fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject)
})

const unzip = (zip, outDir) => services.exec(runtime.sevenZip(), ['x', '-y', `-o${outDir}`, zip])

// ---------------------------------------------------------------- engine (9drive)
async function checkCore() {
  const current = services.coreInfo()
  const latest = await getJson(`https://api.github.com/repos/${REPO}/commits/${BRANCH}`)
  const info = {
    current: { commit: current.commit, date: current.commitDate, message: current.commitMessage, builtAt: current.builtAt },
    latest: { commit: latest.sha, date: latest.commit?.committer?.date, message: latest.commit?.message?.split('\n')[0] },
    updateAvailable: Boolean(current.commit && latest.sha !== current.commit),
    changes: [],
  }
  if (info.updateAvailable) {
    try {
      const cmp = await getJson(`https://api.github.com/repos/${REPO}/compare/${current.commit}...${latest.sha}`)
      info.behindBy = cmp.ahead_by
      info.changes = (cmp.commits || []).slice(-30).reverse().map((c) => ({ sha: c.sha.slice(0, 7), message: c.commit.message.split('\n')[0], date: c.commit.committer?.date }))
    } catch (e) { log.warn(`compare failed: ${e.message}`) }
  }
  settings.set('lastUpdateCheck', { at: new Date().toISOString(), core: info.latest.commit, updateAvailable: info.updateAvailable })
  return info
}

async function applyCore(progress, { commit } = {}) {
  if (busy) throw new Error('An update is already running.')
  busy = true
  const say = (message, extra = {}) => { log.info(message); progress?.({ phase: 'update', message, ...extra }) }
  const previousDir = services.activeCoreDir()
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cloudedrive-update-'))
  let backupFile = null
  let switched = false
  try {
    const target = commit ? await getJson(`https://api.github.com/repos/${REPO}/commits/${commit}`) : await getJson(`https://api.github.com/repos/${REPO}/commits/${BRANCH}`)
    const sha = target.sha
    say(`Downloading 9drive ${sha.slice(0, 7)}…`)
    const zip = await download(`https://codeload.github.com/${REPO}/zip/${sha}`, path.join(work, 'src.zip'), (d) => progress?.({ phase: 'update', message: `Downloading source… ${(d / 1048576).toFixed(1)} MB` }))
    await unzip(zip, path.join(work, 'src'))
    const srcDir = path.join(work, 'src', fs.readdirSync(path.join(work, 'src'))[0])
    const outDir = path.join(ensureDir(path.join(dataDir(), 'cores')), sha.slice(0, 12))
    say('Building the new engine (installing packages from npm, this can take a few minutes)…')
    await buildCore({
      srcDir, outDir, nodeExe: runtime.node(),
      meta: { repo: REPO, branch: BRANCH, commit: sha, commitDate: target.commit?.committer?.date, commitMessage: target.commit?.message?.split('\n')[0] },
      log: (line) => { log.info(`[build] ${line}`); progress?.({ phase: 'update', message: line.slice(0, 160) }) },
    })
    say('Backing up the database…')
    backupFile = await services.backupDatabase(path.join(dataDir(), 'backups', `pre-update-${new Date().toISOString().replace(/[:.]/g, '-')}.sql`))
    say('Restarting the engine with the new version…')
    await services.stopBackend()
    switched = true
    await services.startBackend((m) => say(m), outDir)
    settings.set('activeCoreDir', outDir)
    // Keep the bundled core and the previous one; remove older downloaded engines.
    for (const d of fs.readdirSync(path.join(dataDir(), 'cores'))) {
      const full = path.join(dataDir(), 'cores', d)
      if (full !== outDir && full !== previousDir) fs.rmSync(full, { recursive: true, force: true })
    }
    say(`Engine updated to ${sha.slice(0, 7)}.`)
    return { ok: true, commit: sha, backupFile }
  } catch (err) {
    log.error(err)
    if (switched) {
      progress?.({ phase: 'update', message: 'Update failed — restoring the previous version…' })
      await services.stopBackend().catch(() => undefined)
      if (backupFile) await services.restoreDatabase(backupFile).catch((e) => log.error(`DB restore failed: ${e.message}`))
      await services.startBackend(null, previousDir).catch((e) => log.error(`Restart of previous engine failed: ${e.message}`))
    }
    throw new Error(`Engine update failed: ${err.message}`)
  } finally {
    busy = false
    fs.rmSync(work, { recursive: true, force: true })
  }
}

/** Return to the engine version that shipped with the installer. */
async function resetToBundledCore(progress) {
  if (busy) throw new Error('An update is already running.')
  const current = services.activeCoreDir()
  if (current === bundledCoreDir()) return { ok: true, unchanged: true }
  progress?.({ phase: 'update', message: 'Backing up the database…' })
  await services.backupDatabase(path.join(dataDir(), 'backups', `pre-reset-${Date.now()}.sql`))
  await services.stopBackend()
  settings.set('activeCoreDir', null)
  await services.startBackend((m) => progress?.({ phase: 'update', message: m }), bundledCoreDir())
  return { ok: true }
}

// ---------------------------------------------------------------- rclone
async function rcloneVersion() {
  const { stdout } = await services.exec(runtime.rclone(), ['version'])
  return (stdout.match(/rclone v([\d.]+)/) || [])[1] || null
}

async function checkRclone() {
  const latestText = await (await fetch('https://downloads.rclone.org/version.txt')).text()
  const latest = (latestText.match(/v([\d.]+)/) || [])[1]
  const current = await rcloneVersion()
  const newer = (a, b) => { const x = a.split('.').map(Number); const y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0) } return false }
  return { current, latest, updateAvailable: Boolean(latest && current && newer(latest, current)) }
}

async function applyRclone(progress, restartBridge) {
  const { latest } = await checkRclone()
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cloudedrive-rclone-'))
  try {
    const name = `rclone-v${latest}-windows-amd64.zip`
    progress?.({ phase: 'update', message: `Downloading rclone ${latest}…` })
    const zip = await download(`https://downloads.rclone.org/v${latest}/${name}`, path.join(work, name))
    const sums = await (await fetch(`https://downloads.rclone.org/v${latest}/SHA256SUMS`)).text()
    const expected = (sums.split('\n').find((l) => l.includes(name)) || '').trim().split(/\s+/)[0]
    const actual = await sha256(zip)
    if (!expected || expected !== actual) throw new Error('rclone download failed verification (SHA-256 mismatch).')
    await unzip(zip, path.join(work, 'x'))
    const exe = path.join(work, 'x', `rclone-v${latest}-windows-amd64`, 'rclone.exe')
    const dest = ensureDir(path.join(dataDir(), 'tools', 'rclone'))
    await restartBridge?.('stop')
    fs.copyFileSync(exe, path.join(dest, 'rclone.exe.new'))
    fs.renameSync(path.join(dest, 'rclone.exe.new'), path.join(dest, 'rclone.exe'))
    await restartBridge?.('start')
    return { ok: true, version: latest }
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
}

module.exports = { checkCore, applyCore, resetToBundledCore, checkRclone, applyRclone, rcloneVersion, isBusy: () => busy }
