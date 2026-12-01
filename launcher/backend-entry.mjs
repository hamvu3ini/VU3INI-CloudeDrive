// Starts the upstream 9drive backend unmodified, but forces it to listen on the loopback
// interface only, so the local API is never exposed to the network and Windows Firewall
// never prompts. Run with the bundled node.exe; CORE_BACKEND_DIR points at core/backend.
import http from 'node:http'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const originalListen = http.Server.prototype.listen
http.Server.prototype.listen = function patchedListen(...args) {
  if (typeof args[0] === 'number' || (typeof args[0] === 'string' && /^\d+$/.test(args[0]))) {
    const port = Number(args[0])
    const callback = args.find((a) => typeof a === 'function')
    return originalListen.call(this, port, process.env.BIND_HOST || '127.0.0.1', callback)
  }
  return originalListen.apply(this, args)
}

process.on('uncaughtException', (err) => {
  console.error('[backend] uncaught exception:', err?.stack || err)
})
process.on('unhandledRejection', (err) => {
  console.error('[backend] unhandled rejection:', err?.stack || err)
})

const backendDir = process.env.CORE_BACKEND_DIR
if (!backendDir) throw new Error('CORE_BACKEND_DIR is not set')
await import(pathToFileURL(path.join(backendDir, 'dist', 'server.js')).href)
