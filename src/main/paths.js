'use strict'
const path = require('node:path')
const fs = require('node:fs')
const { app } = require('electron')

const APP_NAME = 'VU3INI CloudeDrive'

const PORTS = Object.freeze({
  gateway: 47800, // UI + API gateway (fixed: used in Google OAuth redirect URI)
  backend: 47801, // 9drive backend (internal)
  db: 47802, // MariaDB (internal)
  s3bridge: 47803, // rclone S3 bridge (internal)
})

const ORIGIN = `http://localhost:${PORTS.gateway}`

function resourcesDir() {
  // Packaged: <install>/resources. Development: ../staging (built by scripts).
  return app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '..', '..', '..', 'staging')
}

function dataDir() {
  const dir = process.env.CLOUDEDRIVE_DATA_DIR || path.join(app.getPath('appData'), APP_NAME)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function sub(...parts) {
  const p = path.join(dataDir(), ...parts)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  return p
}

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true })
  return p
}

const runtime = {
  node: () => path.join(resourcesDir(), 'runtime', 'node', 'node.exe'),
  mariadbBin: () => path.join(resourcesDir(), 'runtime', 'mariadb', 'bin'),
  rclone: () => {
    // An updated rclone downloaded by the updater takes precedence over the bundled copy.
    const updated = path.join(dataDir(), 'tools', 'rclone', 'rclone.exe')
    return fs.existsSync(updated) ? updated : path.join(resourcesDir(), 'runtime', 'rclone', 'rclone.exe')
  },
  launcher: () => app.isPackaged
    ? path.join(resourcesDir(), 'runtime', 'launcher', 'backend-entry.mjs')
    : path.resolve(__dirname, '..', '..', 'launcher', 'backend-entry.mjs'),
  sevenZip: () => {
    const p = require('7zip-bin').path7za
    return p.replace('app.asar', 'app.asar.unpacked')
  },
}

function bundledCoreDir() {
  return path.join(resourcesDir(), 'core')
}

module.exports = { APP_NAME, PORTS, ORIGIN, resourcesDir, dataDir, sub, ensureDir, runtime, bundledCoreDir }
