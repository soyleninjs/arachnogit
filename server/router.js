import { existsSync, readFileSync, readdirSync, statSync, watch } from 'node:fs'
import { homedir, platform } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expand, fwd, git, gitEnv, run, webUrl } from './git.js'
import { readSettings, writeSettings } from './settings.js'
import core from './routes/core.js'
import ops from './routes/ops.js'
import extra from './routes/extra.js'
import ghaccount from './routes/ghaccount.js'

const here = dirname(fileURLToPath(import.meta.url))
export const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'))

// Every API call from the window arrives over Electron IPC (electron/main.js) and lands here: no HTTP server, no port, no token.
// A handler gets (repoPath, input) and returns JSON-able data; git errors surface as Error(stderr).
const table = new Map()
const route = (method, path, fn, { needsRepo = true } = {}) => table.set(`${method} ${path}`, { fn, needsRepo })

core(route)
ops(route)
extra(route)
ghaccount(route)

// ---- app-level routes (no repository)
route('get', 'fs/list', async (_, { path, hidden }) => {
  const dir = resolve(expand(path || '~'))
  const entries = []
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    if (!hidden && d.name.startsWith('.')) continue
    const p = join(dir, d.name)
    let isDir = d.isDirectory()
    if (!isDir && d.isSymbolicLink()) { try { isDir = statSync(p).isDirectory() } catch {} }
    if (isDir) entries.push({ name: d.name, path: fwd(p), isRepo: existsSync(join(p, '.git')) })
  }
  entries.sort((a, b) => a.name.localeCompare(b.name))
  return { path: fwd(dir), parent: dirname(dir) === dir ? null : fwd(dirname(dir)), home: fwd(homedir()), isRepo: existsSync(join(dir, '.git')), entries }
}, { needsRepo: false })

// repos listed in the projects view: the direct children of a workspace folder, or an explicit list (recent)
route('get', 'repos/scan', async (_, { path, paths }) => {
  let list = []
  if (path) {
    const dir = resolve(expand(path))
    list = readdirSync(dir, { withFileTypes: true }).filter(d => !d.name.startsWith('.')).map(d => join(dir, d.name))
  } else list = String(paths || '').split('\n').filter(Boolean).map(p => resolve(expand(p)))
  const info = async p => {
    if (!existsSync(join(p, '.git'))) return null
    const one = args => git(p, args).then(s => s.trim(), () => '')
    const [branch, origin] = await Promise.all([one(['rev-parse', '--abbrev-ref', 'HEAD']), one(['config', '--get', 'remote.origin.url'])])
    return { name: basename(p), path: fwd(p), branch, web: webUrl(origin) }
  }
  const out = []
  for (let i = 0; i < list.length; i += 16) out.push(...await Promise.all(list.slice(i, i + 16).map(info)))
  return out.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name))
}, { needsRepo: false })

route('get', 'git/info', async () => {
  const v = async (cmd, args) => run(cmd, args, { env: gitEnv() }).then(r => r.stdout.trim(), () => null)
  return {
    app: pkg.version, node: process.version, platform: platform(),
    git: await v('git', ['--version']), gh: (await v('gh', ['--version']))?.split('\n')[0] ?? null,
    user: { name: await v('git', ['config', 'user.name']), email: await v('git', ['config', 'user.email']) },
  }
}, { needsRepo: false })

route('get', 'settings', () => readSettings(), { needsRepo: false })
route('put', 'settings', (_, patch) => writeSettings(patch), { needsRepo: false })
route('get', 'version', () => ({ version: pkg.version }), { needsRepo: false })


/** @param {string} method GET | POST | PUT  @param {string} path e.g. 'log'  @param {object} params */
export async function handle(method, path, params = {}) {
  const r = table.get(`${method.toLowerCase()} ${path}`)
  if (!r) throw new Error('unknown route')
  const input = method === 'GET' ? Object.fromEntries(new URLSearchParams(params)) : params // GET values always arrive as strings
  const repo = expand(input.repo)
  if (r.needsRepo && !(repo && existsSync(join(repo, '.git')))) throw new Error('No es un repositorio git: ' + input.repo)
  return (await r.fn(repo, input)) ?? {}
}

/** one callback per burst of filesystem activity in the repo (worktree or .git); returns the function that stops watching */
export function watchRepo(repoPath, onChange) {
  const repo = expand(repoPath)
  if (!(repo && existsSync(join(repo, '.git')))) return () => {}
  let t, retry, w, stopped = false
  // watch() throws synchronously (e.g. EINTR while macOS asks for access to Documents the first time): retry, never crash the main process
  const start = tries => {
    try {
      w = watch(repo, { recursive: true }, (_, f0) => {
        const f = fwd(f0)
        if (!f || /(^|\/)node_modules\//.test(f) || /^\.git\/(objects|logs)\//.test(f) || f.endsWith('.lock')) return
        clearTimeout(t)
        t = setTimeout(onChange, 250)
      })
      w.on('error', () => {})
    } catch { if (!stopped && tries > 0) retry = setTimeout(() => start(tries - 1), 1500) }
  }
  start(4)
  return () => { stopped = true; clearTimeout(retry); w?.close(); clearTimeout(t) }
}
