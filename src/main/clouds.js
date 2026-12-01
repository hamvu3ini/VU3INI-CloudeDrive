'use strict'
// Cloud accounts connected through rclone (OneDrive, Google Drive, Dropbox, Box, pCloud, Yandex,
// Mega, WebDAV/Nextcloud, SFTP, SMB, FTP, local/NAS folders). Each one is exposed to the 9drive
// engine as an S3-compatible "bucket" through the local rclone S3 bridge, so uploads are routed across
// all of them exactly like 9drive's own Google Drive / S3 accounts.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { shell } = require('electron')
const { PORTS, dataDir, runtime } = require('./paths')
const services = require('./services')
const settings = require('./settings')
const api = require('./api')
const { logger } = require('./log')

const log = logger('clouds')
const FOLDER = 'CloudeDrive' // folder created in each cloud to hold CloudeDrive files

const PROVIDERS = [
  { type: 'onedrive', name: 'OneDrive', label: 'Microsoft OneDrive', short: 'onedrive', auth: 'oauth', note: 'Personal, Business and SharePoint. Signs in through your web browser.' },
  { type: 'drive', name: 'Google Drive', label: 'Google Drive (quick connect)', short: 'gdrive', auth: 'oauth', note: 'Signs in through your web browser using the built-in connector. No Google Cloud setup needed.' },
  { type: 'dropbox', name: 'Dropbox', label: 'Dropbox', short: 'dropbox', auth: 'oauth', note: 'Signs in through your web browser.' },
  { type: 'box', name: 'Box', label: 'Box', short: 'box', auth: 'oauth', note: 'Signs in through your web browser.' },
  { type: 'pcloud', name: 'pCloud', label: 'pCloud', short: 'pcloud', auth: 'oauth', fields: [{ key: 'hostname', label: 'Data region', type: 'select', options: [['api.pcloud.com', 'United States'], ['eapi.pcloud.com', 'Europe']], help: 'The region chosen when your pCloud account was created.' }] },
  { type: 'yandex', name: 'Yandex Disk', label: 'Yandex Disk', short: 'yandex', auth: 'oauth' },
  { type: 'mega', name: 'MEGA', label: 'MEGA', short: 'mega', auth: 'form', fields: [
    { key: 'user', label: 'MEGA email', type: 'text', required: true, help: 'The email you use to sign in to MEGA.' },
    { key: 'pass', label: 'MEGA password', type: 'password', required: true, secret: true, help: 'Stored encrypted (rclone obscured) in your profile.' }] },
  { type: 'webdav', name: 'WebDAV', label: 'WebDAV / Nextcloud / ownCloud', short: 'webdav', auth: 'form', fields: [
    { key: 'url', label: 'Server URL', type: 'text', required: true, help: 'For Nextcloud: https://your-server/remote.php/dav/files/USERNAME/' },
    { key: 'vendor', label: 'Server type', type: 'select', options: [['nextcloud', 'Nextcloud'], ['owncloud', 'ownCloud'], ['sharepoint', 'SharePoint (user/pass)'], ['other', 'Other WebDAV']], help: 'Selects server-specific optimisations.' },
    { key: 'user', label: 'User name', type: 'text' },
    { key: 'pass', label: 'Password / app password', type: 'password', secret: true, help: 'Use an app password if your server supports them.' }] },
  { type: 'sftp', name: 'SFTP', label: 'SFTP server', short: 'sftp', auth: 'form', fields: [
    { key: 'host', label: 'Host', type: 'text', required: true }, { key: 'port', label: 'Port', type: 'text', placeholder: '22' },
    { key: 'user', label: 'User name', type: 'text', required: true }, { key: 'pass', label: 'Password', type: 'password', secret: true, help: 'Leave empty to use your SSH agent / keys.' }] },
  { type: 'smb', name: 'Network share', label: 'Windows share / NAS (SMB)', short: 'smb', auth: 'form', fields: [
    { key: 'host', label: 'Server name or IP', type: 'text', required: true, help: 'For \\\\NAS\\Share enter NAS here and choose the share below.' },
    { key: 'share', label: 'Share name', type: 'text', required: true, local: true },
    { key: 'user', label: 'User name', type: 'text' }, { key: 'pass', label: 'Password', type: 'password', secret: true },
    { key: 'domain', label: 'Domain', type: 'text', placeholder: 'WORKGROUP' }] },
  { type: 'ftp', name: 'FTP', label: 'FTP server', short: 'ftp', auth: 'form', fields: [
    { key: 'host', label: 'Host', type: 'text', required: true }, { key: 'port', label: 'Port', type: 'text', placeholder: '21' },
    { key: 'user', label: 'User name', type: 'text' }, { key: 'pass', label: 'Password', type: 'password', secret: true },
    { key: 'explicit_tls', label: 'Use explicit TLS', type: 'select', options: [['false', 'No'], ['true', 'Yes']] }] },
  { type: 'local', name: 'Local folder', label: 'Folder on this PC / USB / mapped drive', short: 'local', auth: 'form', fields: [
    { key: 'path', label: 'Folder', type: 'folder', required: true, local: true, help: 'A CloudeDrive folder is created inside it. Good for external disks and NAS drive letters.' }] },
]

// ---------------------------------------------------------------- config file helpers
function confPath() { return services.rcloneConfigPath() }

function readConf() {
  const text = fs.existsSync(confPath()) ? fs.readFileSync(confPath(), 'utf8') : ''
  const sections = {}
  let cur = null
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\[(.+)\]\s*$/)
    if (m) { cur = m[1]; sections[cur] = {}; continue }
    const kv = line.match(/^([^=#;]+?)\s*=\s*(.*)$/)
    if (cur && kv) sections[cur][kv[1]] = kv[2]
  }
  return sections
}

function writeConf(sections) {
  const out = Object.entries(sections).map(([name, kv]) => `[${name}]\n${Object.entries(kv).map(([k, v]) => `${k} = ${v}`).join('\n')}\n`).join('\n')
  fs.mkdirSync(path.dirname(confPath()), { recursive: true })
  fs.writeFileSync(confPath(), out)
}

function rclone(args, { input, timeout = 0, onStdout } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(runtime.rclone(), ['--config', confPath(), ...args], { windowsHide: true })
    let stdout = ''
    let stderr = ''
    let timer = null
    if (timeout) timer = setTimeout(() => { child.kill(); reject(new Error(`rclone ${args[0]} timed out`)) }, timeout)
    child.stdout.on('data', (d) => { stdout += d; onStdout?.(String(d), child) })
    child.stderr.on('data', (d) => { stderr += d; onStdout?.(String(d), child) })
    child.on('error', reject)
    child.on('close', (code) => {
      if (timer) clearTimeout(timer)
      if (code === 0) resolve(stdout)
      else reject(new Error(cleanErr(stderr) || `rclone ${args[0]} failed (${code})`))
    })
    if (input !== undefined) { child.stdin.write(input); child.stdin.end() }
  })
}

function cleanErr(s) {
  const lines = String(s).split(/\r?\n/).map((l) => l.replace(/^\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d (ERROR|NOTICE|CRITICAL|Failed to \w+)\s*:?\s*/, '')).filter((l) => l.trim())
  return lines.slice(-3).join(' ')
}

const obscure = async (secret) => (await rclone(['obscure', '-'], { input: secret })).trim()

// ---------------------------------------------------------------- registry of our clouds
function list() { return settings.get('clouds', []) }
function saveList(items) { settings.set('clouds', items) }

function quoteUpstream(s) { return /\s/.test(s) ? `"${s}"` : s }

/** Root path inside a remote where CloudeDrive keeps its files. */
function rootFor(cloud) {
  if (cloud.type === 'local') return `${cloud.remote}:${cloud.basePath.replace(/\\/g, '/')}/${FOLDER}`
  if (cloud.type === 'smb') return `${cloud.remote}:${cloud.smbShare}/${FOLDER}`
  return `${cloud.remote}:${FOLDER}`
}

async function rebuildBridge() {
  const conf = readConf()
  const clouds = list()
  if (clouds.length) conf.cdcombine = { type: 'combine', upstreams: clouds.map((c) => quoteUpstream(`${c.bucket}=${rootFor(c)}`)).join(' ') }
  else delete conf.cdcombine
  writeConf(conf)
  return services.startBridge(clouds.length > 0)
}

// ---------------------------------------------------------------- OAuth sign-in
let pendingAuth = null

function cancelAuth() {
  if (pendingAuth) { try { pendingAuth.kill() } catch { /* ignore */ } pendingAuth = null }
}

async function authorize(type) {
  cancelAuth()
  let opened = false
  const out = await rclone(['authorize', type, '--auth-no-open-browser'], {
    timeout: 10 * 60 * 1000,
    onStdout: (chunk, child) => {
      pendingAuth = child
      const m = chunk.match(/https?:\/\/127\.0\.0\.1:53682\/auth\?state=[\w-]+/)
      if (m && !opened) { opened = true; shell.openExternal(m[0]) }
    },
  }).finally(() => { pendingAuth = null })
  const m = out.match(/--->\s*([\s\S]*?)\s*<---End paste/)
  if (!m) throw new Error('Sign-in did not return a token.')
  return m[1].trim()
}

async function whoAmI(type, tokenJson) {
  try {
    const token = JSON.parse(tokenJson).access_token
    const H = { Authorization: `Bearer ${token}` }
    if (type === 'onedrive') {
      const r = await fetch('https://graph.microsoft.com/v1.0/me/drive', { headers: H })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error?.message || 'Could not read OneDrive details')
      return { account: d.owner?.user?.email || d.owner?.user?.displayName || 'OneDrive', extra: { drive_id: d.id, drive_type: d.driveType } }
    }
    if (type === 'drive') {
      const r = await fetch('https://www.googleapis.com/drive/v3/about?fields=user', { headers: H })
      const d = await r.json()
      return { account: d.user?.emailAddress || 'Google Drive' }
    }
    if (type === 'dropbox') {
      const r = await fetch('https://api.dropboxapi.com/2/users/get_current_account', { method: 'POST', headers: H })
      const d = await r.json()
      return { account: d.email || 'Dropbox' }
    }
    if (type === 'box') {
      const r = await fetch('https://api.box.com/2.0/users/me', { headers: H })
      const d = await r.json()
      return { account: d.login || 'Box' }
    }
  } catch (e) {
    if (type === 'onedrive') throw e
    log.warn(`Could not read account name for ${type}: ${e.message}`)
  }
  return { account: PROVIDERS.find((p) => p.type === type)?.label || type }
}

// ---------------------------------------------------------------- quotas / 9drive registration
async function about(remoteSpec) {
  try { return JSON.parse(await rclone(['about', remoteSpec, '--json'], { timeout: 60000 })) } catch { return null }
}

async function folderSize(cloud) {
  try { return JSON.parse(await rclone(['size', rootFor(cloud), '--json'], { timeout: 120000 })).bytes || 0 } catch { return 0 }
}

async function registerWithEngine(cloud) {
  const info = await about(cloud.type === 'local' ? rootFor(cloud) : `${cloud.remote}:`)
  let quotaBytes = null
  if (info && typeof info.free === 'number') quotaBytes = String(Math.max(0, Math.floor(info.free + await folderSize(cloud))))
  const { accessKeyId, secretAccessKey } = services.bridgeKeys()
  const res = await api.json('POST', '/connected-accounts/s3', {
    name: cloud.displayName,
    bucket: cloud.bucket,
    region: 'us-east-1',
    endpoint: `http://127.0.0.1:${PORTS.s3bridge}`,
    accessKeyId,
    secretAccessKey,
    forcePathStyle: true,
    quotaBytes,
  })
  return { connectedAccountId: res.account.id, quota: info }
}

async function syncQuotas() {
  const clouds = list()
  for (const c of clouds) {
    try {
      const r = await registerWithEngine(c)
      c.connectedAccountId = r.connectedAccountId
      c.lastQuota = r.quota
      c.lastError = null
    } catch (e) {
      c.lastError = e.message
      log.warn(`Quota sync failed for ${c.displayName}: ${e.message}`)
    }
  }
  saveList(clouds)
  return clouds
}

// ---------------------------------------------------------------- add / remove
function shortAccount(a) {
  const s = String(a)
  if (s.length <= 42) return s
  const parts = s.split(/[\\/]/).filter(Boolean)
  return parts.length > 2 ? `${parts[0]}\\…\\${parts.slice(-2).join('\\')}` : `${s.slice(0, 20)}…${s.slice(-18)}`
}

async function add(type, values = {}) {
  const provider = PROVIDERS.find((p) => p.type === type)
  if (!provider) throw new Error(`Unknown provider ${type}`)
  for (const f of provider.fields || []) if (f.required && !String(values[f.key] || '').trim()) throw new Error(`${f.label} is required.`)

  const clouds = list()
  let n = 1
  while (clouds.some((c) => c.bucket === `${provider.short}-${n}`)) n++
  const remote = `cd_${provider.short}_${n}`
  const bucket = `${provider.short}-${n}`
  const section = { type }
  let account = values.label || provider.label

  if (provider.auth === 'oauth') {
    const token = await authorize(type)
    section.token = token
    const who = await whoAmI(type, token)
    account = who.account
    Object.assign(section, who.extra || {})
    if (type === 'drive') section.scope = 'drive'
  }
  for (const f of provider.fields || []) {
    const v = String(values[f.key] ?? '').trim()
    if (!v || f.local) continue
    section[f.key] = f.secret ? await obscure(v) : v
  }
  if (type === 'smb' && values.share) section.__share = values.share
  if (type === 'local') {
    if (!fs.existsSync(values.path)) throw new Error('That folder does not exist.')
    account = values.path
  } else if (provider.auth === 'form') {
    account = values.user ? `${values.user}@${values.host || values.url || type}` : (values.host || values.url || provider.label)
  }

  const share = section.__share
  delete section.__share
  const conf = readConf()
  conf[remote] = section
  writeConf(conf)

  const cloud = {
    remote, bucket, type, providerLabel: provider.label, account,
    displayName: `${provider.name} — ${shortAccount(account)}`,
    basePath: type === 'local' ? values.path : '',
    smbShare: type === 'smb' ? share : undefined,
    createdAt: new Date().toISOString(),
  }
  try {
    // Verify access and create the CloudeDrive folder.
    await rclone(['mkdir', rootFor(cloud)], { timeout: 120000 })
  } catch (e) {
    const c2 = readConf(); delete c2[remote]; writeConf(c2)
    throw new Error(`Could not access ${provider.label}: ${e.message}`)
  }
  clouds.push(cloud)
  saveList(clouds)
  try {
    await rebuildBridge()
    const r = await registerWithEngine(cloud)
    cloud.connectedAccountId = r.connectedAccountId
    cloud.lastQuota = r.quota
    saveList(clouds)
  } catch (e) {
    await remove(remote, { keepEngine: true }).catch(() => undefined)
    throw new Error(`Connected to ${provider.label}, but CloudeDrive could not use it: ${e.message}`)
  }
  log.info(`Added cloud ${cloud.displayName} as ${bucket}`)
  return cloud
}

async function remove(remote, { keepEngine = false } = {}) {
  const clouds = list()
  const cloud = clouds.find((c) => c.remote === remote)
  if (!cloud) throw new Error('Cloud not found')
  if (!keepEngine && cloud.connectedAccountId) await api.json('DELETE', `/connected-accounts/${cloud.connectedAccountId}`).catch((e) => log.warn(`Engine disconnect: ${e.message}`))
  saveList(clouds.filter((c) => c.remote !== remote))
  const conf = readConf()
  delete conf[remote]
  writeConf(conf)
  await rebuildBridge()
  log.info(`Removed cloud ${cloud.displayName}`)
}

// ---------------------------------------------------------------- raw browsing of whole clouds
function remoteRoot(cloud) {
  if (cloud.type === 'local') return `${cloud.remote}:${cloud.basePath.replace(/\\/g, '/')}`
  if (cloud.type === 'smb') return `${cloud.remote}:${cloud.smbShare}`
  return `${cloud.remote}:`
}

function spec(cloud, rel = '') {
  const root = remoteRoot(cloud)
  const clean = String(rel).replace(/\\/g, '/').replace(/^\/+/, '')
  if (clean.split('/').includes('..')) throw new Error('Invalid path')
  if (!clean) return root
  return root.endsWith(':') ? root + clean : `${root}/${clean}`
}

const byRemote = (remote) => {
  const c = list().find((x) => x.remote === remote)
  if (!c) throw new Error('Cloud not found')
  return c
}

async function browse(remote, rel) {
  const cloud = byRemote(remote)
  const out = await rclone(['lsjson', spec(cloud, rel)], { timeout: 180000 })
  return JSON.parse(out).map((e) => ({ name: e.Name, path: (rel ? `${rel.replace(/\/$/, '')}/` : '') + e.Name, isDir: e.IsDir, size: e.Size, modTime: e.ModTime, mimeType: e.MimeType }))
}

async function rawDownload(remote, rel, destDir) {
  const cloud = byRemote(remote)
  const dest = path.join(destDir, path.basename(rel))
  await rclone(['copyto', spec(cloud, rel), dest], { timeout: 0 })
  return dest
}

async function rawUpload(remote, relDir, localPaths) {
  const cloud = byRemote(remote)
  for (const p of localPaths) {
    const st = fs.statSync(p)
    const target = spec(cloud, `${relDir ? relDir.replace(/\/$/, '') + '/' : ''}${path.basename(p)}`)
    await rclone([st.isDirectory() ? 'copy' : 'copyto', p, target])
  }
}

async function rawDelete(remote, rel, isDir) {
  const cloud = byRemote(remote)
  if (!rel) throw new Error('Refusing to delete the cloud root')
  await rclone([isDir ? 'purge' : 'deletefile', spec(cloud, rel)])
}

async function rawMkdir(remote, rel) { await rclone(['mkdir', spec(byRemote(remote), rel)]) }

async function rawRename(remote, rel, newName) {
  if (/[\\/]/.test(newName)) throw new Error('Name cannot contain slashes')
  const cloud = byRemote(remote)
  const parent = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ''
  await rclone(['moveto', spec(cloud, rel), spec(cloud, parent ? `${parent}/${newName}` : newName)])
}

/** Copy a file from a cloud (outside CloudeDrive) into the unified library. */
async function importToLibrary(remote, rel, folderId) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cloudedrive-import-'))
  try {
    const local = await rawDownload(remote, rel, tmp)
    return await api.uploadFile(local, { folderId })
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}

async function aboutCloud(remote) { return about(remoteRoot(byRemote(remote))) }

module.exports = {
  PROVIDERS, list, add, remove, cancelAuth, rebuildBridge, syncQuotas, browse, rawDownload, rawUpload, rawDelete,
  rawMkdir, rawRename, importToLibrary, aboutCloud, rclone, readConf, writeConf, rootFor,
}
