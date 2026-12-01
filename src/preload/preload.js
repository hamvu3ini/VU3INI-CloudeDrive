'use strict'
const { contextBridge, ipcRenderer, webUtils } = require('electron')

const INVOKE = new Set([
  'app:info', 'app:session', 'app:setTheme', 'app:getSetting', 'app:setSetting', 'app:openExternal', 'app:openPath', 'app:showItem', 'app:logTail', 'app:quit',
  'dialog:open', 'dialog:save',
  'clouds:providers', 'clouds:list', 'clouds:add', 'clouds:cancelAuth', 'clouds:remove', 'clouds:sync', 'clouds:about', 'clouds:browse',
  'clouds:rawDownload', 'clouds:rawUpload', 'clouds:rawDelete', 'clouds:rawMkdir', 'clouds:rawRename', 'clouds:import',
  'clouds:rawUploadJob', 'clouds:rawDownloadJob', 'clouds:importJob', 'lib:openTemp', 'lib:openCloudTemp',
  'google:status', 'google:save', 'google:connect', 'app:setLoginItem', 'app:getLoginItem',
  'lib:upload', 'lib:download', 'tools:caps', 'tools:archive', 'tools:extract', 'tools:hash', 'tools:combine',
  'updates:check', 'updates:applyCore', 'updates:resetCore', 'updates:applyRclone', 'db:backup', 'svc:restartEngine',
])
const EVENTS = new Set(['progress', 'navigate', 'clouds-changed', 'google-connected', 'oauth-external', 'service-crashed', 'service-restored', 'core-updated', 'selftest'])

contextBridge.exposeInMainWorld('cloudedrive', {
  async invoke(channel, ...args) {
    if (!INVOKE.has(channel)) throw new Error(`Blocked channel ${channel}`)
    const res = await ipcRenderer.invoke(channel, ...args)
    if (!res.ok) { const e = new Error(res.error); e.code = res.code; throw e }
    return res.data
  },
  on(event, cb) {
    if (!EVENTS.has(event)) throw new Error(`Blocked event ${event}`)
    const fn = (_e, payload) => cb(payload)
    ipcRenderer.on(event, fn)
    return () => ipcRenderer.removeListener(event, fn)
  },
  pathForFile: (file) => webUtils.getPathForFile(file),
})
