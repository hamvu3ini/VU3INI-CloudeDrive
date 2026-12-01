'use strict'
// Builds a runnable copy of the upstream 9drive repository ("core").
// Used both at packaging time (scripts/build-core.js) and at runtime by the updater.
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')

const SKIP = new Set(['node_modules', '.git', 'dist', '.env'])

function copyDir(src, dst, skip = SKIP) {
  fs.mkdirSync(dst, { recursive: true })
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue
    const s = path.join(src, entry.name)
    const d = path.join(dst, entry.name)
    if (entry.isDirectory()) copyDir(s, d, skip)
    else if (entry.isFile()) fs.copyFileSync(s, d)
  }
}

function run(cmd, args, { cwd, env, log }) {
  return new Promise((resolve, reject) => {
    log?.(`> ${path.basename(cmd)} ${args.join(' ')}  (in ${cwd})`)
    const child = spawn(cmd, args, { cwd, env, windowsHide: true })
    const onData = (buf) => String(buf).split(/\r?\n/).filter(Boolean).forEach((l) => log?.(l))
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('error', reject)
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error(`${path.basename(cmd)} ${args[0] ?? ''} exited with code ${code}`)))
  })
}

/**
 * @param {object} o
 * @param {string} o.srcDir   upstream repo checkout (contains backend/ and frontend/)
 * @param {string} o.outDir   destination core directory (will be replaced)
 * @param {string} o.nodeExe  node.exe to use
 * @param {object} o.meta     extra metadata written to core.json (commit, commitDate, repo)
 * @param {(line:string)=>void} [o.log]
 */
async function buildCore({ srcDir, outDir, nodeExe, meta = {}, log = console.log }) {
  const nodeDir = path.dirname(nodeExe)
  const npmCli = path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js')
  if (!fs.existsSync(npmCli)) throw new Error(`npm not found next to ${nodeExe}`)
  const work = `${outDir}.building`
  fs.rmSync(work, { recursive: true, force: true })
  log(`Copying sources from ${srcDir}`)
  copyDir(path.join(srcDir, 'backend'), path.join(work, 'backend'))
  copyDir(path.join(srcDir, 'frontend'), path.join(work, 'frontend'))
  for (const f of ['LICENSE', 'README.md']) if (fs.existsSync(path.join(srcDir, f))) fs.copyFileSync(path.join(srcDir, f), path.join(work, f))

  const env = {
    ...process.env,
    PATH: `${nodeDir};${process.env.PATH}`,
    CHECKPOINT_DISABLE: '1',
    PRISMA_HIDE_UPDATE_MESSAGE: '1',
    NODE_ENV: 'development', // devDependencies are needed for the build steps
    npm_config_update_notifier: 'false',
    npm_config_fund: 'false',
    npm_config_audit: 'false',
  }
  delete env.VITE_API_URL
  // npm 11 blocks dependency install scripts unless allow-listed. Only these packages need them
  // (Prisma engine download, argon2 prebuilt binding, esbuild binary).
  // npm rejects --allow-scripts for project installs, so it goes into each project's .npmrc.
  const npmrc = ['prisma', '@prisma/client', '@prisma/engines', 'argon2', 'esbuild'].map((p) => `allow-scripts[]=${p}`).join('\n') + '\n'
  for (const dir of ['backend', 'frontend']) fs.appendFileSync(path.join(work, dir, '.npmrc'), `\n${npmrc}`)
  const npm = (args, cwd) => run(nodeExe, [npmCli, ...args], { cwd, env, log })
  const backend = path.join(work, 'backend')
  const frontend = path.join(work, 'frontend')

  log('Installing backend dependencies')
  await npm(['ci', '--include=dev', '--no-audit', '--no-fund'], backend)
  const prismaCli = path.join(backend, 'node_modules', 'prisma', 'build', 'index.js')
  log('Generating database client (for compile)')
  await run(nodeExe, [prismaCli, 'generate'], { cwd: backend, env, log })
  log('Compiling backend')
  await run(nodeExe, [path.join(backend, 'node_modules', 'typescript', 'bin', 'tsc')], { cwd: backend, env, log })
  log('Removing backend build-only dependencies')
  await npm(['prune', '--omit=dev', '--no-audit', '--no-fund'], backend)
  log('Generating database client')
  await run(nodeExe, [prismaCli, 'generate'], { cwd: backend, env, log })
  if (!fs.existsSync(path.join(backend, 'dist', 'server.js'))) throw new Error('Backend build did not produce dist/server.js')

  log('Installing frontend dependencies')
  // frontend/.env is tracked upstream; drop it so the build uses the same-origin /api default
  fs.rmSync(path.join(frontend, '.env'), { force: true })
  await npm(['ci', '--include=dev', '--no-audit', '--no-fund'], frontend)
  log('Building frontend')
  await run(nodeExe, [path.join(frontend, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], { cwd: frontend, env: { ...env, NODE_ENV: 'production' }, log })
  if (!fs.existsSync(path.join(frontend, 'dist', 'index.html'))) throw new Error('Frontend build did not produce dist/index.html')
  // Only the static build is needed at runtime.
  for (const entry of fs.readdirSync(frontend)) if (entry !== 'dist' && entry !== 'package.json') fs.rmSync(path.join(frontend, entry), { recursive: true, force: true })

  const info = { ...meta, builtAt: new Date().toISOString(), nodeVersion: process.versions.node }
  fs.writeFileSync(path.join(work, 'core.json'), JSON.stringify(info, null, 2))
  fs.rmSync(outDir, { recursive: true, force: true })
  fs.renameSync(work, outDir)
  log(`Core ready at ${outDir}`)
  return info
}

module.exports = { buildCore, copyDir, run }
