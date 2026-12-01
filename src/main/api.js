'use strict'
// Main-process client for the 9drive backend (direct loopback connection).
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { Readable } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const { PORTS } = require('./paths')

const BASE = `http://127.0.0.1:${PORTS.backend}`
let session = null // { accessToken, refreshToken, user }
let credentials = null // { email, password }

const MIME = {
  '.txt': 'text/plain', '.csv': 'text/csv', '.md': 'text/markdown', '.json': 'application/json', '.xml': 'application/xml',
  '.html': 'text/html', '.htm': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.log': 'text/plain',
  '.pdf': 'application/pdf', '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml', '.heic': 'image/heic', '.tif': 'image/tiff', '.tiff': 'image/tiff', '.ico': 'image/x-icon',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
  '.zip': 'application/zip', '.7z': 'application/x-7z-compressed', '.rar': 'application/x-rar-compressed', '.tar': 'application/x-tar',
  '.gz': 'application/gzip', '.tgz': 'application/gzip', '.xz': 'application/x-xz', '.bz2': 'application/x-bzip2',
  '.exe': 'application/vnd.microsoft.portable-executable', '.msi': 'application/x-msi', '.apk': 'application/vnd.android.package-archive',
}
const mimeFor = (name) => MIME[path.extname(name).toLowerCase()] || 'application/octet-stream'

class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code }
}

async function parseError(res) {
  const body = await res.json().catch(() => ({}))
  return new ApiError(res.status, body.code || 'HTTP_' + res.status, body.message || res.statusText)
}

async function login(email, password) {
  credentials = { email, password }
  const res = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })
  if (!res.ok) throw await parseError(res)
  session = await res.json()
  return session
}

async function register(name, email, password) {
  const res = await fetch(`${BASE}/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, email, password }) })
  if (!res.ok) throw await parseError(res)
  credentials = { email, password }
  session = await res.json()
  return session
}

async function refresh() {
  if (session?.refreshToken) {
    const res = await fetch(`${BASE}/auth/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: session.refreshToken }) })
    if (res.ok) { session.accessToken = (await res.json()).accessToken; return true }
  }
  if (credentials) { await login(credentials.email, credentials.password); return true }
  return false
}

async function raw(method, urlPath, { body, headers = {}, retry = true } = {}) {
  if (!session) throw new ApiError(401, 'NOT_SIGNED_IN', 'Not signed in')
  const h = { Authorization: `Bearer ${session.accessToken}`, ...headers }
  let payload = body
  if (body && !(body instanceof FormData) && typeof body !== 'string' && !(body instanceof Readable)) {
    h['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  const res = await fetch(`${BASE}${urlPath}`, { method, headers: h, body: payload, duplex: 'half' })
  if (res.status === 401 && retry && await refresh()) return raw(method, urlPath, { body, headers, retry: false })
  return res
}

async function json(method, urlPath, body) {
  const res = await raw(method, urlPath, { body })
  if (!res.ok) throw await parseError(res)
  return res.json()
}

const listFiles = async () => (await json('GET', '/files')).files
const listFolders = async () => (await json('GET', '/folders?all=1')).folders
const listAccounts = async () => (await json('GET', '/connected-accounts')).accounts

/** Stream a library file into a local path. */
async function downloadFile(fileId, destPath, onProgress) {
  const res = await raw('GET', `/files/${encodeURIComponent(fileId)}/download`)
  if (!res.ok) throw await parseError(res)
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  const total = Number(res.headers.get('content-length')) || 0
  let done = 0
  const body = Readable.fromWeb(res.body)
  body.on('data', (c) => { done += c.length; onProgress?.(done, total) })
  await pipeline(body, fs.createWriteStream(destPath))
  return destPath
}

/** SHA-256 of a library file's content, streamed (nothing written to disk). */
async function hashFile(fileId, onProgress) {
  const res = await raw('GET', `/files/${encodeURIComponent(fileId)}/download`)
  if (!res.ok) throw await parseError(res)
  const hash = crypto.createHash('sha256')
  let done = 0
  for await (const chunk of Readable.fromWeb(res.body)) { hash.update(chunk); done += chunk.length; onProgress?.(done) }
  return hash.digest('hex')
}

/** Upload a local file into the library (optionally into a folder). Returns the created file. */
async function uploadFile(localPath, { folderId, name } = {}) {
  const st = fs.statSync(localPath)
  if (st.size === 0) throw new ApiError(400, 'EMPTY_FILE', `${path.basename(localPath)} is empty (0 bytes); empty files cannot be stored.`)
  const fileName = name || path.basename(localPath)
  const form = new FormData()
  form.append('sizeBytes', String(st.size))
  form.append('fileName', fileName)
  form.append('mimeType', mimeFor(fileName))
  if (folderId) form.append('folderId', folderId)
  form.append('file', await fs.openAsBlob(localPath, { type: mimeFor(fileName) }), fileName)
  const res = await raw('POST', '/uploads', { body: form })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, data.code || 'UPLOAD_FAILED', data.message || 'Upload failed')
  if (data.file) return data.file
  if (data.files?.[0]) return data.files[0]
  throw new ApiError(500, data.failed?.[0]?.code || 'UPLOAD_FAILED', data.failed?.[0]?.message || 'Upload failed')
}

module.exports = {
  login, register, refresh, raw, json, listFiles, listFolders, listAccounts, downloadFile, hashFile, uploadFile, mimeFor,
  getSession: () => session, ApiError,
}
