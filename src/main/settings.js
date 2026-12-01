'use strict'
// Persistent app settings. Secrets are encrypted with Windows DPAPI via Electron safeStorage.
const fs = require('node:fs')
const crypto = require('node:crypto')
const { safeStorage } = require('electron')
const { sub } = require('./paths')

const FILE = () => sub('settings.json')
let cache = null

function load() {
  if (cache) return cache
  try { cache = JSON.parse(fs.readFileSync(FILE(), 'utf8')) } catch { cache = {} }
  return cache
}

function save() {
  const tmp = FILE() + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2))
  fs.renameSync(tmp, FILE())
}

function get(key, fallback) {
  const v = load()[key]
  return v === undefined ? fallback : v
}

function set(key, value) {
  load()[key] = value
  save()
}

function encrypt(plain) {
  if (safeStorage.isEncryptionAvailable()) return 'dpapi:' + safeStorage.encryptString(plain).toString('base64')
  return 'plain:' + Buffer.from(plain).toString('base64')
}

function decrypt(stored) {
  if (!stored) return null
  const [kind, data] = [stored.slice(0, stored.indexOf(':')), stored.slice(stored.indexOf(':') + 1)]
  if (kind === 'dpapi') return safeStorage.decryptString(Buffer.from(data, 'base64'))
  return Buffer.from(data, 'base64').toString('utf8')
}

function getSecret(key) {
  return decrypt(get(`secret.${key}`))
}

function setSecret(key, value) {
  set(`secret.${key}`, encrypt(value))
}

/** Returns an existing secret or creates a random one. */
function ensureSecret(key, bytes = 32) {
  let v = getSecret(key)
  if (!v) {
    v = crypto.randomBytes(bytes).toString('hex')
    setSecret(key, v)
  }
  return v
}

module.exports = { get, set, getSecret, setSecret, ensureSecret }
