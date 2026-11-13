import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { join } from 'node:path'

export const dataDir = () => {
  if (process.env.ARACHNOGIT_HOME) return process.env.ARACHNOGIT_HOME
  const h = homedir()
  if (platform() === 'darwin') return join(h, 'Library', 'Application Support', 'Arachnogit')
  if (platform() === 'win32') return join(process.env.APPDATA || join(h, 'AppData', 'Roaming'), 'Arachnogit')
  return join(process.env.XDG_CONFIG_HOME || join(h, '.config'), 'arachnogit')
}

const file = () => join(dataDir(), 'settings.json')
const DEFAULTS = { repos: [], active: null, workspaces: [], recent: [], ui: {} }

export function readSettings() {
  let raw
  try { raw = readFileSync(file(), 'utf8') } catch { return { ...DEFAULTS } } // no file yet
  try { return { ...DEFAULTS, ...JSON.parse(raw) } } catch {
    // unreadable (hand edit, half-written by someone else): keep a copy before the next save replaces it
    try { writeFileSync(file() + '.corrupt', raw) } catch { /* read-only dir: nothing more to do */ }
    return { ...DEFAULTS }
  }
}

// only known keys with the right shape are accepted; the rest is dropped
export function writeSettings(patch) {
  const cur = readSettings(), next = { ...cur }
  if (Array.isArray(patch.repos)) next.repos = [...new Set(patch.repos.filter(p => typeof p === 'string' && p))]
  if (Array.isArray(patch.workspaces)) next.workspaces = [...new Set(patch.workspaces.filter(p => typeof p === 'string' && p))]
  if (Array.isArray(patch.recent)) next.recent = [...new Set(patch.recent.filter(p => typeof p === 'string' && p))].slice(0, 30)
  if (patch.active === null || typeof patch.active === 'string') next.active = patch.active
  if (patch.ui && typeof patch.ui === 'object' && !Array.isArray(patch.ui)) next.ui = { ...cur.ui, ...patch.ui }
  mkdirSync(dataDir(), { recursive: true })
  const tmp = file() + '.tmp'
  writeFileSync(tmp, JSON.stringify(next, null, 2)) // write + rename: a crash never leaves half a file
  renameSync(tmp, file())
  return next
}
