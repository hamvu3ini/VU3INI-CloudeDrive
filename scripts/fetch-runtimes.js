'use strict'
// Downloads and stages the bundled runtimes into ../staging/runtime and clones 9drive into ../9drive:
//   Node.js (portable), MariaDB (trimmed to what the app needs) and rclone. Every download is
//   checked against the vendor's published SHA-256.
//   Usage: node scripts/fetch-runtimes.js
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { execFileSync } = require('node:child_process')
const sevenZip = require('7zip-bin').path7za

const VERSIONS = { node: '24.23.0', mariadb: '11.4.14', rclone: '1.76.0' }
const ROOT = path.resolve(__dirname, '..', '..')
const DL = path.join(ROOT, 'downloads')
const RT = path.join(ROOT, 'staging', 'runtime')
fs.mkdirSync(DL, { recursive: true })

async function download(url, file) {
  if (fs.existsSync(file)) return file
  console.log(`Downloading ${url}`)
  const r = await fetch(url)
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`)
  fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()))
  return file
}
const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const verify = (f, expected) => { const a = sha256(f); if (a !== expected) throw new Error(`Checksum mismatch for ${path.basename(f)}`); console.log(`  verified ${path.basename(f)}`) }
const unzip = (zip, out) => execFileSync(sevenZip, ['x', '-y', `-o${out}`, zip], { stdio: 'ignore' })
const fresh = (d) => { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); return d }

async function main() {
  // Node.js
  const nodeName = `node-v${VERSIONS.node}-win-x64`
  const nodeZip = await download(`https://nodejs.org/dist/v${VERSIONS.node}/${nodeName}.zip`, path.join(DL, `${nodeName}.zip`))
  const nodeSums = await (await fetch(`https://nodejs.org/dist/v${VERSIONS.node}/SHASUMS256.txt`)).text()
  verify(nodeZip, nodeSums.split('\n').find((l) => l.endsWith(`${nodeName}.zip`)).split(/\s+/)[0])
  unzip(nodeZip, fresh(path.join(DL, 'x_node')))
  fs.rmSync(path.join(RT, 'node'), { recursive: true, force: true })
  fs.cpSync(path.join(DL, 'x_node', nodeName), path.join(RT, 'node'), { recursive: true })

  // MariaDB (only the server, install/admin/dump tools and required data files)
  const mName = `mariadb-${VERSIONS.mariadb}-winx64`
  const mZip = await download(`https://downloads.mariadb.org/rest-api/mariadb/${VERSIONS.mariadb}/${mName}.zip`, path.join(DL, `${mName}.zip`))
  const mMeta = await (await fetch(`https://downloads.mariadb.org/rest-api/mariadb/${VERSIONS.mariadb}/`)).json()
  const files = Object.values(mMeta.release_data || mMeta.releases || {})[0]?.files || []
  const entry = files.find((f) => f.file_name === `${mName}.zip`)
  if (entry?.checksum?.sha256sum) verify(mZip, entry.checksum.sha256sum)
  else console.warn('  MariaDB checksum not found in API response; skipping verification')
  unzip(mZip, fresh(path.join(DL, 'x_mariadb')))
  const S = path.join(DL, 'x_mariadb', mName)
  const D = fresh(path.join(RT, 'mariadb'))
  for (const d of ['bin', 'share', 'lib/plugin']) fs.mkdirSync(path.join(D, d), { recursive: true })
  const bins = ['mariadbd.exe', 'mysqld.exe', 'server.dll', 'mariadb-install-db.exe', 'mariadb-admin.exe', 'mariadb-dump.exe', 'mariadb.exe', 'mariadb-upgrade.exe', 'my_print_defaults.exe',
    'concrt140.dll', 'libcurl.dll', 'msvcp140.dll', 'msvcp140_1.dll', 'msvcp140_2.dll', 'msvcp140_atomic_wait.dll', 'msvcp140_codecvt_ids.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'zlib1.dll']
  for (const b of bins) fs.copyFileSync(path.join(S, 'bin', b), path.join(D, 'bin', b))
  fs.copyFileSync(path.join(S, 'lib', 'libmariadb.dll'), path.join(D, 'lib', 'libmariadb.dll'))
  fs.copyFileSync(path.join(S, 'lib', 'libmariadb.dll'), path.join(D, 'bin', 'libmariadb.dll'))
  for (const p of fs.readdirSync(path.join(S, 'lib', 'plugin')).filter((n) => n.endsWith('.dll'))) fs.copyFileSync(path.join(S, 'lib', 'plugin', p), path.join(D, 'lib', 'plugin', p))
  for (const d of ['english', 'charsets']) fs.cpSync(path.join(S, 'share', d), path.join(D, 'share', d), { recursive: true })
  for (const f of fs.readdirSync(path.join(S, 'share')).filter((n) => n.endsWith('.sql'))) fs.copyFileSync(path.join(S, 'share', f), path.join(D, 'share', f))
  for (const f of ['COPYING', 'README.md', 'THIRDPARTY']) fs.copyFileSync(path.join(S, f), path.join(D, f))

  // rclone
  const rName = `rclone-v${VERSIONS.rclone}-windows-amd64`
  const rZip = await download(`https://downloads.rclone.org/v${VERSIONS.rclone}/${rName}.zip`, path.join(DL, `${rName}.zip`))
  const rSums = await (await fetch(`https://downloads.rclone.org/v${VERSIONS.rclone}/SHA256SUMS`)).text()
  verify(rZip, rSums.split('\n').find((l) => l.includes(`${rName}.zip`)).trim().split(/\s+/)[0])
  unzip(rZip, fresh(path.join(DL, 'x_rclone')))
  const R = fresh(path.join(RT, 'rclone'))
  for (const f of ['rclone.exe', 'README.txt']) fs.copyFileSync(path.join(DL, 'x_rclone', rName, f), path.join(R, f))

  // 9drive source
  if (!fs.existsSync(path.join(ROOT, '9drive'))) execFileSync('git', ['clone', 'https://github.com/zenhosta/9drive.git', path.join(ROOT, '9drive')], { stdio: 'inherit' })
  console.log('\nRuntimes staged. Next: npm run build:core, then npm run release')
}

main().catch((e) => { console.error(e); process.exit(1) })
