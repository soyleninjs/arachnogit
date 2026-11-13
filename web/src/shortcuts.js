// Keyboard shortcuts: one registry (id, label, default), user overrides from Preferencias, and the helpers to read a key event,
// validate a binding and show it for the platform. A binding is a normalized string: modifiers in the order mod+alt+shift, then
// the key ("mod+shift+f", "mod+,", "alt+j"). `mod` is Cmd on macOS and Ctrl elsewhere (the app accepts either, as before).

export const ACTIONS = [
  { id: 'palette', label: 'Paleta de comandos', def: 'mod+k' },
  { id: 'prefs', label: 'Preferencias', def: 'mod+,' },
  { id: 'open', label: 'Abrir repositorio', def: 'mod+o' },
  { id: 'fetch', label: 'Fetch', def: 'mod+shift+f', repo: true },
  { id: 'pull', label: 'Pull', def: 'mod+shift+l', repo: true },
  { id: 'push', label: 'Push', def: 'mod+shift+u', repo: true },
  { id: 'branch', label: 'Nueva rama', def: 'mod+shift+b', repo: true },
  { id: 'console', label: 'Consola git', def: 'mod+j', repo: true },
  { id: 'undo', label: 'Deshacer', def: 'mod+z', repo: true, text: true }, // `text`: left to the field's own undo while typing
  { id: 'redo', label: 'Rehacer', def: 'mod+shift+z', repo: true, text: true },
]
const BY_ID = Object.fromEntries(ACTIONS.map(a => [a.id, a]))
export const TAB_COMBO = /^mod\+[1-9]$/ // ⌘1…⌘9 switch repo tabs: fixed
// the OS / webview owns these: binding them would break copy-paste, quitting or closing the window
const RESERVED = new Set(['mod+c', 'mod+v', 'mod+x', 'mod+a', 'mod+w', 'mod+q', 'mod+r', 'mod+h', 'mod+m', 'mod+alt+i'])
const COMBO = /^(mod\+)?(alt\+)?(shift\+)?[^+\s]+$|^(mod\+)?(alt\+)?(shift\+)?\+$/
const usable = c => COMBO.test(c) && /^(mod|alt)\+/.test(c) // well formed and carrying ⌘/Ctrl or Alt
const MODIFIER_KEYS = new Set(['control', 'meta', 'alt', 'shift', 'altgraph', 'os', 'capslock', 'fn'])

// the key as a layout-independent name: letters and digits by physical position (Alt turns letters into symbols on macOS)
const keyName = e => (/^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : /^Digit\d$/.test(e.code) ? e.code.slice(5) : String(e.key).toLowerCase())

// null for a bare modifier press (still choosing the combination)
export function eventCombo(e) {
  const key = keyName(e)
  if (MODIFIER_KEYS.has(key)) return null
  return [(e.metaKey || e.ctrlKey) && 'mod', e.altKey && 'alt', e.shiftKey && 'shift', key].filter(Boolean).join('+')
}

// why a combination cannot be used, or null. `taken` maps combo -> action id of the other bindings.
export function problem(combo, id, taken) {
  if (!COMBO.test(combo)) return 'Combinación no válida'
  if (!/^(mod|alt)\+/.test(combo)) return 'Usa ⌘/Ctrl o Alt: una tecla suelta se activaría al escribir'
  if (TAB_COMBO.test(combo)) return 'Está reservada para cambiar de pestaña'
  if (RESERVED.has(combo)) return 'La usa el sistema (copiar, pegar, cerrar…)'
  const other = taken[combo]
  if (other && other !== id) return `Ya la usa «${BY_ID[other].label}»`
  return null
}

// overrides (id -> combo, '' = disabled) merged over the defaults; unknown ids and malformed values are ignored
export function resolve(overrides = {}) {
  const out = {}
  for (const a of ACTIONS) {
    const o = overrides[a.id]
    out[a.id] = typeof o === 'string' && (o === '' || usable(o)) ? o : a.def
  }
  return out
}
export const sanitize = o => Object.fromEntries(Object.entries(o && typeof o === 'object' && !Array.isArray(o) ? o : {}).filter(([id, v]) => BY_ID[id] && typeof v === 'string' && (v === '' || usable(v))))

// combo -> action id for the active bindings
export const reverse = bindings => Object.fromEntries(Object.entries(bindings).filter(([, c]) => c).map(([id, c]) => [c, id]))

export const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '')
const PRETTY_KEYS = { ' ': 'Espacio', arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→', enter: '↵', escape: 'Esc', backspace: '⌫', tab: 'Tab' }
export function format(combo, mac = isMac()) {
  if (!combo) return 'Sin atajo'
  const parts = combo.split(/\+(?=.)/), key = parts.pop()
  const k = PRETTY_KEYS[key] ?? (key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1))
  const mods = parts.map(m => (mac ? { mod: '⌘', alt: '⌥', shift: '⇧' } : { mod: 'Ctrl', alt: 'Alt', shift: 'Shift' })[m])
  // macOS convention: ⇧⌘F (shift before command); elsewhere Ctrl+Shift+F
  return mac ? [...mods].reverse().join('') + k : [...mods, k].join('+')
}
