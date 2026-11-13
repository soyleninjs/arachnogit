import test from 'node:test'
import assert from 'node:assert/strict'
import { commit, conflictRepo, repo, sh, startServer, write } from './_util.js'

const S = await startServer()
test.after(() => S.close())
const ok = r => { assert.equal(r.status, 200, r.text); return r.json }

test('G-1 first-parent hides merged-in commits and solo (revs) limits the graph to one ref', async () => {
  const d = repo({ commits: 2 })
  sh(d, 'switch', '-qc', 'side'); commit(d, 's.txt', 's\n', 'side work')
  sh(d, 'switch', '-q', 'main'); commit(d, 'm.txt', 'm\n', 'main work')
  sh(d, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side')
  const all = ok(await S.get('log', { repo: d })).map(c => c.subject)
  assert.ok(all.includes('side work'))
  const fp = ok(await S.get('log', { repo: d, firstParent: 1, revs: 'HEAD' })) // with --all the side branch tip is still a ref of its own
  assert.ok(!fp.some(c => c.subject === 'side work')); assert.ok(fp.every(c => c.parents.length <= 1))
  const only = ok(await S.get('log', { repo: d, revs: 'refs/heads/side' })).map(c => c.subject)
  assert.ok(only.includes('side work') && !only.includes('main work'))
  assert.equal((await S.get('log', { repo: d, revs: '--all' })).status, 400)
})

test('G-2 force delete removes an unmerged branch that a normal delete refuses', async () => {
  const d = repo({ commits: 1 })
  sh(d, 'switch', '-qc', 'wip'); commit(d, 'w.txt', 'w\n', 'unmerged'); sh(d, 'switch', '-q', 'main')
  assert.equal((await S.post('delbranch', { repo: d, name: 'wip' })).status, 400)
  ok(await S.post('delbranch', { repo: d, name: 'wip', force: true }))
  assert.equal(sh(d, 'branch', '--list', 'wip'), '')
})

test('G-3 a hunk can be discarded from the working tree, and ls lists every file of a commit', async () => {
  const d = repo({ commits: 2 })
  write(d, 'f1.txt', 'changed\n')
  const diff = ok(await S.get('diff', { repo: d, file: 'f1.txt' })).diff
  ok(await S.post('stage/hunk', { repo: d, patch: diff, reverse: true, worktree: true }))
  assert.equal(sh(d, 'status', '--porcelain'), '')
  assert.deepEqual(ok(await S.get('ls', { repo: d, sha: 'HEAD' })), ['f1.txt', 'f2.txt'])
})

test('G-4 repo config: identity, ssh key and signing live in the repo, empty values unset them', async () => {
  const d = repo({ commits: 1 })
  ok(await S.post('repo/config', { repo: d, name: 'Ana', email: 'ana@x.io', sshKey: '/k/id', sign: true, signingKey: '/k/id.pub' }))
  const c = ok(await S.get('repo/config', { repo: d }))
  assert.equal(c.name, 'Ana'); assert.equal(c.sshKey, '/k/id'); assert.equal(c.sign, true)
  assert.equal(sh(d, 'config', '--local', 'gpg.format'), 'ssh')
  ok(await S.post('repo/config', { repo: d, sshKey: '' }))
  assert.equal(ok(await S.get('repo/config', { repo: d })).sshKey, '')
  assert.equal((await S.post('repo/config', { repo: d, name: 'a\nb' })).status, 400)
})

test('G-5 console runs git without a shell and refuses global options', async () => {
  const d = repo({ commits: 2 })
  assert.match(ok(await S.post('console', { repo: d, cmd: 'git log --oneline -1' })).out, /c2/)
  assert.match(ok(await S.post('console', { repo: d, cmd: 'log --format="%s" -1; touch /tmp/pwned' })).out, /bad|ambiguous|unknown|fatal/i)
  assert.equal((await S.post('console', { repo: d, cmd: '-c core.pager=x log' })).status, 400)
  assert.equal(ok(await S.post('console', { repo: d, cmd: 'nonsense' })).failed, true)
})

test('G-6 a discard can be recovered, including an untracked file in a folder', async () => {
  const d = repo({ commits: 1 })
  write(d, 'f1.txt', 'edited\n'); write(d, 'new.txt', 'brand new\n')
  ok(await S.post('discard', { repo: d, files: ['f1.txt', 'new.txt'] }))
  assert.equal(sh(d, 'status', '--porcelain'), '')
  assert.deepEqual(ok(await S.post('discard/undo', { repo: d })).restored.sort(), ['f1.txt', 'new.txt'])
  assert.match(sh(d, 'status', '--porcelain'), /f1\.txt/)
  assert.equal((await S.post('discard/undo', { repo: d })).status, 400) // nothing left to recover
})

test('G-7 file editor: read, write, path escape and binary refusal', async () => {
  const d = repo({ commits: 1 })
  ok(await S.post('file', { repo: d, path: 'f1.txt', content: 'hello\n' }))
  assert.equal(ok(await S.get('file', { repo: d, path: 'f1.txt' })).content, 'hello\n')
  assert.equal((await S.post('file', { repo: d, path: '../x.txt', content: 'x' })).status, 400)
  const bin = d + '/b.bin'; (await import('node:fs')).writeFileSync(bin, Buffer.from([0, 1, 2]))
  assert.equal((await S.get('file', { repo: d, path: 'b.bin' })).status, 400)
})

test('G-8 merged lists merged branches; refs carry a commit time', async () => {
  const d = repo({ commits: 2 })
  sh(d, 'branch', 'done'); sh(d, 'switch', '-qc', 'ahead'); commit(d, 'a.txt', 'a\n', 'ahead'); sh(d, 'switch', '-q', 'main')
  const m = ok(await S.get('merged', { repo: d }))
  assert.ok(m.includes('done') && !m.includes('ahead'))
  assert.ok(ok(await S.get('refs', { repo: d })).every(r => r.time > 0))
})

test('G-9 gitflow: init, feature start/finish, release finish tags main', async () => {
  const d = repo({ commits: 2 })
  ok(await S.post('gitflow', { repo: d, action: 'init' }))
  ok(await S.post('gitflow', { repo: d, action: 'start', kind: 'feature', name: 'x' }))
  assert.equal(sh(d, 'branch', '--show-current'), 'feature/x'); commit(d, 'x.txt', 'x\n', 'feat x')
  ok(await S.post('gitflow', { repo: d, action: 'finish', kind: 'feature', name: 'x' }))
  assert.equal(sh(d, 'branch', '--show-current'), 'develop'); assert.equal(sh(d, 'branch', '--list', 'feature/x'), '')
  assert.equal(sh(d, 'log', '-1', '--format=%P').split(' ').length, 2) // --no-ff merge commit
  ok(await S.post('gitflow', { repo: d, action: 'start', kind: 'release', name: '1.0' })); commit(d, 'r.txt', 'r\n', 'release prep')
  ok(await S.post('gitflow', { repo: d, action: 'finish', kind: 'release', name: '1.0' }))
  assert.equal(sh(d, 'tag', '--list', '1.0'), '1.0'); assert.equal(sh(d, 'rev-parse', 'main'), sh(d, 'rev-parse', '1.0^{commit}'))
  assert.equal((await S.post('gitflow', { repo: d, action: 'start', kind: 'feature', name: '--evil' })).status, 400)
})

test('G-10 patch from a commit applies to another repo; shell console only after opting in; init takes a branch name', async () => {
  const a = repo({ commits: 2 }), b = repo({ commits: 1 })
  const patch = ok(await S.get('patch', { repo: a, sha: 'HEAD' })).patch
  assert.match(patch, /Subject: \[PATCH\] c2/)
  assert.equal((await S.post('patch/apply', { repo: b, patch: 'nope' })).status, 400)
  ok(await S.post('patch/apply', { repo: b, patch }))
  assert.match(sh(b, 'status', '--porcelain'), /\?\? f2\.txt/)
  assert.equal((await S.post('console', { repo: a, cmd: 'echo hi', shell: true })).status, 400)
  ok(await S.call('PUT', '/api/settings', { ui: { shell: true } }))
  assert.match(ok(await S.post('console', { repo: a, cmd: 'echo hi', shell: true })).out, /hi/)
  ok(await S.call('PUT', '/api/settings', { ui: { shell: false } }))
  const d = (await import('node:os')).tmpdir() + '/gs-init-' + Date.now()
  ok(await S.post('init', { path: d, branch: 'trunk' })); assert.equal(sh(d, 'symbolic-ref', '--short', 'HEAD'), 'trunk')
})

test('G-11 checkout --detach goes to a commit sha that switch alone would refuse', async () => {
  const d = repo({ commits: 3 })
  assert.equal((await S.post('checkout', { repo: d, ref: 'HEAD~1' })).status, 400)
  ok(await S.post('checkout', { repo: d, ref: 'HEAD~1', detach: true }))
  assert.equal(sh(d, 'branch', '--show-current'), '')
})

test('G-12 open-external spawns the configured editor on a repo file, refuses escapes and missing commands', async () => {
  const d = repo({ commits: 1 })
  ok(await S.call('PUT', '/api/settings', { ui: { editorCmd: '/usr/bin/true' } }))
  ok(await S.post('open-external', { repo: d, path: 'f1.txt' }))
  assert.equal((await S.post('open-external', { repo: d, path: '../etc/passwd' })).status, 400)
  ok(await S.call('PUT', '/api/settings', { ui: { editorCmd: 'no-such-editor-xyz' } }))
  const r = await S.post('open-external', { repo: d, path: 'f1.txt' })
  assert.equal(r.status, 400); assert.match(r.json.error, /no existe ese comando/)
  ok(await S.call('PUT', '/api/settings', { ui: { editorCmd: '' } }))
})

test('G-13 log marks remote-only commits as ghosts and draws stashes above their base commit', async () => {
  const origin = repo({ commits: 2 }), local = (await import('node:os')).tmpdir() + '/gs-ghost-' + Date.now()
  sh(origin, 'config', 'receive.denyCurrentBranch', 'ignore')
  sh(origin, '-C', origin, 'status') // origin is a normal repo here; clone it
  sh(origin, 'clone', '-q', origin, local)
  sh(local, 'config', 'user.email', 't@t.t'); sh(local, 'config', 'user.name', 'T')
  commit(origin, 'r.txt', 'r\n', 'only on remote'); sh(local, 'fetch', '-q')
  let rows = ok(await S.get('log', { repo: local }))
  assert.equal(rows.find(r => r.subject === 'only on remote').ghost, true)
  assert.ok(!rows.find(r => r.subject === 'c2').ghost)
  write(local, 'f1.txt', 'stash me\n'); sh(local, 'stash', '-q')
  rows = ok(await S.get('log', { repo: local }))
  const i = rows.findIndex(r => r.stash)
  assert.ok(i >= 0 && rows[i].stashIndex === 0 && rows[i].parents[0] === rows[i + 1].sha, 'stash sits right above its base')
  assert.ok(!ok(await S.get('log', { repo: local, skip: 1 })).some(r => r.stash)) // only on the first page
  assert.ok(!ok(await S.get('log', { repo: local, firstParent: 1 })).some(r => r.stash || r.ghost))
})

test('G-14 auto-prune preference controls whether fetch drops deleted remote branches', async () => {
  const bare = (await import('node:os')).tmpdir() + '/gs-prune-' + Date.now() + '.git'
  const src = repo({ commits: 1 }); sh(src, 'branch', 'gone'); sh(src, 'init', '-q', '--bare', bare); sh(src, 'remote', 'add', 'origin', bare); sh(src, 'push', '-q', 'origin', 'main', 'gone')
  const clone = (await import('node:os')).tmpdir() + '/gs-prune-c-' + Date.now()
  sh(src, 'clone', '-q', bare, clone)
  sh(src, 'push', '-q', 'origin', '--delete', 'gone')
  ok(await S.call('PUT', '/api/settings', { ui: { autoPrune: false } })); ok(await S.post('fetch', { repo: clone }))
  assert.match(sh(clone, 'branch', '-r'), /origin\/gone/)
  ok(await S.call('PUT', '/api/settings', { ui: { autoPrune: true } })); ok(await S.post('fetch', { repo: clone }))
  assert.doesNotMatch(sh(clone, 'branch', '-r'), /origin\/gone/)
})

test('G-15 external diff tool receives <before> <after> for working, staged and commit diffs', async () => {
  const fs = await import('node:fs'), os = await import('node:os')
  const settle = async f => { for (let i = 0; i < 40 && !fs.existsSync(f); i++) await new Promise(r => setTimeout(r, 50)); await new Promise(r => setTimeout(r, 60)) } // the tool runs detached
  const d = repo({ commits: 2 }), log = os.tmpdir() + '/gs-difflog-' + Date.now(), tool = os.tmpdir() + '/gs-tool-' + Date.now() + '.sh'
  fs.writeFileSync(tool, `#!/bin/sh\necho "$1|$2" > ${log}\ncat "$1" > ${log}.l; cat "$2" > ${log}.r\n`); fs.chmodSync(tool, 0o755)
  ok(await S.call('PUT', '/api/settings', { ui: { diffTool: tool } }))
  write(d, 'f1.txt', 'working edit\n')
  ok(await S.post('open-difftool', { repo: d, path: 'f1.txt' })); await settle(log + '.r')
  assert.equal(fs.readFileSync(log + '.l', 'utf8'), 'v1\n'); assert.equal(fs.readFileSync(log + '.r', 'utf8'), 'working edit\n')
  fs.rmSync(log + '.r'); sh(d, 'add', 'f1.txt'); ok(await S.post('open-difftool', { repo: d, path: 'f1.txt', staged: true })); await settle(log + '.r')
  assert.equal(fs.readFileSync(log + '.l', 'utf8'), 'v1\n'); assert.equal(fs.readFileSync(log + '.r', 'utf8'), 'working edit\n')
  fs.rmSync(log + '.r'); ok(await S.post('open-difftool', { repo: d, path: 'f2.txt', sha: 'HEAD' })); await settle(log + '.r')
  assert.equal(fs.readFileSync(log + '.l', 'utf8'), ''); assert.equal(fs.readFileSync(log + '.r', 'utf8'), 'v2\n') // added file: empty "before"
  assert.equal((await S.post('open-difftool', { repo: d, path: '../x' })).status, 400)
  ok(await S.call('PUT', '/api/settings', { ui: { diffTool: 'no-such-tool-xyz' } }))
  assert.match((await S.post('open-difftool', { repo: d, path: 'f1.txt' })).json.error, /no existe ese comando/)
  ok(await S.call('PUT', '/api/settings', { ui: { diffTool: '' } }))
})

test('G-16 log annotates merges whose message lists conflicted files, and only those', async () => {
  const d = conflictRepo()
  try { sh(d, 'merge', 'feature') } catch { /* conflict is the point */ }
  write(d, 'a.txt', 'resolved\n'); sh(d, 'add', 'a.txt'); sh(d, 'commit', '-q', '--no-edit')
  const rows = ok(await S.get('log', { repo: d }))
  const m = rows.find(r => r.merge)
  assert.deepEqual(m.conflicts, ['a.txt']); assert.ok(rows.filter(r => !r.merge).every(r => !r.conflicts))
  const clean = repo({ commits: 2 }); sh(clean, 'switch', '-qc', 's'); commit(clean, 's.txt', 's\n', 'side'); sh(clean, 'switch', '-q', 'main'); commit(clean, 'm.txt', 'm\n', 'main'); sh(clean, 'merge', '-q', '--no-ff', '-m', 'clean merge', 's')
  const c = ok(await S.get('log', { repo: clean })).find(r => r.merge)
  assert.equal(c.conflicts, undefined)
  assert.ok(ok(await S.get('log', { repo: d, firstParent: 1, revs: 'HEAD' })).find(r => r.merge)?.conflicts) // still flagged in filtered views
})

test('G-17 fetch reports what the remote moved: new commits per ref and new branches', async () => {
  const os = await import('node:os'), bare = os.tmpdir() + '/gs-upd-' + Date.now() + '.git', clone = os.tmpdir() + '/gs-upd-c-' + Date.now()
  const src = repo({ commits: 1 }); sh(src, 'init', '-q', '--bare', bare); sh(src, 'remote', 'add', 'origin', bare); sh(src, 'push', '-q', 'origin', 'main')
  sh(src, 'clone', '-q', bare, clone)
  assert.deepEqual(ok(await S.post('fetch', { repo: clone })).updates, []) // nothing new
  commit(src, 'x.txt', 'x\n', 'c2'); commit(src, 'y.txt', 'y\n', 'c3'); sh(src, 'branch', 'fresh'); sh(src, 'push', '-q', 'origin', 'main', 'fresh')
  const u = ok(await S.post('fetch', { repo: clone })).updates
  assert.deepEqual(u.find(x => x.ref === 'origin/main'), { ref: 'origin/main', isNew: false, count: 2 })
  assert.equal(u.find(x => x.ref === 'origin/fresh').isNew, true)
  assert.deepEqual(ok(await S.post('fetch', { repo: clone })).updates, []) // and only once
})
