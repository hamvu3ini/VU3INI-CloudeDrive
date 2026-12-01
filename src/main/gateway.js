'use strict'
// Local web gateway (loopback only):
//   /_vu3ini/*  -> CloudeDrive shell UI (this app)
//   /api/*      -> 9drive backend (streaming proxy, same as upstream nginx.conf)
//   /*          -> 9drive frontend build with SPA fallback
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const { PORTS } = require('./paths')
const { logger } = require('./log')

const log = logger('gateway')

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm', '.map': 'application/json',
}

// The upstream PWA service worker would cache old builds across core updates. Replace it with one
// that unregisters itself.
const KILL_SW = `self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>{e.waitUntil((async()=>{const ks=await caches.keys();await Promise.all(ks.map(k=>caches.delete(k)));await self.registration.unregister();const cs=await self.clients.matchAll();cs.forEach(c=>c.navigate(c.url))})())});`

const CONNECTED_PAGE = (ok) => `<!doctype html><html><head><meta charset="utf-8"><title>VU3INI CloudeDrive</title>
<style>body{font-family:Segoe UI,system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0;background:#f4f7fb;color:#0f172a}
.c{background:#fff;padding:36px 44px;border-radius:16px;box-shadow:0 10px 40px rgba(15,23,42,.12);text-align:center;max-width:460px}
h1{font-size:20px;margin:12px 0 6px}p{color:#475569;line-height:1.5}img{width:72px;height:72px;border-radius:50%}</style></head>
<body><div class="c"><img src="/_vu3ini/img/logo.png" alt=""><h1>${ok ? 'Google Drive connected' : 'Google Drive was not connected'}</h1>
<p>${ok ? 'You can close this browser tab and return to <b>VU3INI CloudeDrive</b>. Your new account appears there automatically.' : 'Close this tab, return to VU3INI CloudeDrive and try again. Check that the Client ID, secret and redirect URI match the values shown in the app.'}</p></div></body></html>`

function sendFile(res, file, extraHeaders = {}) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Not found') }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream'
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': 'no-cache', ...extraHeaders })
    fs.createReadStream(file).pipe(res)
  })
}

function safeJoin(root, urlPath) {
  const decoded = decodeURIComponent(urlPath.split('?')[0])
  const p = path.normalize(path.join(root, decoded))
  return p.startsWith(path.normalize(root)) ? p : null
}

function proxy(req, res, targetPath) {
  const headers = { ...req.headers, host: `127.0.0.1:${PORTS.backend}`, 'x-forwarded-proto': 'http', 'x-forwarded-host': req.headers.host }
  const upstream = http.request({ host: '127.0.0.1', port: PORTS.backend, method: req.method, path: targetPath, headers }, (up) => {
    res.writeHead(up.statusCode || 502, up.headers)
    up.pipe(res)
  })
  upstream.setTimeout(0)
  upstream.on('error', (err) => {
    log.warn(`proxy ${req.method} ${targetPath} failed: ${err.message}`)
    if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'application/json' }) }
    res.end(JSON.stringify({ code: 'ENGINE_UNAVAILABLE', message: 'The CloudeDrive engine is not running. It may be restarting — try again in a moment.' }))
  })
  req.pipe(upstream)
}

function createGateway({ shellDir, getFrontendDir, onGoogleConnected }) {
  const handler = (req, res) => {
    // DNS-rebinding protection: only accept requests addressed to localhost.
    const host = String(req.headers.host || '').toLowerCase()
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) { res.writeHead(403); return res.end('Forbidden') }
    const url = req.url || '/'

    if (url.startsWith('/api/') || url === '/api') return proxy(req, res, url.replace(/^\/api/, '') || '/')

    if (url.startsWith('/_vu3ini/')) {
      const file = safeJoin(shellDir, url.slice('/_vu3ini/'.length))
      if (!file) { res.writeHead(400); return res.end() }
      return sendFile(res, file)
    }

    if (url === '/sw.js' || url.startsWith('/sw.js?')) {
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' })
      return res.end(KILL_SW)
    }
    if (url.startsWith('/registerSW.js')) {
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' })
      return res.end('/* service worker disabled in the desktop app */')
    }

    // Google OAuth finishes in the system browser; show a friendly page there and tell the app.
    if (url.startsWith('/google-connected') && !/Electron/i.test(String(req.headers['user-agent']))) {
      const ok = /status=success/.test(url)
      onGoogleConnected?.(ok)
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end(CONNECTED_PAGE(ok))
    }

    const root = getFrontendDir()
    const file = safeJoin(root, url === '/' ? '/index.html' : url)
    if (file && fs.existsSync(file) && fs.statSync(file).isFile()) return sendFile(res, file)
    return sendFile(res, path.join(root, 'index.html'))
  }

  const servers = []
  async function listen() {
    const listenOn = (host) => new Promise((resolve, reject) => {
      const s = http.createServer(handler)
      s.keepAliveTimeout = 65000
      s.requestTimeout = 0
      s.once('error', reject)
      s.listen(PORTS.gateway, host, () => { servers.push(s); resolve() })
    })
    await listenOn('127.0.0.1')
    await listenOn('::1').catch(() => log.warn('IPv6 loopback unavailable; gateway on 127.0.0.1 only'))
    log.info(`Gateway listening on http://localhost:${PORTS.gateway}`)
  }
  function close() { for (const s of servers) s.close() }
  return { listen, close }
}

module.exports = { createGateway }
