// Preload (CommonJS, sandboxed renderer): the only door between the page and the main process.
const { contextBridge, ipcRenderer, webUtils } = require('electron')

const watchers = new Set()
ipcRenderer.on('watch', (_, repo) => watchers.forEach(f => f(repo)))
const listen = (channel, cb) => { const f = (_, ...a) => cb(...a); ipcRenderer.on(channel, f); return () => ipcRenderer.removeListener(channel, f) }

contextBridge.exposeInMainWorld('arachnogit', {
  platform: process.platform,
  invoke: (method, path, params) => ipcRenderer.invoke('api', method, path, params),
  watch: (repo, cb) => { const f = r => r === repo && cb(); watchers.add(f); ipcRenderer.send('watch:start', repo); return () => { watchers.delete(f); ipcRenderer.send('watch:stop', repo) } },
  pickFolder: start => ipcRenderer.invoke('pick-folder', start),
  notify: (title, body, repo) => ipcRenderer.invoke('notify', title, body, repo),
  setBadge: n => ipcRenderer.send('badge', n),
  reveal: p => ipcRenderer.send('reveal', p),
  pathForFile: file => webUtils.getPathForFile(file),
  onMenu: cb => listen('menu', cb),
  onOpenPath: cb => listen('open-path', cb),
})
addEventListener('DOMContentLoaded', () => { document.documentElement.classList.add('electron'); if (process.platform === 'darwin') document.documentElement.classList.add('mac') })
