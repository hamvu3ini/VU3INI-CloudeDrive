import { icon } from './icons.js'
import { bridge, $, $$, esc, tip, toast, confirmDialog, formatDate, runJob, cleanError } from './lib.js'

let root = null
let lastCheck = null

async function render() {
  const info = await bridge.invoke('app:info')
  const core = info.core || {}
  const bundled = info.bundledCore !== false
  const loginItem = await bridge.invoke('app:getLoginItem').catch(() => false)
  const autoCheck = (await bridge.invoke('app:getSetting', 'autoCheck')) !== false
  const theme = document.documentElement.dataset.theme
  const c = lastCheck
  root.innerHTML = `<div class="view-inner">
    <h1>Updates &amp; settings</h1><p class="lead">Keep the engine and cloud connector current, and manage how CloudeDrive runs.</p>

    <div class="card stack" style="margin-bottom:16px">
      <div class="row"><h2 style="margin:0">Components ${tip('CloudeDrive is built from open-source parts. The engine follows the 9drive repository on GitHub; the connector is rclone.')}</h2><span class="right"></span>
        <button class="btn primary" id="uCheck">${icon('refresh')}Check for updates</button></div>
      <table class="grid comp" style="table-layout:auto">
        <thead><tr><th style="padding:7px 10px">Component</th><th style="padding:7px 10px">Installed</th><th style="padding:7px 10px">Latest</th><th style="padding:7px 10px"></th></tr></thead>
        <tbody>
          <tr><td><b>9drive engine</b><div class="small muted">github.com/zenhosta/9drive · ${bundled ? 'version shipped with installer' : 'updated on this PC'}</div></td>
            <td><span class="mono">${esc((core.commit || '?').slice(0, 7))}</span><div class="small muted">${esc(core.commitMessage || '')}${core.commitDate ? ` · ${formatDate(core.commitDate)}` : ''}</div></td>
            <td>${c?.core?.latest ? `<span class="mono">${esc(c.core.latest.commit.slice(0, 7))}</span><div class="small muted">${esc(c.core.latest.message || '')}</div>` : c?.core?.error ? `<span class="pill bad">${esc(c.core.error)}</span>` : '<span class="muted">—</span>'}</td>
            <td class="nowrap">${c?.core?.updateAvailable ? `<button class="btn primary sm" id="uCore">${icon('download')}Update engine</button>` : c?.core?.latest ? '<span class="pill ok">Up to date</span>' : ''}
              ${!bundled ? `<button class="btn sm" id="uReset" data-tip="Switch back to the engine version that came with the installer (your data is kept; a database backup is made first).">Use bundled</button>` : ''}</td></tr>
          <tr><td><b>Cloud connector (rclone)</b><div class="small muted">rclone.org · links OneDrive, Dropbox, Box, pCloud, MEGA, NAS…</div></td>
            <td><span class="mono">${esc(c?.rclone?.current || info.rcloneVersion || '—')}</span></td>
            <td>${c?.rclone?.latest ? `<span class="mono">${esc(c.rclone.latest)}</span>` : c?.rclone?.error ? `<span class="pill bad">${esc(c.rclone.error)}</span>` : '<span class="muted">—</span>'}</td>
            <td>${c?.rclone?.updateAvailable ? `<button class="btn primary sm" id="uRclone">${icon('download')}Update connector</button>` : c?.rclone?.latest ? '<span class="pill ok">Up to date</span>' : ''}</td></tr>
          <tr><td><b>VU3INI CloudeDrive app</b><div class="small muted">Electron ${esc(info.electron)}</div></td><td><span class="mono">${esc(info.version)}</span></td><td colspan="2" class="small muted">Install a newer VU3INI-CloudeDrive-Setup-v….exe over this one to upgrade; data is kept. ${tip('Run the newer installer while CloudeDrive is closed (Quit from the tray first).')}</td></tr>
        </tbody></table>
      ${c?.core?.changes?.length ? `<div><b>What's new in the engine (${c.core.behindBy ?? c.core.changes.length} change${(c.core.behindBy ?? c.core.changes.length) === 1 ? '' : 's'})</b><ul class="small" style="margin:6px 0 0;padding-left:18px">${c.core.changes.map((x) => `<li><span class="mono">${esc(x.sha)}</span> ${esc(x.message)} <span class="muted">${formatDate(x.date)}</span></li>`).join('')}</ul></div>` : ''}
      <div class="log hidden" id="uLog"></div>
      <label class="check"><input type="checkbox" id="uAuto" ${autoCheck ? 'checked' : ''}> Check for updates automatically once a day ${tip('When something new is available, a notice appears. Nothing is installed without your click.')}</label>
    </div>

    <div class="card stack" style="margin-bottom:16px">
      <h2>Settings ${tip('Preferences for this PC.')}</h2>
      <div class="row wrap" style="gap:18px">
        <span>Theme ${tip('Light or Dark. Same as the switch in the header.')}</span>
        <label class="check"><input type="radio" name="th" value="light" ${theme !== 'dark' ? 'checked' : ''}> Light</label>
        <label class="check"><input type="radio" name="th" value="dark" ${theme === 'dark' ? 'checked' : ''}> Dark</label>
      </div>
      <label class="check"><input type="checkbox" id="uLogin" ${loginItem ? 'checked' : ''}> Start CloudeDrive when I sign in to Windows (in the system tray) ${tip('Starts quietly in the tray so your clouds are ready when you need them.')}</label>
      <div class="small muted">Closing the window keeps CloudeDrive running in the system tray. Use the tray icon → Quit to exit completely.</div>
    </div>

    <div class="card stack">
      <h2>Maintenance ${tip('Backups, logs and service control.')}</h2>
      <div class="row wrap">
        <button class="btn" id="mBackup" data-tip="Save a complete copy of the CloudeDrive database (folders, file records, settings) as a .sql file.">${icon('shield')}Back up database…</button>
        <button class="btn" id="mData" data-tip="Open the folder holding the database, settings, cloud sign-ins and logs.">${icon('folder')}Open data folder</button>
        <button class="btn" id="mBackups" data-tip="Automatic backups made before each engine update.">${icon('folder')}Open backups</button>
        <button class="btn" id="mLogs" data-tip="Open the logs folder (app, engine, database, connector).">${icon('logs')}Open logs folder</button>
        <button class="btn" id="mRestart" data-tip="Restart the 9drive engine (use if something seems stuck).">${icon('refresh')}Restart engine</button>
        <button class="btn danger" id="mQuit" data-tip="Stop CloudeDrive and all background services.">${icon('power')}Quit CloudeDrive</button>
      </div>
      <div class="row"><b>Recent log</b>${tip('The last lines of the application log, for troubleshooting.')}<select class="input" id="mLogSel" style="width:160px"><option value="app">Application</option><option value="backend">Engine</option><option value="mariadb">Database</option><option value="rclone-s3">Connector</option></select><button class="btn sm" id="mLogShow">Show</button></div>
      <div class="log hidden" id="mLog"></div>
      <div class="small muted">Data folder: <span class="mono">${esc(info.dataDir)}</span></div>
    </div></div>`

  const logBox = $('#uLog', root)
  const appendLog = (p) => { logBox.classList.remove('hidden'); logBox.textContent += `${p.message}\n`; logBox.scrollTop = logBox.scrollHeight }
  $('#uCheck', root).addEventListener('click', async (e) => {
    e.target.disabled = true
    try { lastCheck = await bridge.invoke('updates:check'); if (!lastCheck.core.updateAvailable && !lastCheck.rclone.updateAvailable) toast('Everything is up to date', '', 'ok') } catch (err) { toast('Update check failed', cleanError(err), 'bad') }
    render()
  })
  $('#uCore', root)?.addEventListener('click', async () => {
    if (!await confirmDialog('Update the engine?', 'CloudeDrive will download the latest 9drive source, build it on this PC (a few minutes, needs internet), back up your database and switch over. Your files and settings are kept; if anything fails the current version is restored.', { ok: 'Update now' })) return
    logBox.textContent = ''
    try { await runJob('Updating engine', 'updates:applyCore', [], { onProgress: appendLog }); lastCheck = null } catch { /* toast shown */ }
    render()
  })
  $('#uReset', root)?.addEventListener('click', async () => {
    if (!await confirmDialog('Use the bundled engine?', 'Switch back to the engine version that came with the installer? A database backup is made first.', { ok: 'Switch' })) return
    try { await runJob('Switching engine', 'updates:resetCore', [], { onProgress: appendLog }) } catch { /* toast shown */ }
    render()
  })
  $('#uRclone', root)?.addEventListener('click', async () => {
    try { await runJob('Updating cloud connector', 'updates:applyRclone', [], { onProgress: appendLog }); lastCheck = await bridge.invoke('updates:check') } catch { /* toast shown */ }
    render()
  })
  $('#uAuto', root).addEventListener('change', (e) => bridge.invoke('app:setSetting', 'autoCheck', e.target.checked))
  $$('input[name=th]', root).forEach((r) => r.addEventListener('change', () => window.__cloudedrive.setTheme(r.value)))
  $('#uLogin', root).addEventListener('change', (e) => bridge.invoke('app:setLoginItem', e.target.checked).then((v) => toast(v ? 'CloudeDrive will start with Windows' : 'CloudeDrive will not start with Windows', '', 'ok')))
  $('#mBackup', root).addEventListener('click', async () => {
    const file = await bridge.invoke('dialog:save', { title: 'Save database backup', defaultPath: `CloudeDrive-backup-${new Date().toISOString().slice(0, 10)}.sql`, filters: [{ name: 'SQL backup', extensions: ['sql'] }] })
    if (!file) return
    try { await bridge.invoke('db:backup', file); toast('Database backed up', file, 'ok'); bridge.invoke('app:showItem', file) } catch (err) { toast('Backup failed', cleanError(err), 'bad') }
  })
  $('#mData', root).addEventListener('click', () => bridge.invoke('app:openPath', 'data'))
  $('#mBackups', root).addEventListener('click', () => bridge.invoke('app:openPath', 'backups'))
  $('#mLogs', root).addEventListener('click', () => bridge.invoke('app:openPath', 'logs'))
  $('#mRestart', root).addEventListener('click', async () => {
    const t = toast('Restarting engine…', '', 'info', 0)
    try { await bridge.invoke('svc:restartEngine'); toast('Engine restarted', '', 'ok') } catch (err) { toast('Restart failed', cleanError(err), 'bad') }
    t.remove()
  })
  $('#mQuit', root).addEventListener('click', async () => { if (await confirmDialog('Quit CloudeDrive?', 'Stop CloudeDrive and all background services?', { ok: 'Quit', danger: true })) bridge.invoke('app:quit') })
  $('#mLogShow', root).addEventListener('click', async () => {
    const box = $('#mLog', root)
    box.classList.remove('hidden')
    box.textContent = (await bridge.invoke('app:logTail', $('#mLogSel', root).value)) || '(empty)'
    box.scrollTop = box.scrollHeight
  })
}

export async function mount(el) { root = el; await render() }
export function activate() { render() }

/** Daily background check (called from the shell at startup). */
export async function autoCheck() {
  if ((await bridge.invoke('app:getSetting', 'autoCheck')) === false) return
  const info = await bridge.invoke('app:info')
  const last = info.lastUpdateCheck?.at ? new Date(info.lastUpdateCheck.at).getTime() : 0
  if (Date.now() - last < 24 * 3600 * 1000) return
  try {
    lastCheck = await bridge.invoke('updates:check')
    if (lastCheck.core.updateAvailable || lastCheck.rclone.updateAvailable) {
      const el = toast('Updates available', [lastCheck.core.updateAvailable && 'new 9drive engine', lastCheck.rclone.updateAvailable && `rclone ${lastCheck.rclone.latest}`].filter(Boolean).join(' and '), 'info', 15000)
      el.style.cursor = 'pointer'
      el.addEventListener('click', () => window.dispatchEvent(new CustomEvent('cloudedrive:navigate', { detail: 'updates' })))
    }
  } catch { /* offline — try again next start */ }
}
