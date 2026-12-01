'use strict'
const fs = require('node:fs')
const path = require('node:path')

let stream = null
const listeners = new Set()

function init(logDir) {
  fs.mkdirSync(logDir, { recursive: true })
  const file = path.join(logDir, 'app.log')
  try {
    if (fs.existsSync(file) && fs.statSync(file).size > 5 * 1024 * 1024) fs.renameSync(file, path.join(logDir, 'app.old.log'))
  } catch { /* ignore */ }
  stream = fs.createWriteStream(file, { flags: 'a' })
  return file
}

function write(level, scope, msg) {
  const line = `${new Date().toISOString()} [${level}] [${scope}] ${msg}`
  if (stream) stream.write(line + '\n')
  if (process.env.CLOUDEDRIVE_DEBUG || level === 'ERROR') console.log(line)
  for (const l of listeners) { try { l(line) } catch { /* ignore */ } }
}

function logger(scope) {
  return {
    info: (m) => write('INFO', scope, m),
    warn: (m) => write('WARN', scope, m),
    error: (m) => write('ERROR', scope, m instanceof Error ? (m.stack || m.message) : m),
  }
}

module.exports = { init, logger, onLine: (fn) => { listeners.add(fn); return () => listeners.delete(fn) } }
