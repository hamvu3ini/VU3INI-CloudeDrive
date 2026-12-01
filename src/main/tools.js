'use strict'
// File tools that need the local machine: archives (zip/7z/tar/tar.gz/rar), extraction, content hashing
// for duplicate detection, and combining files (PDF / images -> PDF, text, CSV).
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { nativeImage } = require('electron')
const api = require('./api')
const { runtime, sub } = require('./paths')
const { logger } = require('./log')

const log = logger('tools')

function tmpDir(prefix) { return fs.mkdtempSync(path.join(os.tmpdir(), `cloudedrive-${prefix}-`)) }

function safeName(name) {
  return String(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').slice(0, 200) || 'file'
}

function uniquePath(dir, name) {
  let p = path.join(dir, name)
  const ext = path.extname(name)
  const base = name.slice(0, name.length - ext.length)
  for (let i = 2; fs.existsSync(p); i++) p = path.join(dir, `${base} (${i})${ext}`)
  return p
}

function runProc(file, args, { cwd, onLine } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, windowsHide: true })
    let err = ''
    child.stdout.on('data', (d) => String(d).split(/\r|\n/).forEach((l) => l.trim() && onLine?.(l.trim())))
    child.stderr.on('data', (d) => { err += d })
    child.on('error', reject)
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error(err.trim().split(/\r?\n/).slice(-2).join(' ') || `${path.basename(file)} exited with code ${code}`)))
  })
}

function findWinRar() {
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramW6432].filter(Boolean)
  for (const r of roots) {
    const p = path.join(r, 'WinRAR', 'Rar.exe')
    if (fs.existsSync(p)) return p
  }
  return null
}

function capabilities() {
  return { formats: ['zip', '7z', 'tar', 'tar.gz', ...(findWinRar() ? ['rar'] : [])], rarCreate: Boolean(findWinRar()), rarExtract: true }
}

/**
 * Downloads library items into a local staging directory, keeping folder structure.
 * items: [{ type: 'file', id } | { type: 'folder', id }]
 */
async function stageItems(items, dir, progress) {
  const [files, folders] = await Promise.all([api.listFiles(), api.listFolders()])
  const fileById = new Map(files.map((f) => [f.id, f]))
  const childrenOf = (id) => folders.filter((f) => f.parentId === id)
  const filesIn = (id) => files.filter((f) => f.folderId === id)
  const jobs = []
  const addFolder = (folder, rel) => {
    const here = path.join(rel, safeName(folder.name))
    jobs.push({ mkdir: here })
    for (const f of filesIn(folder.id)) jobs.push({ file: f, rel: here })
    for (const c of childrenOf(folder.id)) addFolder(c, here)
  }
  for (const it of items) {
    if (it.type === 'file') { const f = fileById.get(it.id); if (f) jobs.push({ file: f, rel: '' }) }
    else { const fo = folders.find((x) => x.id === it.id); if (fo) addFolder(fo, '') }
  }
  const fileJobs = jobs.filter((j) => j.file)
  const totalBytes = fileJobs.reduce((s, j) => s + Number(j.file.sizeBytes || 0), 0)
  let doneBytes = 0
  let i = 0
  for (const j of jobs) {
    if (j.mkdir) { fs.mkdirSync(path.join(dir, j.mkdir), { recursive: true }); continue }
    i++
    const target = uniquePath(path.join(dir, j.rel), safeName(j.file.name))
    const before = doneBytes
    progress?.({ phase: 'download', message: `Downloading ${j.file.name} (${i}/${fileJobs.length})`, done: doneBytes, total: totalBytes })
    await api.downloadFile(j.file.id, target, (d) => progress?.({ phase: 'download', message: `Downloading ${j.file.name} (${i}/${fileJobs.length})`, done: before + d, total: totalBytes }))
    doneBytes = before + Number(j.file.sizeBytes || 0)
  }
  if (!fileJobs.length) throw new Error('Nothing to process: the selection contains no files.')
  return { count: fileJobs.length, totalBytes }
}

/** Create an archive from library items. */
async function createArchive(opts, progress) {
  const { items, format = 'zip', level = 5, password = '', name = 'Archive', saveTo, uploadToLibrary, folderId } = opts
  if (!saveTo && !uploadToLibrary) throw new Error('Choose where to save the archive.')
  const work = tmpDir('zip')
  const src = path.join(work, 'src')
  fs.mkdirSync(src)
  try {
    const staged = await stageItems(items, src, progress)
    const ext = format === 'tar.gz' ? '.tar.gz' : `.${format}`
    const outName = safeName(name.replace(/\.(zip|7z|tar|tar\.gz|tgz|rar)$/i, '')) + ext
    const out = path.join(work, outName)
    progress?.({ phase: 'compress', message: `Compressing ${staged.count} file(s) into ${outName}…` })
    const sz = runtime.sevenZip()
    const lvl = Math.max(0, Math.min(9, Number(level) || 0))
    const onLine = (l) => { const m = l.match(/(\d+)%/); if (m) progress?.({ phase: 'compress', message: `Compressing… ${m[1]}%`, done: Number(m[1]), total: 100 }) }
    if (format === 'zip' || format === '7z') {
      const args = ['a', `-t${format}`, `-mx=${lvl}`, '-bsp1', '-y']
      if (password) args.push(`-p${password}`, ...(format === '7z' ? ['-mhe=on'] : ['-mem=AES256']))
      await runProc(sz, [...args, out, path.join(src, '*')], { onLine })
    } else if (format === 'tar' || format === 'tar.gz') {
      if (password) throw new Error('TAR archives cannot be password protected. Use ZIP or 7z.')
      const tarFile = format === 'tar' ? out : out.replace(/\.gz$/, '')
      await runProc(sz, ['a', '-ttar', '-bsp1', '-y', tarFile, path.join(src, '*')], { onLine })
      if (format === 'tar.gz') {
        await runProc(sz, ['a', '-tgzip', `-mx=${lvl}`, '-bsp1', '-y', out, tarFile], { onLine })
        fs.rmSync(tarFile, { force: true })
      }
    } else if (format === 'rar') {
      const rar = findWinRar()
      if (!rar) throw new Error('Creating RAR archives needs WinRAR installed (RAR is a proprietary format). ZIP and 7z are available without it.')
      const args = ['a', '-r', '-ep1', `-m${Math.round(lvl * 5 / 9)}`, '-idq', '-y']
      if (password) args.push(`-hp${password}`)
      await runProc(rar, [...args, out, path.join(src, '*')])
    } else throw new Error(`Unsupported format ${format}`)

    const result = { name: outName, size: fs.statSync(out).size, files: staged.count }
    if (saveTo) {
      fs.mkdirSync(path.dirname(saveTo), { recursive: true })
      fs.copyFileSync(out, saveTo)
      result.localPath = saveTo
    }
    if (uploadToLibrary) {
      progress?.({ phase: 'upload', message: `Uploading ${outName} to CloudeDrive…` })
      result.libraryFile = await api.uploadFile(out, { folderId: folderId || undefined, name: outName })
    }
    return result
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
}

async function extractRar(file, outDir, password) {
  const { createExtractorFromFile } = require('node-unrar-js')
  const extractor = await createExtractorFromFile({ filepath: file, targetPath: outDir, password: password || undefined })
  const { files } = extractor.extract()
  for (const f of files) { /* iterate to perform extraction */ void f }
}

/** Extract an archive (library file or local file) either to a local folder or into the library. */
async function extractArchive(opts, progress) {
  const { fileId, localFile, password = '', toLocalDir, toLibrary, folderId } = opts
  const work = tmpDir('unzip')
  try {
    let archive = localFile
    let baseName = localFile ? path.basename(localFile) : null
    if (fileId) {
      const meta = (await api.json('GET', `/files/${fileId}`)).file
      baseName = meta.name
      archive = path.join(work, safeName(meta.name))
      progress?.({ phase: 'download', message: `Downloading ${meta.name}…` })
      await api.downloadFile(fileId, archive)
    }
    const out = path.join(work, 'out')
    fs.mkdirSync(out)
    progress?.({ phase: 'extract', message: `Extracting ${baseName}…` })
    if (/\.rar$/i.test(archive)) await extractRar(archive, out, password)
    else {
      await runProc(runtime.sevenZip(), ['x', '-y', '-bsp1', `-p${password}`, `-o${out}`, archive])
      // .tar.gz -> extract the inner .tar too
      const inner = fs.readdirSync(out)
      if (inner.length === 1 && /\.tar$/i.test(inner[0])) {
        const tar = path.join(out, inner[0])
        await runProc(runtime.sevenZip(), ['x', '-y', `-o${out}`, tar])
        fs.rmSync(tar, { force: true })
      }
    }
    const folderName = baseName.replace(/\.(tar\.gz|tgz|zip|7z|rar|tar|gz)$/i, '')
    const result = { name: folderName }
    if (toLocalDir) {
      const dest = uniquePath(toLocalDir, safeName(folderName))
      fs.cpSync(out, dest, { recursive: true })
      result.localPath = dest
    }
    if (toLibrary) result.library = await uploadTree(out, folderName, folderId || null, progress)
    return result
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
}

/** Uploads a local directory tree into the library under a new folder. */
async function uploadTree(dir, folderName, parentId, progress) {
  const root = (await api.json('POST', '/folders', { name: folderName, parentId })).folder
  let uploaded = 0
  const failed = []
  const walk = async (d, fid) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) {
        const f = (await api.json('POST', '/folders', { name: e.name, parentId: fid })).folder
        await walk(p, f.id)
      } else if (e.isFile()) {
        progress?.({ phase: 'upload', message: `Uploading ${e.name}…` })
        try { await api.uploadFile(p, { folderId: fid }); uploaded++ } catch (err) { failed.push({ name: e.name, message: err.message }) }
      }
    }
  }
  await walk(dir, root.id)
  return { folderId: root.id, uploaded, failed }
}

/** Upload local files/folders (from Explorer drag & drop or the Upload button). */
async function uploadLocal(paths, folderId, progress) {
  const results = { uploaded: 0, failed: [] }
  let i = 0
  for (const p of paths) {
    i++
    const st = fs.statSync(p)
    if (st.isDirectory()) {
      const r = await uploadTree(p, path.basename(p), folderId || null, progress)
      results.uploaded += r.uploaded
      results.failed.push(...r.failed)
      continue
    }
    progress?.({ phase: 'upload', message: `Uploading ${path.basename(p)} (${i}/${paths.length})`, done: i - 1, total: paths.length })
    try { await api.uploadFile(p, { folderId }); results.uploaded++ } catch (err) { results.failed.push({ name: path.basename(p), message: err.message }) }
  }
  return results
}

/** Download library items into a local folder (keeps folder structure). */
async function downloadTo(items, destDir, progress) {
  fs.mkdirSync(destDir, { recursive: true })
  const r = await stageItems(items, destDir, progress)
  return { ...r, destDir }
}

// ---------------------------------------------------------------- hashing (duplicate finder)
const HASH_CACHE = () => sub('cache', 'hashes.json')
function loadHashCache() { try { return JSON.parse(fs.readFileSync(HASH_CACHE(), 'utf8')) } catch { return {} } }

async function hashFiles(files, progress) {
  const cache = loadHashCache()
  const out = {}
  let i = 0
  for (const f of files) {
    i++
    const key = `${f.id}:${f.sizeBytes}`
    if (cache[key]) { out[f.id] = cache[key]; continue }
    progress?.({ phase: 'hash', message: `Comparing contents: ${f.name} (${i}/${files.length})`, done: i - 1, total: files.length })
    try {
      out[f.id] = await api.hashFile(f.id)
      cache[key] = out[f.id]
    } catch (e) { log.warn(`hash ${f.name}: ${e.message}`); out[f.id] = null }
  }
  fs.writeFileSync(HASH_CACHE(), JSON.stringify(cache))
  return out
}

// ---------------------------------------------------------------- combine files
async function combine(opts, progress) {
  const { fileIds, kind, name, saveTo, uploadToLibrary, folderId } = opts
  if (!fileIds?.length || fileIds.length < 2) throw new Error('Select at least two files to combine.')
  const work = tmpDir('combine')
  try {
    const all = await api.listFiles()
    const files = fileIds.map((id) => all.find((f) => f.id === id)).filter(Boolean)
    const locals = []
    let i = 0
    for (const f of files) {
      i++
      progress?.({ phase: 'download', message: `Downloading ${f.name} (${i}/${files.length})`, done: i - 1, total: files.length })
      locals.push({ meta: f, path: await api.downloadFile(f.id, path.join(work, `${i}-${safeName(f.name)}`)) })
    }
    progress?.({ phase: 'combine', message: 'Combining…' })
    let outName = safeName(name || 'Combined')
    let buffer
    if (kind === 'pdf') {
      const { PDFDocument } = require('pdf-lib')
      const doc = await PDFDocument.create()
      for (const l of locals) {
        const bytes = fs.readFileSync(l.path)
        const mime = l.meta.mimeType || ''
        if (mime === 'application/pdf' || /\.pdf$/i.test(l.meta.name)) {
          const src = await PDFDocument.load(bytes, { ignoreEncryption: true })
          const pages = await doc.copyPages(src, src.getPageIndices())
          pages.forEach((p) => doc.addPage(p))
        } else if (/^image\//.test(mime) || /\.(png|jpe?g|bmp|gif|ico)$/i.test(l.meta.name)) {
          let img
          if (/jpe?g/.test(mime) || /\.jpe?g$/i.test(l.meta.name)) img = await doc.embedJpg(bytes)
          else if (/png/.test(mime) || /\.png$/i.test(l.meta.name)) img = await doc.embedPng(bytes)
          else {
            const ni = nativeImage.createFromBuffer(bytes)
            if (ni.isEmpty()) throw new Error(`${l.meta.name}: image format not supported for PDF (use JPG or PNG).`)
            img = await doc.embedPng(ni.toPNG())
          }
          // Fit on an A4 page, keeping aspect ratio.
          const A4 = [595.28, 841.89]
          const landscape = img.width > img.height
          const [pw, ph] = landscape ? [A4[1], A4[0]] : A4
          const scale = Math.min((pw - 40) / img.width, (ph - 40) / img.height, 1)
          const page = doc.addPage([pw, ph])
          page.drawImage(img, { x: (pw - img.width * scale) / 2, y: (ph - img.height * scale) / 2, width: img.width * scale, height: img.height * scale })
        } else throw new Error(`${l.meta.name} is not a PDF or image, so it cannot be merged into a PDF.`)
      }
      buffer = Buffer.from(await doc.save())
      if (!/\.pdf$/i.test(outName)) outName += '.pdf'
    } else if (kind === 'csv') {
      const parts = locals.map((l) => fs.readFileSync(l.path, 'utf8').replace(/^﻿/, '').replace(/\s+$/, '').split(/\r?\n/))
      const header = parts[0][0]
      const rows = [header]
      for (const p of parts) rows.push(...(p[0] === header ? p.slice(1) : p))
      buffer = Buffer.from(rows.join('\r\n') + '\r\n', 'utf8')
      if (!/\.csv$/i.test(outName)) outName += '.csv'
    } else {
      buffer = Buffer.from(locals.map((l) => `===== ${l.meta.name} =====\r\n${fs.readFileSync(l.path, 'utf8').replace(/^﻿/, '')}`).join('\r\n\r\n'), 'utf8')
      if (!/\.\w{1,5}$/.test(outName)) outName += '.txt'
    }
    const out = path.join(work, outName)
    fs.writeFileSync(out, buffer)
    const result = { name: outName, size: buffer.length }
    if (saveTo) { fs.copyFileSync(out, saveTo); result.localPath = saveTo }
    if (uploadToLibrary) {
      progress?.({ phase: 'upload', message: `Uploading ${outName}…` })
      result.libraryFile = await api.uploadFile(out, { folderId: folderId || undefined, name: outName })
    }
    return result
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
}

module.exports = { capabilities, createArchive, extractArchive, uploadLocal, downloadTo, hashFiles, combine, uploadTree, findWinRar }
