import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { existsSync, realpathSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
export const run = exec

// `gh` is the user's own install and login. Missing or logged out, the error is a code the UI turns into the install/login dialog.
export const GH_MISSING = 'GH_MISSING', GH_NOAUTH = 'GH_NOAUTH'
export const gh = (repo, args) => run('gh', args, { cwd: repo, env: gitEnv() }).then(r => r.stdout, e => {
  throw e.code === 'ENOENT' ? new Error(GH_MISSING) : /gh auth login|not logged in|authentication/i.test(e.stderr || '') ? new Error(GH_NOAUTH) : e
})

// Read per call so the launcher can fix PATH / SSH_AUTH_SOCK before the first command.
// OPTIONAL_LOCKS=0: reads must not rewrite .git/index (the watcher would loop).
// EDITOR=true: git must never open an editor (there is no terminal to type in).
export const gitEnv = () => ({
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_EDITOR: 'true',
  GIT_SEQUENCE_EDITOR: 'true',
  GIT_MERGE_AUTOEDIT: 'no',
  // diff3 conflict markers carry the common ancestor, which the conflict editor shows as a third pane (git >= 2.31)
  // core.fsmonitor=false: a hostile repo's config must not run a command on the first `status`
  GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'merge.conflictStyle', GIT_CONFIG_VALUE_0: 'diff3', GIT_CONFIG_KEY_1: 'core.fsmonitor', GIT_CONFIG_VALUE_1: 'false',
})

export const fwd = p => (typeof p === 'string' ? p.replaceAll('\\', '/') : p) // the UI splits paths on '/'
export const expand = p => (p === '~' || p?.startsWith('~/') ? join(homedir(), p.slice(1)) : p)

const MAX = 256 * 1024 * 1024
export const git = (cwd, args) => run('git', args, { cwd, env: gitEnv(), maxBuffer: MAX }).then(r => r.stdout)
export const gitBuf = (cwd, args) => run('git', args, { cwd, env: gitEnv(), maxBuffer: MAX, encoding: 'buffer' }).then(r => r.stdout)
// stdin variant for `git apply --cached -`
export const gitIn = (cwd, args, input) => {
  const p = run('git', args, { cwd, env: gitEnv(), maxBuffer: MAX })
  p.child.stdin.end(input)
  return p.then(r => r.stdout)
}

// refs/names must never be parsed by git as options
export const safe = v => {
  if (typeof v !== 'string' || !v || v.startsWith('-')) throw new Error('invalid argument')
  return v
}
export const files = v => {
  if (!Array.isArray(v) || !v.length) throw new Error('no files')
  return v.map(String)
}
// a path coming from the UI must stay inside the repository, also through symlinks: the deepest existing part of the path is
// resolved with realpath and must still be under the repository's real path (a tracked `notes.md -> ~/.zshrc` is refused)
export const inside = (repo, rel) => {
  const root = resolve(repo), abs = resolve(root, rel)
  if (abs !== root && !abs.startsWith(root + sep)) throw new Error('path outside the repository')
  let real = abs
  while (!existsSync(real) && real !== root) real = dirname(real)
  const realRoot = realpathSync(root), realPath = realpathSync(real)
  if (realPath !== realRoot && !realPath.startsWith(realRoot + sep)) throw new Error('path outside the repository')
  return abs
}
// put before the subcommand when user-supplied file names follow `--`: a file literally named `*` or `[a-z]*` is that file, not a glob
// (not a global env var: git's own internal pathspecs, like stash --include-untracked, would stop working)
export const LIT = '--literal-pathspecs'
// a file name that comes after `--` cannot be taken for an option, so a leading `-` is fine there (unlike a ref, see safe)
export const pathArg = v => {
  if (typeof v !== 'string' || !v) throw new Error('invalid path')
  return v
}
export const F = '\x1f'

// origin remote (ssh or https) -> the repo page in the browser, null when it is not a recognizable remote
export const webUrl = o => {
  const m = /^(?:https?:\/\/(?:[^@/]+@)?|(?:ssh:\/\/)?[^@/]+@)([^/:]+)[/:](?:\d+\/)?(.+?)(?:\.git)?\/?$/.exec(o || '')
  return m ? `https://${m[1]}/${m[2]}` : null
}
