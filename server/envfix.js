import { execFile } from 'node:child_process'
import { platform } from 'node:os'

// Started from the Dock or Finder there is no terminal environment: PATH is minimal and SSH_AUTH_SOCK is
// missing, so git/gh/ssh keys fail silently. Ask the user's login shell once and borrow what git needs.
const KEEP = /^(PATH|SSH_AUTH_SOCK|HOME|LANG|LC_[A-Z]+|GIT_[A-Z_]+|GH_[A-Z_]+|XDG_[A-Z_]+)$/

export function resolveShellEnv() {
  if (platform() === 'win32') return Promise.resolve(false)
  return new Promise(done => {
    const shell = process.env.SHELL || (platform() === 'darwin' ? '/bin/zsh' : '/bin/sh')
    execFile(shell, ['-ilc', 'printf "__GS__"; env -0; printf "__GS__"'], { timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => {
      if (err) return done(false)
      const body = String(out).split('__GS__')[1]
      if (!body) return done(false)
      for (const kv of body.split('\0')) {
        const i = kv.indexOf('=')
        if (i > 0 && KEEP.test(kv.slice(0, i))) process.env[kv.slice(0, i)] = kv.slice(i + 1)
      }
      done(true)
    })
  })
}
