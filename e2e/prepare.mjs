// Builds throw-away repos and an isolated data dir, so e2e never touches the real settings.json
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '.tmp')
rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true })
const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' }
const sh = (cwd, ...a) => execFileSync('git', a, { cwd, env, encoding: 'utf8' }).trim()
const init = name => {
  const d = join(root, 'repos', name); mkdirSync(d, { recursive: true })
  sh(d, 'init', '-q', '-b', 'main'); sh(d, 'config', 'user.email', 'e2e@test'); sh(d, 'config', 'user.name', 'E2E'); return d
}
const commit = (d, f, c, m) => { writeFileSync(join(d, f), c); sh(d, 'add', '--', f); sh(d, 'commit', '-q', '-m', m) }

// "work": history with a branch, plus uncommitted changes
const work = init('work')
commit(work, 'app.js', 'const a = 1\n', 'first'); commit(work, 'notes.txt', 'n\n', 'second')
sh(work, 'switch', '-qc', 'feature/login'); commit(work, 'login.js', 'login\n', 'login'); sh(work, 'switch', '-q', 'main')
writeFileSync(join(work, 'app.js', ''), 'const a = 2\n'); writeFileSync(join(work, 'new-file.txt'), 'brand new\n')

// "conflict": main and feature change the same lines
const conflict = init('conflict')
commit(conflict, 'a.txt', 'one\nshared = 1\nthree\n', 'base')
sh(conflict, 'switch', '-qc', 'feature'); commit(conflict, 'a.txt', 'one\nshared = FEATURE\nthree\n', 'feature change')
sh(conflict, 'switch', '-q', 'main'); commit(conflict, 'a.txt', 'one\nshared = MAIN\nthree\n', 'main change')

// a folder that is not a repo, to test opening it (offers `init`)
mkdirSync(join(root, 'repos', 'plain-folder'), { recursive: true })

const home = join(root, 'home'); mkdirSync(home, { recursive: true })
writeFileSync(join(home, 'settings.json'), JSON.stringify({ repos: [work, conflict], active: work, ui: { lang: 'es' } }))
// a fake `gh` first on the app's PATH: one issue (11) with a comment, no runs, no PRs, no network. State lives in gh-state.json.
const bin = join(root, 'bin'); mkdirSync(bin, { recursive: true })
writeFileSync(join(bin, 'package.json'), '{"type":"commonjs"}')
writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
const fs = require('fs'), path = require('path'), a = process.argv.slice(2), f = path.join(__dirname, 'state.json')
const day = 86400000, iso = ms => new Date(Date.now() - ms).toISOString()
const st = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { accounts: ['lenin'], active: 'lenin', state: 'OPEN', comments: [{ id: 1, author: { login: 'maria' }, body: 'primer comentario', createdAt: iso(day) }] }
const save = () => fs.writeFileSync(f, JSON.stringify(st)), out = o => console.log(JSON.stringify(o)), url = 'https://github.com/e2e/repo/issues/11'
const [cmd, sub] = a
if (fs.existsSync(path.join(__dirname, 'noauth')) && cmd !== '--version') { console.error('To get started with GitHub CLI, please run:  gh auth login'); process.exit(4) }
if (cmd === '--version') console.log('gh version 0.0.0 (e2e)')
else if (cmd === 'api' && sub === 'user') { if (!st.active) { console.error('gh auth login'); process.exit(4) } out({ login: st.active, name: 'Lenin Felix', avatar_url: '', html_url: 'https://github.com/' + st.active }) }
else if (cmd === 'auth' && sub === 'status') console.log(st.accounts.map(x => 'github.com\\n  ✓ Logged in to github.com account ' + x + ' (keyring)\\n  - Active account: ' + (x === st.active)).join('\\n'))
else if (cmd === 'auth' && sub === 'switch') { st.active = a[a.indexOf('--user') + 1]; save() }
else if (cmd === 'auth' && sub === 'logout') { const u = a[a.indexOf('--user') + 1]; st.accounts = st.accounts.filter(x => x !== u); st.active = st.accounts[0] || ''; save() }
else if (cmd === 'auth' && sub === 'login') { console.error('! One-time code (ABCD-1234) copied to clipboard\\nOpen this URL to continue in your web browser: https://github.com/login/device'); setTimeout(() => { st.accounts.push('lenin2'); st.active = 'lenin2'; save() }, 2500) }
else if (cmd === 'issue' && sub === 'list') out(a.includes('--assignee') ? [] : [{ number: 11, title: 'BH - Ajustes y Optimización', url }])
else if (cmd === 'issue' && sub === 'view') out({ number: 11, title: 'BH - Ajustes y Optimización', state: st.state, body: 'Programación', author: { login: 'lenin' }, createdAt: iso(6 * day), closedAt: null, url, labels: [{ name: 'bug', color: 'd73a4a' }], assignees: [{ login: 'lenin' }], comments: st.comments })
else if (cmd === 'issue' && sub === 'comment') { st.comments.push({ id: st.comments.length + 1, author: { login: 'lenin' }, body: a.find(x => x.startsWith('--body=')).slice(7), createdAt: new Date().toISOString() }); save() }
else if (cmd === 'issue' && (sub === 'close' || sub === 'reopen')) { st.state = sub === 'close' ? 'CLOSED' : 'OPEN'; save() }
else if (cmd === 'run' || cmd === 'pr') out([])
else { console.error('fake gh: unsupported ' + a.join(' ')); process.exit(1) }
`, { mode: 0o755 })
writeFileSync(join(root, 'fixtures.json'), JSON.stringify({ work, conflict, reposDir: join(root, 'repos') }))
console.log('e2e fixtures ready in', root)
