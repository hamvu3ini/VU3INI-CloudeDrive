'use strict'
// Starts, monitors and stops the local services: MariaDB, the 9drive backend and the rclone S3 bridge.
const fs = require('node:fs')
const path = require('node:path')
const net = require('node:net')
const http = require('node:http')
const { spawn, execFile } = require('node:child_process')
const { PORTS, ORIGIN, dataDir, sub, ensureDir, runtime, bundledCoreDir } = require('./paths')
const settings = require('./settings')
const { logger } = require('./log')

const log = logger('services')
const procs = {}
let quitting = false

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function portOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const s = net.connect({ port, host })
    s.once('connect', () => { s.destroy(); resolve(true) })
    s.once('error', () => resolve(false))
    s.setTimeout(800, () => { s.destroy(); resolve(false) })
  })
}

function httpGet(url, timeout = 2000) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout }, (res) => {
      let body = ''
      res.on('data', (c) => { body += c })
      res.on('end', () => resolve({ status: res.statusCode, body }))
    })
    req.on('error', () => resolve(null))
    req.on('timeout', () => { req.destroy(); resolve(null) })
  })
}

function exec(file, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      if (err) { err.stdout = stdout; err.stderr = stderr; return reject(err) }
      resolve({ stdout, stderr })
    })
  })
}

/** Kill a leftover process from a previous crashed session, identified by its pid file. */
async function killStale(name, exeName) {
  const pidFile = sub('run', `${name}.pid`)
  if (!fs.existsSync(pidFile)) return
  const pid = Number(fs.readFileSync(pidFile, 'utf8'))
  fs.rmSync(pidFile, { force: true })
  if (!pid) return
  try {
    const { stdout } = await exec('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'])
    if (stdout.toLowerCase().includes(exeName.toLowerCase())) {
      log.warn(`Stopping leftover ${name} process ${pid}`)
      await exec('taskkill', ['/PID', String(pid), '/T', '/F']).catch(() => undefined)
      await sleep(800)
    }
  } catch { /* ignore */ }
}

function startProcess(name, file, args, opts = {}) {
  const logFile = sub('logs', `${name}.log`)
  const out = fs.createWriteStream(logFile, { flags: 'a' })
  out.write(`\n===== ${new Date().toISOString()} starting ${name} =====\n`)
  const child = spawn(file, args, { windowsHide: true, ...opts })
  child.stdout?.pipe(out, { end: false })
  child.stderr?.pipe(out, { end: false })
  fs.writeFileSync(sub('run', `${name}.pid`), String(child.pid))
  procs[name] = child
  child.on('exit', (code, signal) => {
    out.write(`===== ${name} exited code=${code} signal=${signal} =====\n`)
    if (procs[name] === child) delete procs[name]
    fs.rmSync(sub('run', `${name}.pid`), { force: true })
    if (!quitting && !child.expectedExit) {
      log.error(`${name} exited unexpectedly (code ${code}). See logs/${name}.log`)
      for (const fn of crashListeners) fn(name, code)
    }
  })
  child.on('error', (err) => log.error(`${name} failed to start: ${err.message}`))
  return child
}

const crashListeners = new Set()

async function stopProcess(name, timeoutMs = 8000) {
  const child = procs[name]
  if (!child) return
  child.expectedExit = true
  const exited = new Promise((r) => child.once('exit', r))
  try { child.kill() } catch { /* ignore */ }
  await Promise.race([exited, sleep(timeoutMs)])
  if (procs[name] === child) {
    await exec('taskkill', ['/PID', String(child.pid), '/T', '/F']).catch(() => undefined)
    await Promise.race([exited, sleep(2000)])
  }
}

// ---------------------------------------------------------------- MariaDB
const DB_NAME = 'cloudedrive'

function dbPaths() {
  const bin = runtime.mariadbBin()
  return {
    bin,
    mariadbd: path.join(bin, 'mariadbd.exe'),
    install: path.join(bin, 'mariadb-install-db.exe'),
    admin: path.join(bin, 'mariadb-admin.exe'),
    client: path.join(bin, 'mariadb.exe'),
    dump: path.join(bin, 'mariadb-dump.exe'),
    datadir: path.join(dataDir(), 'db', 'data'),
  }
}

function dbEnv() {
  return { ...process.env, MYSQL_PWD: settings.ensureSecret('dbRootPassword', 18) }
}

function dbUrl() {
  const pw = encodeURIComponent(settings.ensureSecret('dbRootPassword', 18))
  return `mysql://root:${pw}@127.0.0.1:${PORTS.db}/${DB_NAME}`
}

async function dbQuery(sql) {
  const p = dbPaths()
  return exec(p.client, ['-uroot', '-h127.0.0.1', `-P${PORTS.db}`, '--batch', '-e', sql], { env: dbEnv() })
}

async function dbPing() {
  const p = dbPaths()
  try {
    await exec(p.admin, ['-uroot', '-h127.0.0.1', `-P${PORTS.db}`, '--connect-timeout=2', 'ping'], { env: dbEnv() })
    return true
  } catch { return false }
}

async function startDatabase(progress) {
  const p = dbPaths()
  const rootPw = settings.ensureSecret('dbRootPassword', 18)
  if (!fs.existsSync(path.join(p.datadir, 'mysql'))) {
    progress?.('Creating local database (first run)…')
    fs.rmSync(p.datadir, { recursive: true, force: true })
    ensureDir(path.dirname(p.datadir))
    log.info('Initialising MariaDB data directory')
    await exec(p.install, [`--datadir=${p.datadir}`, `--password=${rootPw}`, `--port=${PORTS.db}`])
  }
  await killStale('mariadb', 'mariadbd.exe')
  if (await portOpen(PORTS.db)) {
    if (await dbPing()) { log.info('Reusing running database'); return }
    throw new Error(`Port ${PORTS.db} is used by another program. Close it and restart ${'VU3INI CloudeDrive'}.`)
  }
  progress?.('Starting database…')
  startProcess('mariadb', p.mariadbd, [
    `--defaults-file=${path.join(p.datadir, 'my.ini')}`,
    `--datadir=${p.datadir}`,
    `--port=${PORTS.db}`,
    '--bind-address=127.0.0.1',
    '--character-set-server=utf8mb4',
    '--collation-server=utf8mb4_unicode_ci',
    '--innodb-buffer-pool-size=96M',
    '--max-allowed-packet=64M',
    '--console',
  ], { cwd: p.bin })
  for (let i = 0; i < 60; i++) {
    if (await dbPing()) break
    if (!procs.mariadb) throw new Error('The database failed to start. See logs/mariadb.log.')
    await sleep(500)
  }
  if (!(await dbPing())) throw new Error('The database did not respond in time. See logs/mariadb.log.')
  await dbQuery(`CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`)
  log.info('Database ready')
}

async function stopDatabase() {
  if (!procs.mariadb) return
  const p = dbPaths()
  procs.mariadb.expectedExit = true
  try {
    await exec(p.admin, ['-uroot', '-h127.0.0.1', `-P${PORTS.db}`, 'shutdown'], { env: dbEnv() })
  } catch (e) { log.warn(`Graceful DB shutdown failed: ${e.message}`) }
  await stopProcess('mariadb', 15000)
}

/** Dumps the database to a .sql file (used before updates and for user backups). */
async function backupDatabase(file) {
  const p = dbPaths()
  ensureDir(path.dirname(file))
  const { stdout } = await exec(p.dump, ['-uroot', '-h127.0.0.1', `-P${PORTS.db}`, '--single-transaction', '--routines', '--databases', DB_NAME], { env: dbEnv(), maxBuffer: 1024 * 1024 * 1024 })
  fs.writeFileSync(file, stdout)
  return file
}

async function restoreDatabase(file) {
  const p = dbPaths()
  await new Promise((resolve, reject) => {
    const child = spawn(p.client, ['-uroot', '-h127.0.0.1', `-P${PORTS.db}`], { env: dbEnv(), windowsHide: true })
    let err = ''
    child.stderr.on('data', (d) => { err += d })
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error(err || `restore exited ${code}`)))
    fs.createReadStream(file).pipe(child.stdin)
  })
}

// ---------------------------------------------------------------- Core (9drive)
function activeCoreDir() {
  const updated = settings.get('activeCoreDir')
  if (updated && fs.existsSync(path.join(updated, 'backend', 'dist', 'server.js'))) return updated
  return bundledCoreDir()
}

function coreInfo(dir = activeCoreDir()) {
  try { return { dir, ...JSON.parse(fs.readFileSync(path.join(dir, 'core.json'), 'utf8')) } } catch { return { dir } }
}

function backendEnv(coreDir) {
  return {
    ...process.env,
    NODE_ENV: 'production',
    CORE_BACKEND_DIR: path.join(coreDir, 'backend'),
    DATABASE_URL: dbUrl(),
    APP_PORT: String(PORTS.backend),
    FRONTEND_URL: ORIGIN,
    JWT_ACCESS_SECRET: settings.ensureSecret('jwtSecret', 32),
    TOKEN_ENCRYPTION_KEY: settings.ensureSecret('tokenEncryptionKey', 32),
    ALLOW_REGISTRATION: settings.get('ownerEmail') ? 'false' : 'true',
    MAX_UPLOAD_BYTES: String(settings.get('maxUploadBytes', 5 * 1024 ** 3)),
    CHECKPOINT_DISABLE: '1',
    PRISMA_HIDE_UPDATE_MESSAGE: '1',
    DOTENV_CONFIG_QUIET: 'true',
  }
}

async function migrate(coreDir = activeCoreDir()) {
  const backend = path.join(coreDir, 'backend')
  log.info('Applying database migrations')
  const { stdout } = await exec(runtime.node(), [path.join(backend, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'], { cwd: backend, env: backendEnv(coreDir) })
  log.info(stdout.split('\n').filter((l) => /migration|applied|No pending/i.test(l)).join(' | '))
}

async function startBackend(progress, coreDir = activeCoreDir()) {
  await killStale('backend', 'node.exe')
  if (await portOpen(PORTS.backend)) throw new Error(`Port ${PORTS.backend} is used by another program.`)
  progress?.('Preparing database schema…')
  await migrate(coreDir)
  progress?.('Starting CloudeDrive engine…')
  const started = Date.now()
  startProcess('backend', runtime.node(), [runtime.launcher()], { cwd: path.join(coreDir, 'backend'), env: backendEnv(coreDir) })
  // The first start after installing can be slow while Windows Defender scans the engine's files.
  const deadline = started + 180000
  let hinted = false
  while (Date.now() < deadline) {
    const r = await httpGet(`http://127.0.0.1:${PORTS.backend}/health`)
    if (r?.status === 200) { log.info(`Backend ready in ${((Date.now() - started) / 1000).toFixed(1)}s (core ${coreInfo(coreDir).commit?.slice(0, 7) ?? 'bundled'})`); return }
    if (!procs.backend) throw new Error('The CloudeDrive engine failed to start. See logs/backend.log.')
    if (!hinted && Date.now() - started > 8000) { hinted = true; progress?.('Starting CloudeDrive engine… (the first start after installing can take a minute)') }
    await sleep(300)
  }
  throw new Error('The CloudeDrive engine did not respond in time. See logs/backend.log.')
}

const stopBackend = () => stopProcess('backend')

// ---------------------------------------------------------------- rclone S3 bridge
function rcloneConfigPath() {
  return sub('rclone', 'rclone.conf')
}

function bridgeKeys() {
  return { accessKeyId: 'cloudedrive', secretAccessKey: settings.ensureSecret('bridgeSecret', 24) }
}

async function startBridge(hasUpstreams) {
  await stopProcess('rclone-s3')
  await killStale('rclone-s3', 'rclone.exe')
  if (!hasUpstreams) return false
  const { accessKeyId, secretAccessKey } = bridgeKeys()
  startProcess('rclone-s3', runtime.rclone(), [
    '--config', rcloneConfigPath(),
    'serve', 's3', 'cdcombine:',
    '--addr', `127.0.0.1:${PORTS.s3bridge}`,
    '--auth-key', `${accessKeyId},${secretAccessKey}`,
    '--vfs-cache-mode', 'writes',
    '--vfs-write-back', '2s',
    '--cache-dir', ensureDir(path.join(dataDir(), 'rclone', 'cache')),
    '--dir-cache-time', '30s',
    '--log-level', 'NOTICE',
  ])
  for (let i = 0; i < 40; i++) {
    if (await portOpen(PORTS.s3bridge)) return true
    if (!procs['rclone-s3']) throw new Error('The cloud bridge failed to start. See logs/rclone-s3.log.')
    await sleep(250)
  }
  throw new Error('The cloud bridge did not start in time.')
}

async function stopAll() {
  quitting = true
  await Promise.allSettled([stopProcess('rclone-s3'), stopBackend()])
  await stopDatabase()
}

function status() {
  return Object.fromEntries(['mariadb', 'backend', 'rclone-s3'].map((n) => [n, Boolean(procs[n])]))
}

module.exports = {
  startDatabase, stopDatabase, backupDatabase, restoreDatabase, dbQuery,
  startBackend, stopBackend, migrate, activeCoreDir, coreInfo,
  startBridge, bridgeKeys, rcloneConfigPath,
  stopAll, status, exec, portOpen, httpGet, onCrash: (fn) => crashListeners.add(fn),
  setQuitting: (v) => { quitting = v },
}
