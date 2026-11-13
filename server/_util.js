// Test helpers: isolated data dir, isolated git config, the API router called directly, throw-away repos.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.ARACHNOGIT_HOME = mkdtempSync(join(tmpdir(), 'gs-home-'))
process.env.GIT_CONFIG_GLOBAL = '/dev/null' // the developer's own git config must not change results
process.env.GIT_CONFIG_SYSTEM = '/dev/null'
process.env.GIT_TERMINAL_PROMPT = '0'

const { handle } = await import('./router.js')

export const sh = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()
export const tmp = () => mkdtempSync(join(tmpdir(), 'gs-test-'))

// In-process client with the shape of the old HTTP one: { status, json } (400 for any thrown error, 404 for an unknown route)
export async function startServer() {
  const call = async (method, path, body) => {
    try {
      const json = await handle(method, path.replace(/^\/api\//, '').split('?')[0], body)
      return { status: 200, json, text: JSON.stringify(json) }
    } catch (e) {
      const json = { error: String(e.stderr || e.message).trim() }
      return { status: e.message === 'unknown route' ? 404 : 400, json, text: JSON.stringify(json) }
    }
  }
  const get = (p, q = {}) => call('GET', p, q)
  const post = (p, b = {}) => call('POST', p, b)
  return { call, get, post, close: () => {} }
}

export function repo({ commits = 1 } = {}) {
  const dir = tmp()
  sh(dir, 'init', '-q', '-b', 'main')
  sh(dir, 'config', 'user.email', 't@t.t'); sh(dir, 'config', 'user.name', 'Tester')
  for (let i = 1; i <= commits; i++) commit(dir, `f${i}.txt`, `v${i}\n`, `c${i}`)
  return dir
}
export function commit(dir, file, content, msg) {
  mkdirSync(join(dir, file, '..'), { recursive: true })
  writeFileSync(join(dir, file), content)
  sh(dir, 'add', '--', file); sh(dir, 'commit', '-q', '-m', msg)
  return sh(dir, 'rev-parse', 'HEAD')
}
export const write = (dir, file, content) => writeFileSync(join(dir, file), content)

// main and feature both change the same lines of a.txt (and b.txt) -> merge/rebase conflicts
export function conflictRepo() {
  const d = repo({ commits: 0 })
  commit(d, 'a.txt', 'one\nshared = 1\nthree\nfour\nfive\nsix\nseven\nother = 1\nend\n', 'base')
  sh(d, 'switch', '-qc', 'feature')
  commit(d, 'a.txt', 'one\nshared = FEATURE\nthree\nfour\nfive\nsix\nseven\nother = 1\nend\n', 'feature 1')
  commit(d, 'a.txt', 'one\nshared = FEATURE\nthree\nfour\nfive\nsix\nseven\nother = FEATURE\nend\n', 'feature 2')
  sh(d, 'switch', '-q', 'main')
  commit(d, 'a.txt', 'one\nshared = MAIN\nthree\nfour\nfive\nsix\nseven\nother = MAIN\nend\n', 'main change')
  return d
}
