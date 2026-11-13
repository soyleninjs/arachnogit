// Application menu. Editable shortcuts (Preferencias) are handled by the page itself, so the items only *show* the user's keys
// (registerAccelerator: false); the click is sent to the page as the same action id the shortcut would run.
import { Menu, app } from 'electron'
import { readSettings } from '../server/settings.js'
import { ACTIONS, resolve } from '../web/src/shortcuts.js'

const accel = combo => (combo ? combo.replace('mod', 'CmdOrCtrl').replace('alt', 'Alt').replace('shift', 'Shift').replace(/\+([a-z])$/, (_, k) => '+' + k.toUpperCase()) : undefined)

export function buildMenu({ send, openPath, dev }) {
  const s = readSettings(), keys = resolve(s.ui?.shortcuts)
  const item = (id, label) => ({ label, accelerator: accel(keys[id]), registerAccelerator: false, click: () => send('menu', id) })
  const label = id => ACTIONS.find(a => a.id === id)?.label
  const mac = process.platform === 'darwin'
  const recent = (s.recent || []).slice(0, 10).map(p => ({ label: p, click: () => openPath(p) }))
  return Menu.buildFromTemplate([
    ...(mac ? [{ label: app.name, submenu: [{ role: 'about' }, { type: 'separator' }, item('prefs', 'Preferencias…'), { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] }] : []),
    { label: 'Archivo', submenu: [item('open', 'Abrir repositorio…'), { label: 'Abrir reciente', enabled: recent.length > 0, submenu: recent }, { type: 'separator' }, ...(mac ? [{ role: 'close' }] : [item('prefs', 'Preferencias…'), { type: 'separator' }, { role: 'quit' }])] },
    { label: 'Editar', submenu: [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'Repositorio', submenu: ['fetch', 'pull', 'push', 'branch', 'console', 'undo', 'redo'].map(id => item(id, label(id))) },
    { label: 'Ver', submenu: [item('palette', 'Paleta de comandos'), { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }, ...(dev ? [{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }] : [])] },
    { label: 'Ventana', submenu: [{ role: 'minimize' }, { role: 'zoom' }, ...(mac ? [{ type: 'separator' }, { role: 'front' }] : [])] },
  ])
}
