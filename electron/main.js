// Desktop shell. The window talks to the git engine (server/router.js) over IPC: no HTTP server, no port, no token.
// The UI is served from the app:// scheme (web/dist) with a strict CSP; every IPC handler checks who is asking.
import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell, Notification, Tray, Menu, nativeImage } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { handle, watchRepo } from '../server/router.js'
import { resolveShellEnv } from '../server/envfix.js'
import { dataDir, readSettings } from '../server/settings.js'
import { buildMenu } from './menu.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'web', 'dist')
const DEV_URL = process.env.ARACHNOGIT_DEV_URL || null // `npm run dev`: Vite serves the UI
const ORIGIN = 'app://arachnogit/'
// scripts only from the app itself; avatars from Gravatar/GitHub (can be switched off in Preferencias)
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: https://www.gravatar.com https://github.com https://avatars.githubusercontent.com; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"

app.setName('Arachnogit')
if (!app.isPackaged) app.setPath('userData', join(app.getPath('appData'), 'Arachnogit-dev')) // `npm run dev` must not fight the installed app over its single-instance lock
app.setAboutPanelOptions({ applicationName: 'Arachnogit', applicationVersion: app.getVersion(), copyright: 'Cliente git local' })
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

// e2e (Playwright launches the app with ARACHNOGIT_E2E=1): the native dialog, notifications and call log are replaced by hooks the test sets on globalThis
const E2E = process.env.ARACHNOGIT_E2E === '1'
const lock = app.requestSingleInstanceLock()
if (!lock) app.quit()

let win = null, tray = null, quitting = false
const pending = [] // folders to open once the window is ready (dock drop, command line, second instance)

const trusted = e => { const u = String(e.senderFrame?.url || ''); return u.startsWith(ORIGIN) || (!!DEV_URL && u.startsWith(DEV_URL)) }
const toUi = (channel, ...a) => { if (win && !win.isDestroyed()) win.webContents.send(channel, ...a) }
const fwd = p => p.replaceAll('\\', '/')
const show = () => { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus() }
const openPath = p => { if (win && !win.webContents.isLoading()) { toUi('open-path', fwd(p)); show() } else pending.push(p) }

// ---- window geometry, remembered between runs
const stateFile = () => join(dataDir(), 'window.json')
const loadBounds = () => { try { const b = JSON.parse(readFileSync(stateFile(), 'utf8')); return Number.isInteger(b.width) && Number.isInteger(b.height) ? b : null } catch { return null } }
const saveBounds = () => {
  if (!win || win.isDestroyed()) return
  try { writeFileSync(stateFile(), JSON.stringify({ ...win.getNormalBounds(), max: win.isMaximized() })) } catch { /* read-only profile: nothing to remember */ }
}

// ---- preferences that live in the OS: tray icon and launch at login (settings.ui.tray / ui.login)
function applyOsPrefs() {
  const ui = readSettings().ui || {}
  if (app.getLoginItemSettings().openAtLogin !== (ui.login === true)) { // an unsigned build may be refused: not worth an error at every start
    try { app.setLoginItemSettings({ openAtLogin: ui.login === true }) } catch { /* ignore */ }
  }
  if (ui.tray === true && !tray) {
    const img = nativeImage.createFromPath(join(root, 'build', 'tray.png')).resize({ width: 18, height: 18 })
    tray = new Tray(img); tray.setToolTip('Arachnogit')
    tray.on('click', show)
    tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Mostrar Arachnogit', click: show }, { type: 'separator' }, { label: 'Salir', click: () => app.quit() }]))
  } else if (ui.tray !== true && tray) { tray.destroy(); tray = null }
}
const refreshNative = () => { Menu.setApplicationMenu(buildMenu({ send: toUi, openPath, dev: !app.isPackaged })); app.dock?.setMenu(Menu.buildFromTemplate(recentItems())); applyOsPrefs() }
const recentItems = () => (readSettings().recent || []).slice(0, 8).map(p => ({ label: p.split('/').pop() || p, click: () => openPath(p) }))

// ---- IPC: the whole API goes through one channel
ipcMain.handle('api', async (e, method, path, params) => {
  if (!trusted(e)) return { error: 'forbidden' }
  if (E2E) (globalThis.__calls ||= []).push({ method, path, params: Object.fromEntries(Object.entries(params || {}).map(([k, v]) => [k, String(v)])) })
  try {
    const data = await handle(String(method), String(path), params)
    if (method === 'PUT' && path === 'settings') refreshNative() // menu hints (shortcuts), recent list, tray, login item
    return { data }
  } catch (err) { return { error: String(err.stderr || err.message).trim() } }
})
const watchers = new Map() // repo -> stop
ipcMain.on('watch:start', (e, repo) => {
  if (!trusted(e) || typeof repo !== 'string') return
  watchers.get(repo)?.(); watchers.set(repo, watchRepo(repo, () => toUi('watch', repo)))
})
ipcMain.on('watch:stop', (e, repo) => { if (trusted(e)) { watchers.get(repo)?.(); watchers.delete(repo) } })
ipcMain.handle('pick-folder', async (e, start) => {
  if (!trusted(e)) return null
  if (E2E) return globalThis.__pick ?? null
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { properties: ['openDirectory', 'createDirectory'], defaultPath: typeof start === 'string' ? start : undefined })
  return r.canceled ? null : fwd(r.filePaths[0])
})
ipcMain.handle('notify', (e, title, body, repo) => { // only while in the background: in front, the in-app toasts already say it
  if (E2E) { if (!trusted(e) || globalThis.__focus) return false; (globalThis.__notes ||= []).push(`${title} | ${body}`); return true }
  if (!trusted(e) || !Notification.isSupported() || (win && win.isFocused())) return false
  const n = new Notification({ title: String(title), body: String(body) })
  n.on('click', () => { show(); if (typeof repo === 'string') toUi('open-path', repo) })
  n.show(); return true
})
ipcMain.on('badge', (e, n) => { if (trusted(e) && Number.isInteger(n)) app.setBadgeCount(Math.max(0, n)) })
ipcMain.on('reveal', (e, p) => { if (trusted(e) && typeof p === 'string') shell.showItemInFolder(p) })

// ---- UI files: app://arachnogit/<path> -> web/dist, with the CSP and no cache on the html shell
async function serve(req) {
  const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '') || 'index.html'
  let file = resolve(dist, rel)
  if (file !== dist && !file.startsWith(dist + sep)) return new Response('forbidden', { status: 403 })
  if (!existsSync(file)) file = join(dist, 'index.html')
  const r = await net.fetch(pathToFileURL(file).href)
  const headers = new Headers(r.headers)
  headers.set('Content-Security-Policy', CSP); headers.set('X-Content-Type-Options', 'nosniff')
  if (file.endsWith('.html')) headers.set('Cache-Control', 'no-cache')
  return new Response(r.body, { status: r.status, headers })
}

app.on('second-instance', (_, argv) => { show(); for (const a of argv.slice(1)) if (a && !a.startsWith('-') && existsSync(a)) openPath(a) })
app.on('open-file', (e, p) => { e.preventDefault(); openPath(p) }) // a folder dropped on the Dock icon (macOS)
app.on('before-quit', () => { quitting = true; saveBounds() })
app.on('window-all-closed', () => app.quit())

if (lock) app.whenReady().then(async () => {
  if (!app.isPackaged) app.dock?.setIcon(join(root, 'build', 'icon.png')) // the .app already carries icon.icns
  if (!E2E) await resolveShellEnv() // a .app opened from Finder has no shell PATH / SSH_AUTH_SOCK
  protocol.handle('app', serve)

  const b = loadBounds()
  const hidden = app.getLoginItemSettings().wasOpenedAtLogin && readSettings().ui?.tray === true
  win = new BrowserWindow({
    width: b?.width ?? 1440, height: b?.height ?? 900, ...(b && Number.isInteger(b.x) && { x: b.x, y: b.y }), minWidth: 900, minHeight: 560, show: !hidden,
    ...(process.platform === 'darwin' && { titleBarStyle: 'hiddenInset' }), autoHideMenuBar: true, title: 'Arachnogit',
    webPreferences: { preload: join(root, 'electron', 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  })
  if (b?.max) win.maximize()
  for (const ev of ['resize', 'move']) win.on(ev, () => { clearTimeout(win.saveT); win.saveT = setTimeout(saveBounds, 500) })
  // with a tray icon, closing the window keeps the app running there
  win.on('close', e => { if (tray && !quitting) { e.preventDefault(); win.hide() } })
  win.on('closed', () => { win = null; for (const stop of watchers.values()) stop(); watchers.clear() })

  // anything outside the app opens in the real browser
  const external = u => { if (/^https:\/\//.test(u)) shell.openExternal(u) } // never hand file:/ or custom schemes to the OS
  win.webContents.setWindowOpenHandler(({ url }) => { external(url); return { action: 'deny' } })
  win.webContents.on('will-navigate', (e, u) => { if (!(u.startsWith(ORIGIN) || (DEV_URL && u.startsWith(DEV_URL)))) { e.preventDefault(); external(u) } })
  win.webContents.on('did-finish-load', () => { for (const p of pending.splice(0)) toUi('open-path', fwd(p)) })
  refreshNative()
  win.loadURL(DEV_URL || ORIGIN)
  for (const a of process.argv.slice(app.isPackaged ? 1 : 2)) if (a && !a.startsWith('-') && existsSync(a)) pending.push(a)
})
