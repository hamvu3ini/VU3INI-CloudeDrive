// Minimal line icon set (24x24, stroke based).
const P = {
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  explorer: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 10h18"/>',
  cloud: '<path d="M17.5 19H7a5 5 0 1 1 .9-9.92A6 6 0 0 1 19 11a4 4 0 0 1-1.5 8z"/>',
  tools: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>',
  update: '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14"/><circle cx="12" cy="17.2" r=".6" fill="currentColor"/>',
  about: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><circle cx="12" cy="7.6" r=".6" fill="currentColor"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  fwd: '<path d="M9 18l6-6-6-6"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  folderPlus: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v6M9 14h6"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  rename: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  move: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M10 13h6M13 10l3 3-3 3"/>',
  zip: '<path d="M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M10 4h2M10 7h2M10 10h2M10 13h2v3h-2z"/>',
  unzip: '<path d="M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M12 11v7M9 15l3 3 3-3"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  props: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  preview: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  filter: '<path d="M3 5h18l-7 8v6l-4 2v-8z"/>',
  file: '<path d="M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M14 2v6h6"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>',
  video: '<rect x="2" y="5" width="15" height="14" rx="2"/><path d="M17 10l5-3v10l-5-3z"/>',
  audio: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  doc: '<path d="M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M8 13h8M8 17h6M8 9h3"/>',
  sheet: '<path d="M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M8 11h8v7H8zM12 11v7M8 14.5h8"/>',
  pdf: '<path d="M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M8 16c2-1 4-5 4-8 0 3 3 6 5 6-3 0-7 1-9 2z"/>',
  code: '<path d="M8 8l-4 4 4 4M16 8l4 4-4 4M14 5l-4 14"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
  merge: '<path d="M6 3v6a6 6 0 0 0 6 6h6M6 21V9"/><path d="M15 12l3 3-3 3"/>',
  dup: '<rect x="8" y="8" width="13" height="13" rx="2"/><rect x="3" y="3" width="13" height="13" rx="2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12l5 5L20 7"/>',
  open: '<path d="M14 3h7v7M21 3l-9 9"/><path d="M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/>',
  home: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  big: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  hdd: '<rect x="2" y="13" width="20" height="8" rx="2"/><path d="M5 13l2.5-8h9L19 13"/><circle cx="17" cy="17" r="1"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  logs: '<path d="M4 4h16v16H4z"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  power: '<path d="M12 3v9"/><path d="M6.3 6.3a8 8 0 1 0 11.4 0"/>',
  star: '<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>',
  play: '<path d="M7 4l13 8-13 8z"/>',
  chevDown: '<path d="M6 9l6 6 6-6"/>',
  chevRight: '<path d="M9 6l6 6-6 6"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3M14 9l2 2"/>',
  route: '<circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8 19h8a4 4 0 0 0 0-8H8a4 4 0 0 1 0-8h8"/>',
}

export function icon(name, cls = '') {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || P.file}</svg>`
}

// File type -> icon + colour
const TYPES = [
  { re: /^image\//, ext: /\.(png|jpe?g|gif|webp|bmp|svg|heic|tiff?|ico)$/i, icon: 'image', color: '#16a34a', label: 'Image' },
  { re: /^video\//, ext: /\.(mp4|m4v|webm|mov|mkv|avi|wmv)$/i, icon: 'video', color: '#dc2626', label: 'Video' },
  { re: /^audio\//, ext: /\.(mp3|wav|ogg|flac|m4a|aac|wma)$/i, icon: 'audio', color: '#db2777', label: 'Audio' },
  { re: /pdf/, ext: /\.pdf$/i, icon: 'pdf', color: '#e11d48', label: 'PDF document' },
  { re: /(zip|rar|7z|tar|gzip|x-xz|bzip)/, ext: /\.(zip|rar|7z|tar|gz|tgz|xz|bz2)$/i, icon: 'zip', color: '#a16207', label: 'Archive' },
  { re: /(sheet|excel|csv)/, ext: /\.(xlsx?|csv|ods)$/i, icon: 'sheet', color: '#15803d', label: 'Spreadsheet' },
  { re: /(word|document|rtf|opendocument\.text)/, ext: /\.(docx?|odt|rtf)$/i, icon: 'doc', color: '#2563eb', label: 'Document' },
  { re: /(presentation|powerpoint)/, ext: /\.(pptx?|odp)$/i, icon: 'doc', color: '#ea580c', label: 'Presentation' },
  { re: /(json|javascript|xml|html|css|x-sh|typescript)/, ext: /\.(js|ts|json|xml|html?|css|py|java|c|cpp|cs|go|rs|sh|ps1|bat|ini|ya?ml|toml)$/i, icon: 'code', color: '#7c3aed', label: 'Code / data' },
  { re: /^text\//, ext: /\.(txt|md|log)$/i, icon: 'doc', color: '#64748b', label: 'Text document' },
]

export function fileType(name = '', mime = '') {
  for (const t of TYPES) if (t.ext.test(name) || (mime && t.re.test(mime))) return t
  const ext = (name.match(/\.([^.]+)$/) || [])[1]
  return { icon: 'file', color: '#64748b', label: ext ? `${ext.toUpperCase()} file` : 'File' }
}

export function fileIcon(name, mime, cls = 'ficon') {
  const t = fileType(name, mime)
  return `<span style="color:${t.color};display:inline-flex">${icon(t.icon, cls)}</span>`
}

export function folderIcon(cls = 'ficon') {
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="#f5b93d" stroke="#d89a1c" stroke-width="1.2"/><path d="M3 9.5h18" stroke="#e0a52a" stroke-width="1.2"/></svg>`
}

export const PROVIDER_STYLE = {
  onedrive: { bg: '#0f6cbd', t: 'OD' }, drive: { bg: '#1a73e8', t: 'GD' }, google_drive: { bg: '#1a73e8', t: 'GD' }, dropbox: { bg: '#0061fe', t: 'DB' },
  box: { bg: '#0075c9', t: 'BX' }, pcloud: { bg: '#17bed0', t: 'pC' }, yandex: { bg: '#fc3f1d', t: 'YD' }, mega: { bg: '#d9272e', t: 'M' },
  webdav: { bg: '#0082c9', t: 'DAV' }, sftp: { bg: '#334155', t: 'SSH' }, smb: { bg: '#475569', t: 'SMB' }, ftp: { bg: '#64748b', t: 'FTP' },
  local: { bg: '#0d9488', t: 'PC' }, s3: { bg: '#ea580c', t: 'S3' },
}
export function providerLogo(type, cls = 'plogo', size = 0) {
  const s = PROVIDER_STYLE[type] || { bg: '#64748b', t: '?' }
  const dim = size ? `width:${size}px;height:${size}px;border-radius:${Math.round(size / 3.5)}px;font-size:${Math.round(size * 0.42)}px;display:inline-grid;place-items:center;color:#fff;font-weight:800;flex-shrink:0;` : ''
  return `<span class="${cls}" style="${dim}background:${s.bg}">${s.t}</span>`
}
