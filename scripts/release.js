'use strict'
// Builds the Windows installer and the portable installer zip with an incrementing version number.
//   node scripts/release.js            -> bump patch if this version was already released, build, zip
//   node scripts/release.js --no-bump  -> rebuild the current version
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { execFileSync } = require('node:child_process')

const APP = path.resolve(__dirname, '..')
const ROOT = path.resolve(APP, '..')
const STAGING = path.join(ROOT, 'staging')
const OUT = path.join(ROOT, 'release')
const pkgFile = path.join(APP, 'package.json')
const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'))
const sevenZip = require('7zip-bin').path7za

const zipName = (v) => `VU3INI-CloudeDrive-Installer-v${v}.zip`

// ---------------------------------------------------------------- version
if (!process.argv.includes('--no-bump') && fs.existsSync(path.join(OUT, zipName(pkg.version)))) {
  const [a, b, c] = pkg.version.split('.').map(Number)
  pkg.version = `${a}.${b}.${c + 1}`
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n')
}
const version = pkg.version
console.log(`\n=== Building VU3INI CloudeDrive v${version} ===\n`)

// ---------------------------------------------------------------- staging checks
const need = ['runtime/node/node.exe', 'runtime/mariadb/bin/mariadbd.exe', 'runtime/rclone/rclone.exe', 'core/backend/dist/server.js', 'core/frontend/dist/index.html', 'core/core.json']
for (const n of need) if (!fs.existsSync(path.join(STAGING, n))) throw new Error(`Missing ${n} in staging. Run the core build first (npm run build:core).`)
fs.mkdirSync(path.join(STAGING, 'runtime', 'launcher'), { recursive: true })
fs.copyFileSync(path.join(APP, 'launcher', 'backend-entry.mjs'), path.join(STAGING, 'runtime', 'launcher', 'backend-entry.mjs'))

// ---------------------------------------------------------------- licences
const lic = path.join(STAGING, 'licenses')
fs.rmSync(lic, { recursive: true, force: true })
fs.mkdirSync(lic, { recursive: true })
const copyLic = (from, to) => { if (fs.existsSync(from)) fs.copyFileSync(from, path.join(lic, to)); else console.warn(`licence not found: ${from}`) }
copyLic(path.join(APP, 'build', 'license.txt'), 'VU3INI-CloudeDrive-NOTICE.txt')
copyLic(path.join(STAGING, 'core', 'LICENSE'), '9drive-LICENSE-Apache-2.0.txt')
copyLic(path.join(STAGING, 'runtime', 'mariadb', 'COPYING'), 'MariaDB-COPYING-GPLv2.txt')
copyLic(path.join(STAGING, 'runtime', 'mariadb', 'THIRDPARTY'), 'MariaDB-THIRDPARTY.txt')
copyLic(path.join(STAGING, 'runtime', 'node', 'LICENSE'), 'Node.js-LICENSE.txt')
copyLic(path.join(APP, 'node_modules', '7zip-bin', 'LICENSE.txt'), '7zip-bin-LICENSE.txt')
copyLic(path.join(APP, 'node_modules', 'node-unrar-js', 'LICENSE.md'), 'node-unrar-js-LICENSE.md')
copyLic(path.join(APP, 'node_modules', 'pdf-lib', 'LICENSE.md'), 'pdf-lib-LICENSE.md')
copyLic(path.join(APP, 'node_modules', 'electron', 'dist', 'LICENSE'), 'Electron-LICENSE.txt')
fs.writeFileSync(path.join(lic, 'rclone-LICENSE-MIT.txt'), `rclone is licensed under the MIT License.\nCopyright (C) 2012 by Nick Craig-Wood http://www.craig-wood.com/nick/\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.\n\nSource: https://github.com/rclone/rclone\n`)

// ---------------------------------------------------------------- installer
console.log('Running electron-builder (NSIS installer)…')
const builderCli = path.join(APP, 'node_modules', 'electron-builder', 'cli.js')
execFileSync(process.execPath, [builderCli, '--win', 'nsis', '--x64', '--publish', 'never'], { cwd: APP, stdio: 'inherit', env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' } })
const setupName = `VU3INI-CloudeDrive-Setup-v${version}.exe`
const setupPath = path.join(ROOT, 'dist', 'electron', setupName)
if (!fs.existsSync(setupPath)) throw new Error(`Installer not found: ${setupPath}`)

// ---------------------------------------------------------------- zip package
const core = JSON.parse(fs.readFileSync(path.join(STAGING, 'core', 'core.json'), 'utf8'))
const pkgDir = path.join(ROOT, 'dist', `package-v${version}`)
fs.rmSync(pkgDir, { recursive: true, force: true })
fs.mkdirSync(pkgDir, { recursive: true })
fs.copyFileSync(setupPath, path.join(pkgDir, setupName))
const sha = crypto.createHash('sha256').update(fs.readFileSync(setupPath)).digest('hex')
fs.writeFileSync(path.join(pkgDir, 'SHA256SUMS.txt'), `${sha}  ${setupName}\r\n`)
fs.copyFileSync(path.join(APP, 'build', 'license.txt'), path.join(pkgDir, 'LICENSE-and-NOTICES.txt'))
const readme = fs.readFileSync(path.join(APP, 'build', 'README-INSTALL.txt'), 'utf8')
  .replaceAll('{{VERSION}}', version).replaceAll('{{SETUP}}', setupName)
  .replaceAll('{{CORE}}', `${core.commit.slice(0, 7)} (${core.commitDate?.slice(0, 10)})`).replaceAll('{{DATE}}', new Date().toISOString().slice(0, 10))
fs.writeFileSync(path.join(pkgDir, 'README-INSTALL.txt'), readme.replace(/\r?\n/g, '\r\n'))

fs.mkdirSync(OUT, { recursive: true })
const zipPath = path.join(OUT, zipName(version))
fs.rmSync(zipPath, { force: true })
execFileSync(sevenZip, ['a', '-tzip', '-mx=1', zipPath, path.join(pkgDir, '*')], { stdio: 'ignore' })
const mb = (p) => (fs.statSync(p).size / 1048576).toFixed(1)
console.log(`\nInstaller: ${setupPath} (${mb(setupPath)} MB)\nZip:       ${zipPath} (${mb(zipPath)} MB)\nSHA-256:   ${sha}\n`)
