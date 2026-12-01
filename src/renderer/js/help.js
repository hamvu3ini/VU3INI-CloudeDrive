import { bridge, modal, esc, $, $$, formatDate } from './lib.js'

const K = (k) => `<span class="kbd">${k}</span>`

export const TOPICS = [
  { cat: 'Getting started', id: 'start', title: 'Welcome to VU3INI CloudeDrive', body: `
    <p>CloudeDrive joins many cloud storage accounts into <b>one drive</b>. Upload a file once; CloudeDrive stores it on whichever connected account has room, and every file appears in one library with folders, search, previews and sharing.</p>
    <ol><li>Open <b>Cloud accounts</b> and add your first storage (for example OneDrive, Google Drive (quick connect), Dropbox, or a folder on this PC).</li>
    <li>Open <b>Explorer</b> or <b>Dashboard</b> and upload files or drag them in from Windows.</li>
    <li>Add more accounts at any time; the combined free space grows with each one.</li></ol>
    <p>Everything runs on this PC: the 9drive engine, its MySQL-compatible database (MariaDB) and the rclone cloud connector start automatically and only listen on this computer.</p>` },
  { cat: 'Getting started', id: 'layout', title: 'Screen layout', body: `
    <ul><li><b>Top left</b> — VU3INI logo and application name.</li>
    <li><b>Tabs</b> — Dashboard, Explorer, Cloud accounts, Tools, Updates &amp; settings (${K('Ctrl')}+${K('1')}…${K('5')}).</li>
    <li><b>Top right</b> — theme switch, Help (${K('F1')}), About and the CloudeDrive badge.</li>
    <li><b>Bottom bar</b> — credits on the left; running tasks, free space and engine status on the right.</li>
    <li>Every control has an <b>(i)</b> icon or tooltip; hover over it or focus it with ${K('Tab')} to read what it does.</li></ul>` },
  { cat: 'Getting started', id: 'tray', title: 'System tray and closing the window', body: `
    <p>Closing the window <b>minimises CloudeDrive to the system tray</b> (near the clock), so uploads, quota updates and the engine keep running.</p>
    <ul><li>Click the tray icon to open the window again.</li>
    <li>Right-click the tray icon for shortcuts: Explorer, Cloud accounts, Tools, Check for updates, Open data folder.</li>
    <li>Choose <b>Quit</b> in the tray menu to stop CloudeDrive and its background services completely.</li></ul>` },
  { cat: 'Getting started', id: 'theme', title: 'Light and dark themes', body: `<p>Use the switch in the header to change between <b>Light</b> and <b>Dark</b>. The choice applies instantly to every screen, including the embedded dashboard, and is remembered next time.</p>` },

  { cat: 'Explorer', id: 'explorer', title: 'Explorer basics', body: `
    <p>Explorer works like Windows File Explorer, for your whole CloudeDrive library.</p>
    <ul><li><b>Navigation pane</b> (left): <i>CloudeDrive</i> folders, <i>Quick access</i> filters (Recent, Images, Videos, Documents, Archives, Large files) and <i>Clouds</i> to browse each connected account directly.</li>
    <li><b>Address bar</b>: click any part of the path to jump there. Back ${K('Alt')}+${K('←')}, Forward ${K('Alt')}+${K('→')}, Up ${K('Alt')}+${K('↑')}.</li>
    <li><b>Views</b>: Details (sortable columns) or Large icons (with photo thumbnails).</li>
    <li><b>Preview pane</b> (${K('Alt')}+${K('P')}): shows photos, plays videos and audio, displays PDFs and text files.</li></ul>` },
  { cat: 'Explorer', id: 'select', title: 'Selecting, opening and keyboard shortcuts', body: `
    <ul><li>Click to select, ${K('Ctrl')}+click to add, ${K('Shift')}+click for a range, ${K('Ctrl')}+${K('A')} for all.</li>
    <li>Double-click or ${K('Enter')} opens a folder or previews a file.</li>
    <li>${K('F2')} rename · ${K('Del')} move to Trash · ${K('F5')} refresh · ${K('Ctrl')}+${K('F')} search · ${K('Ctrl')}+${K('N')} new folder · ${K('Space')} preview.</li>
    <li>Right-click for the context menu (open, download, rename, move, add to archive, extract, share link, properties).</li></ul>` },
  { cat: 'Explorer', id: 'search', title: 'Search, filters and sorting', body: `
    <p>Type in the search box to filter. Choose <b>This folder</b> or <b>Everywhere</b>. Wildcards work: <code>*.pdf</code>, <code>IMG_20??*</code>.</p>
    <p>Click <b>Filters</b> for type, size range, date range and cloud account. Click any column header (Name, Date modified, Type, Size, Cloud, Location) to sort; click again to reverse.</p>` },
  { cat: 'Explorer', id: 'transfer', title: 'Upload, download, drag and drop', body: `
    <ul><li><b>Upload files / Upload folder</b>: choose items on this PC. Folders keep their structure.</li>
    <li>Drag files or folders from Windows into the file list to upload them into the current folder.</li>
    <li>Drag items onto a folder (in the list or the navigation pane) to move them.</li>
    <li><b>Download</b> saves the selected files and folders into a folder you choose, keeping the folder structure.</li>
    <li>Empty (0-byte) files cannot be stored by the engine and are reported as skipped.</li></ul>` },
  { cat: 'Explorer', id: 'rawclouds', title: 'Browsing a cloud directly', body: `
    <p>Under <b>Clouds</b> in the navigation pane you can browse the <i>entire</i> contents of each account connected through Cloud accounts (not only the CloudeDrive folder). You can download, upload, create folders, rename and delete there, and use <b>Copy to CloudeDrive</b> to bring an existing file into your unified library.</p>
    <p class="notice warn">Deleting while browsing a cloud directly deletes the file in that cloud immediately (it does not go to the CloudeDrive Trash).</p>` },
  { cat: 'Explorer', id: 'archives', title: 'Compressing and extracting (ZIP, 7z, TAR, RAR)', body: `
    <p>Select files or folders, then <b>Add to archive</b>. Options: format, compression level (0 = store, 9 = maximum), optional password (AES-256 for ZIP and 7z; 7z also hides file names), and where to put the result: back into CloudeDrive, on this PC, or both.</p>
    <ul><li>ZIP, 7z, TAR and TAR.GZ are built in (7-Zip engine).</li>
    <li><b>RAR</b> is a proprietary format: creating RAR archives is offered when WinRAR is installed on this PC. Extracting RAR archives is always available.</li>
    <li><b>Extract</b> on an archive unpacks it into a new folder in CloudeDrive or on this PC. Archives on this PC can be extracted from Tools → Archives.</li></ul>` },
  { cat: 'Explorer', id: 'share', title: 'Share links and previews', body: `<p>Share links are created by the engine on this PC. They use <code>http://localhost</code>, so they open only on this computer, which keeps your files private. To share with others, use the sharing feature of the cloud itself.</p>` },

  { cat: 'Cloud accounts', id: 'addcloud', title: 'Adding OneDrive, Google Drive, Dropbox and others', body: `
    <ol><li>Open <b>Cloud accounts</b> → <b>Add storage</b> and pick a provider.</li>
    <li>For OneDrive, Google Drive (quick connect), Dropbox, Box, pCloud and Yandex your web browser opens; sign in and allow access, then return to CloudeDrive.</li>
    <li>CloudeDrive creates a <b>CloudeDrive</b> folder in that cloud and adds its free space to your total.</li></ol>
    <p>MEGA, WebDAV/Nextcloud, SFTP, FTP and Windows shares (SMB/NAS) ask for a server address and sign-in details instead. A <b>folder on this PC</b> (for example an external disk) can be added too.</p>
    <p>Sign-in tokens and passwords are kept only in your Windows profile on this PC.</p>` },
  { cat: 'Cloud accounts', id: 'gnative', title: 'Google Drive (native, with your own Google Cloud app)', body: `
    <p>The 9drive engine has its own Google Drive integration, which needs a Google Cloud OAuth client:</p>
    <ol><li>At <b>console.cloud.google.com</b> create a project and enable the <b>Google Drive API</b>.</li>
    <li>Configure the OAuth consent screen (External) and add yourself as a test user.</li>
    <li>Create an OAuth client of type <b>Web application</b> with authorised JavaScript origin <code>http://localhost:47800</code> and redirect URI <code>http://localhost:47800/api/connected-accounts/google/callback</code>.</li>
    <li>Paste the Client ID and secret in Cloud accounts → Google Drive (native) → Save, then Connect.</li></ol>
    <p>Most people can use <b>Google Drive (quick connect)</b> instead, which needs no Google Cloud setup.</p>` },
  { cat: 'Cloud accounts', id: 's3', title: 'S3-compatible storage (AWS, R2, B2, Wasabi, MinIO)', body: `<p>Choose <b>S3-compatible bucket</b>, then enter the bucket, region, endpoint (leave empty for AWS) and access keys. Optionally set a capacity limit so uploads are spread correctly.</p>` },
  { cat: 'Cloud accounts', id: 'routing', title: 'Upload routing (which cloud receives a file)', body: `
    <ul><li><b>Most free space</b> (default) — each upload goes to the account with the most room.</li>
    <li><b>Round robin</b> — accounts take turns.</li>
    <li><b>Priority order</b> — fill accounts in the order you choose.</li></ul>
    <p>A file uploaded into a folder created while a native Google account was connected goes to that account.</p>` },
  { cat: 'Cloud accounts', id: 'quota', title: 'Free space and quotas', body: `<p>Free space is read from each provider when CloudeDrive starts and every 30 minutes. Click <b>Refresh</b> on Cloud accounts to update it now. Some providers (for example SFTP and some WebDAV servers) do not report capacity; they are treated as unlimited.</p>` },
  { cat: 'Cloud accounts', id: 'remove', title: 'Removing an account', body: `<p><b>Remove</b> disconnects the account from CloudeDrive. Files already stored in it stay in that cloud (inside its CloudeDrive folder) and are no longer shown in the library.</p>` },

  { cat: 'Tools', id: 'dupes', title: 'Finding duplicate files', body: `
    <p>Tools → <b>Duplicates</b> scans the whole library.</p>
    <ul><li><b>Quick</b> compares name and size (instant).</li>
    <li><b>Exact</b> compares the actual contents (SHA-256). Files with the same size are downloaded and fingerprinted; results are cached so later scans are fast.</li></ul>
    <p>Pick which copy to keep (newest, oldest, or in a preferred cloud), then <b>Move extra copies to Trash</b>. Nothing is permanently deleted; you can restore from Trash in the dashboard.</p>` },
  { cat: 'Tools', id: 'similar', title: 'Similar files and merging versions', body: `<p>Tools → <b>Similar files</b> groups names that differ only by copy markers such as “(1)”, “ - Copy”, “Copy of”, “_v2” or “_final”. Keep the best version (newest or largest) and move the others to Trash, or gather each group into one folder.</p>` },
  { cat: 'Tools', id: 'mergefolders', title: 'Merging folders', body: `<p>Tools → <b>Merge folders</b> finds folders with the same name in the same place (often created by repeated uploads). <b>Merge</b> moves everything into one folder and removes the empty duplicates.</p>` },
  { cat: 'Tools', id: 'combine', title: 'Combining files (PDF, images, text, CSV)', body: `
    <ul><li><b>PDF</b>: merge PDFs and photos (JPG, PNG, BMP, GIF) into one PDF, in the order you choose. Photos are fitted on A4 pages.</li>
    <li><b>Text</b>: join text files with a heading for each.</li>
    <li><b>CSV</b>: join spreadsheets exported as CSV, keeping the header row once.</li></ul>` },

  { cat: 'Updates & data', id: 'updates', title: 'Updating CloudeDrive', body: `
    <ul><li><b>Engine (9drive)</b>: checks the upstream repository github.com/zenhosta/9drive for new commits. <b>Update engine</b> downloads the new version, builds it on this PC with the bundled Node.js, backs up your database, applies database changes and switches over. If anything fails, the previous version and database are restored automatically.</li>
    <li><b>Cloud connector (rclone)</b>: downloads the latest rclone and verifies its SHA-256 checksum before using it.</li>
    <li><b>The application itself</b>: install a newer <i>VU3INI-CloudeDrive-Setup-vX.Y.Z.exe</i> over the existing installation; your data and settings are kept.</li></ul>
    <p>Updates need an internet connection. CloudeDrive checks automatically once a day and shows a notice when something new is available.</p>` },
  { cat: 'Updates & data', id: 'backup', title: 'Backups and where data is stored', body: `
    <p>Your library database, settings, cloud sign-ins and logs are in <code>%APPDATA%\\VU3INI CloudeDrive</code>. Files themselves live in your clouds.</p>
    <p>Updates &amp; settings → <b>Back up database</b> saves a .sql file. Automatic backups are made before every engine update (in the <i>backups</i> folder).</p>
    <p>Uninstalling keeps this folder, so reinstalling restores everything. Delete it manually for a completely fresh start.</p>` },
  { cat: 'Updates & data', id: 'privacy', title: 'Privacy and security', body: `
    <ul><li>All services listen only on this computer (127.0.0.1); nothing is exposed to your network.</li>
    <li>Cloud tokens are encrypted by the engine or stored in your Windows profile; app secrets are protected with Windows DPAPI.</li>
    <li>The engine and connector only talk to the cloud providers you connect, and to GitHub / rclone.org / npm when you update.</li></ul>` },
  { cat: 'Updates & data', id: 'trouble', title: 'Troubleshooting', body: `
    <ul><li><b>“Port is used by another program”</b>: CloudeDrive uses ports 47800–47803 on this PC. Close the other program or restart Windows.</li>
    <li><b>A cloud shows an error</b>: open Cloud accounts and click Refresh; if sign-in expired, remove and add the account again.</li>
    <li><b>Uploads fail with “No connected storage account has enough space”</b>: add storage or free some space.</li>
    <li><b>Logs</b>: Updates &amp; settings → Open logs folder (app.log, backend.log, mariadb.log, rclone-s3.log).</li>
    <li><b>Restart engine</b>: Updates &amp; settings → Restart engine.</li></ul>` },
]

function highlight(html, q) {
  if (!q) return html
  const re = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi')
  return html.replace(/>([^<]+)</g, (m, text) => `>${text.replace(re, '<mark>$1</mark>')}<`)
}

export function openHelp(topicId) {
  const body = document.createElement('div')
  body.innerHTML = `
    <div class="row" style="margin-bottom:12px"><input class="input grow" id="helpSearch" placeholder="Search help (e.g. OneDrive, duplicates, zip, tray)…" aria-label="Search help"></div>
    <div class="help-layout"><div class="help-topics" id="helpTopics"></div><div class="help-content" id="helpContent"></div></div>`
  let active = topicId || 'start'
  const render = () => {
    const q = $('#helpSearch', body).value.trim().toLowerCase()
    const list = TOPICS.filter((t) => !q || (t.title + ' ' + t.body.replace(/<[^>]+>/g, ' ')).toLowerCase().includes(q))
    if (!list.find((t) => t.id === active) && list.length) active = list[0].id
    let html = ''
    let cat = ''
    for (const t of list) {
      if (t.cat !== cat) { cat = t.cat; html += `<div class="cat">${esc(cat)}</div>` }
      html += `<button data-id="${t.id}" class="${t.id === active ? 'active' : ''}">${esc(t.title)}</button>`
    }
    $('#helpTopics', body).innerHTML = html || '<p class="muted small">No topics match.</p>'
    const t = TOPICS.find((x) => x.id === active)
    $('#helpContent', body).innerHTML = t && list.includes(t) ? `<h4>${esc(t.title)}</h4>${highlight(t.body, q)}` : ''
    $$('#helpTopics button', body).forEach((b) => b.addEventListener('click', () => { active = b.dataset.id; render() }))
  }
  body.addEventListener('input', render)
  render()
  return modal({ title: 'Help', body, wide: true, buttons: [{ label: 'Close', value: null }], info: 'Type to search all help topics. Topics are grouped by area; matches are highlighted.' })
}

export async function openAbout() {
  const info = await bridge.invoke('app:info').catch(() => ({}))
  const core = info.core || {}
  const body = `
    <div class="about-hero"><img src="img/logo.png" alt="">
      <div><h2 style="margin:0">VU3INI CloudeDrive</h2>
      <div class="muted">Version ${esc(info.version || '?')}</div>
      <div style="margin-top:6px">Combine Google Drive, OneDrive, Dropbox, Box, pCloud, MEGA, NAS and S3 storage into one drive, managed from a Windows-style explorer.</div></div></div>
    <hr style="border:0;border-top:1px solid var(--border);margin:14px 0">
    <dl class="kv">
      <dt>Developer</dt><dd>Sasanka Boruah — VU3INI</dd>
      <dt>Contact</dt><dd>Email: <a href="#" id="mailLink">hamvu3ini@gmail.com</a></dd>
      <dt>Engine</dt><dd>9drive by Zenhosta (github.com/zenhosta/9drive), commit <span class="mono">${esc((core.commit || 'unknown').slice(0, 7))}</span>${core.commitDate ? ` · ${esc(formatDate(core.commitDate))}` : ''}</dd>
      <dt>Cloud connector</dt><dd>rclone (rclone.org)</dd>
      <dt>Runtime</dt><dd>Electron ${esc(info.electron || '')}, Node.js, MariaDB</dd>
      <dt>Data folder</dt><dd class="mono">${esc(info.dataDir || '')}</dd>
    </dl>
    <h2 style="margin-top:16px">Project overview</h2>
    <p class="muted">CloudeDrive packages the open-source 9drive storage gateway as a Windows desktop application. It runs the 9drive engine, a private database and the rclone connector locally, adds a Windows-style explorer, duplicate and merge tools, archive support, themes and automatic updates.</p>
    <h2>Licensing notes</h2>
    <ul class="small muted">
      <li>VU3INI CloudeDrive application shell © 2026 Sasanka Boruah — VU3INI, Apache License 2.0.</li>
      <li>9drive © 2026 Zenhosta — Apache License 2.0 (unmodified; built from source).</li>
      <li>rclone — MIT License. Node.js — MIT License. Electron/Chromium — MIT and BSD-style licences.</li>
      <li>MariaDB Server — GNU GPL v2 (bundled unmodified as a separate program).</li>
      <li>7-Zip (7za) — GNU LGPL. node-unrar-js — MIT (RAR extraction; unRAR licence restrictions apply). pdf-lib — MIT.</li>
      <li>Full licence texts are in the <i>licenses</i> folder of the installation directory.</li>
    </ul>`
  return modal({
    title: 'About VU3INI CloudeDrive', body, buttons: [{ label: 'Close', value: null, kind: 'primary' }],
    onMount: (bd) => $('#mailLink', bd).addEventListener('click', (e) => { e.preventDefault(); bridge.invoke('app:openExternal', 'mailto:hamvu3ini@gmail.com') }),
  })
}
