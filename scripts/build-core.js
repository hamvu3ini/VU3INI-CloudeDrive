'use strict'
// Build-time: compile the upstream 9drive checkout into ../staging/core using the bundled Node runtime.
const path = require('node:path')
const { execSync } = require('node:child_process')
const { buildCore } = require('../src/main/core-builder')

const root = path.resolve(__dirname, '..', '..')
const srcDir = process.argv[2] || path.join(root, '9drive')
const outDir = path.join(root, 'staging', 'core')
const nodeExe = path.join(root, 'staging', 'runtime', 'node', 'node.exe')

const git = (args) => execSync(`git ${args}`, { cwd: srcDir }).toString().trim()
const meta = {
  repo: 'zenhosta/9drive',
  branch: 'main',
  commit: git('rev-parse HEAD'),
  commitDate: git('log -1 --format=%cI'),
  commitMessage: git('log -1 --format=%s'),
}

buildCore({ srcDir, outDir, nodeExe, meta }).catch((err) => {
  console.error(err)
  process.exit(1)
})
