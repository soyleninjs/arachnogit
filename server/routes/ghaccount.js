import { spawn } from 'node:child_process'
import { avatar } from './core.js'
import { GH_MISSING, GH_NOAUTH, gh, gitEnv, run } from '../git.js'

// The GitHub account is whatever `gh` is logged in as: who you are, which logins exist, switching, signing in and out.
// Nothing is stored by the app; gh keeps the tokens in the system keychain.
const HOST = 'github.com'
const login = v => { if (!/^[A-Za-z0-9-]{1,39}$/.test(String(v))) throw new Error('invalid login'); return String(v) }
const reason = e => (e.message === GH_MISSING || e.message === GH_NOAUTH ? e.message : null)

// "Logged in to github.com account NAME (keyring)" followed by "- Active account: true|false", once per account
const parseAccounts = text => {
  const out = []
  for (const l of text.split('\n')) {
    const a = /Logged in to (\S+) account (\S+)/.exec(l)
    if (a) { if (a[1] === HOST) out.push({ login: a[2], active: false }); else out.push(null); continue }
    const act = /Active account: (true|false)/.exec(l)
    if (act && out.length && out.at(-1)) out.at(-1).active = act[1] === 'true'
  }
  return out.filter(Boolean)
}

let flow = null // the running `gh auth login`: { proc, status, error }
const stopFlow = () => { flow?.proc.kill(); flow = null }

export default function ghaccount(route) {
  const app = { needsRepo: false }

  route('get', 'gh/user', async () => {
    try {
      const u = JSON.parse(await gh(undefined, ['api', 'user']))
      const status = await run('gh', ['auth', 'status'], { env: gitEnv() }).then(r => r.stdout + r.stderr, e => (e.stdout || '') + (e.stderr || ''))
      return { user: { login: u.login, name: u.name || '', avatar: u.avatar_url || '', url: u.html_url || '' }, accounts: parseAccounts(status) }
    } catch (e) {
      const r = reason(e)
      if (r) return { reason: r }
      throw e
    }
  }, app)

  route('get', 'avatar', (_, { email }) => ({ url: avatar(String(email || '')) }), app) // Gravatar (or GitHub) picture for a profile's email

  route('post', 'gh/switch', async (_, { login: l }) => (await gh(undefined, ['auth', 'switch', '--hostname', HOST, '--user', login(l)]), {}), app)
  route('post', 'gh/logout', async (_, { login: l }) => (await gh(undefined, ['auth', 'logout', '--hostname', HOST, '--user', login(l)]), {}), app)

  // gh prints a one-time code and opens the browser itself; the window shows the code and polls until the process ends
  route('post', 'gh/login/start', () => new Promise((resolve, reject) => {
    stopFlow()
    let proc
    try { proc = spawn('gh', ['auth', 'login', '--hostname', HOST, '--git-protocol', 'https', '--web', '--skip-ssh-key'], { env: { ...gitEnv(), GH_PROMPT_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'] }) } catch (e) { return reject(e) }
    const f = flow = { proc, status: 'pending', error: '' }
    let out = '', sent = false
    const timer = setTimeout(() => { if (!sent) { sent = true; stopFlow(); reject(new Error('gh no respondió')) } }, 15000)
    const read = c => {
      out += c
      const code = /\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/.exec(out), url = /(https:\/\/\S+)/.exec(out)
      if (code && !sent) { sent = true; clearTimeout(timer); resolve({ code: code[1], url: url ? url[1] : 'https://github.com/login/device' }) }
    }
    proc.stdout.on('data', read); proc.stderr.on('data', read)
    proc.on('error', e => { clearTimeout(timer); f.status = 'error'; if (!sent) { sent = true; reject(new Error(e.code === 'ENOENT' ? GH_MISSING : e.message)) } })
    proc.on('close', c => { clearTimeout(timer); f.status = c === 0 ? 'done' : 'error'; f.error = c === 0 ? '' : out.trim().split('\n').pop(); if (!sent) { sent = true; reject(new Error(f.error || 'gh auth login falló')) } })
  }), app)
  route('get', 'gh/login/poll', () => (flow ? { status: flow.status, error: flow.error } : { status: 'error', error: '' }), app)
  route('post', 'gh/login/cancel', () => (stopFlow(), {}), app)
}
