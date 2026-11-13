import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { commit, repo, sh, startServer, tmp, write } from './_util.js'

const S = await startServer()
test.after(() => S.close())
const ok = r => { assert.equal(r.status, 200, r.text); return r.json }

// ---- F01 open a repository
test('F01-H1 init creates a repo and fs/list marks it', async () => {
  const dir = join(tmp(), 'new-project')
  ok(await S.post('init', { path: dir }))
  assert.ok(existsSync(join(dir, '.git')))
  const l = ok(await S.get('fs/list', { path: join(dir, '..') }))
  assert.equal(l.entries.find(e => e.name === 'new-project').isRepo, true)
})
test('F01-E1 a folder that is not a repo is refused with a message', async () => {
  const r = await S.get('status', { repo: tmp() })
  assert.equal(r.status, 400); assert.match(r.json.error, /No es un repositorio/)
})
test('F01-E2 fs/list hides dot folders unless asked and fails cleanly on a missing path', async () => {
  const d = tmp(); sh(d, 'init', '-q')
  const l = ok(await S.get('fs/list', { path: d }))
  assert.ok(!l.entries.some(e => e.name.startsWith('.')))
  assert.equal((await S.get('fs/list', { path: join(d, 'nope') })).status, 400)
})
test('F01-H2 settings keep only known keys and de-duplicate repos', async () => {
  const s = ok(await S.call('PUT', '/api/settings', { repos: ['/a', '/a', '/b'], active: '/a', evil: 1, port: 'x' }))
  assert.deepEqual(s.repos, ['/a', '/b']); assert.equal(s.evil, undefined); assert.equal(s.port, undefined)
})

// ---- F02 graph
test('F02-H1 log is paged without overlap and refs list branches and tags', async () => {
  const d = repo({ commits: 7 }); sh(d, 'tag', 'v1'); sh(d, 'branch', 'dev')
  const a = ok(await S.get('log', { repo: d, n: 3 })), b = ok(await S.get('log', { repo: d, n: 3, skip: 3 }))
  assert.equal(a.length, 3); assert.equal(b.length, 3)
  assert.equal(new Set([...a, ...b].map(c => c.sha)).size, 6)
  const refs = ok(await S.get('refs', { repo: d }))
  assert.ok(refs.some(r => r.kind === 'tag' && r.name === 'v1') && refs.some(r => r.name === 'dev'))
})
test('F02-E1 a repository without commits returns empty log, refs and status', async () => {
  const d = repo({ commits: 0 })
  assert.deepEqual(ok(await S.get('log', { repo: d })), [])
  assert.deepEqual(ok(await S.get('refs', { repo: d })), [])
  ok(await S.get('status', { repo: d }))
})
test('F02-E2 commitinfo handles root, normal and merge commits', async () => {
  const d = repo({ commits: 2 }); sh(d, 'switch', '-qc', 'x'); commit(d, 'x.txt', 'x', 'x1'); sh(d, 'switch', '-q', 'main'); commit(d, 'm.txt', 'm', 'm1')
  sh(d, 'merge', '-q', '--no-ff', 'x', '-m', 'merge x')
  const log = ok(await S.get('log', { repo: d }))
  const root = log.find(c => c.parents.length === 0), merge = log.find(c => c.parents.length === 2)
  assert.deepEqual(ok(await S.get('commitinfo', { repo: d, sha: root.sha })).files.map(f => f.path), ['f1.txt'])
  assert.equal(ok(await S.get('commitinfo', { repo: d, sha: merge.sha })).subject, 'merge x')
})
test('F02-E3 emoji and accents survive in messages and file names', async () => {
  const d = repo({ commits: 0 }); commit(d, 'ñandú 😀.txt', 'x', 'añadir 😀 «prueba»')
  assert.equal(ok(await S.get('log', { repo: d }))[0].subject, 'añadir 😀 «prueba»')
  assert.equal(ok(await S.get('status', { repo: d })).changes.length, 0)
})

// ---- F03 stage and commit
test('F03-H1 stage, unstage (also before the first commit) and commit with description', async () => {
  const d = repo({ commits: 0 }); write(d, 'a.txt', 'a')
  ok(await S.post('stage', { repo: d, files: ['a.txt'] }))
  ok(await S.post('unstage', { repo: d, files: ['a.txt'] }))
  assert.equal(ok(await S.get('status', { repo: d })).changes[0].x, '?')
  ok(await S.post('stage', { repo: d, files: ['a.txt'] }))
  ok(await S.post('commit', { repo: d, message: 'first', description: 'body text' }))
  assert.equal(sh(d, 'log', '-1', '--format=%s|%b'), 'first|body text')
})
test('F03-N1 commit with nothing staged or an option-looking message fails', async () => {
  const d = repo()
  assert.equal((await S.post('commit', { repo: d, message: 'nothing' })).status, 400)
  assert.equal((await S.post('commit', { repo: d, message: '-m hack' })).status, 400)
})
test('F03-H2 discard restores tracked files and deletes untracked ones', async () => {
  const d = repo(); write(d, 'f1.txt', 'changed\n'); write(d, 'new.txt', 'n')
  ok(await S.post('discard', { repo: d, files: ['f1.txt', 'new.txt'] }))
  assert.equal(readFileSync(join(d, 'f1.txt'), 'utf8'), 'v1\n'); assert.ok(!existsSync(join(d, 'new.txt')))
})
test('F03-H3 amend keeps the message with --no-edit and rewrites it when given', async () => {
  const d = repo(); write(d, 'g.txt', 'g'); sh(d, 'add', 'g.txt')
  ok(await S.post('commit', { repo: d, amend: true }))
  assert.equal(sh(d, 'log', '-1', '--format=%s'), 'c1')
  ok(await S.post('commit', { repo: d, amend: true, message: 'renamed', description: 'why' }))
  assert.equal(sh(d, 'log', '-1', '--format=%s|%b'), 'renamed|why')
})
test('F03-H4 one hunk can be staged and unstaged, the other stays', async () => {
  const d = repo({ commits: 0 })
  const body = Array.from({ length: 30 }, (_, i) => `line${i + 1}`).join('\n') + '\n'
  commit(d, 'big.txt', body, 'big')
  write(d, 'big.txt', body.replace('line2\n', 'LINE2\n').replace('line29\n', 'LINE29\n'))
  const diff = ok(await S.get('diff', { repo: d, file: 'big.txt' })).diff
  const [header, ...hunks] = diff.split(/^(?=@@ )/m)
  assert.equal(hunks.length, 2)
  ok(await S.post('stage/hunk', { repo: d, patch: header + hunks[0] }))
  assert.match(sh(d, 'diff', '--cached'), /\+LINE2\n/); assert.doesNotMatch(sh(d, 'diff', '--cached'), /LINE29/)
  ok(await S.post('stage/hunk', { repo: d, patch: header + hunks[0], reverse: true }))
  assert.equal(sh(d, 'diff', '--cached'), '')
})
test('F03-E1 stage/hunk rejects patches that are not diffs', async () => {
  const d = repo()
  assert.equal((await S.post('stage/hunk', { repo: d, patch: 'rm -rf /' })).status, 400)
})
test('F03-E2 diff of an untracked file, a commit file and a binary file', async () => {
  const d = repo(); write(d, 'u.txt', 'hello\n')
  assert.match(ok(await S.get('diff', { repo: d, file: 'u.txt', untracked: 'true' })).diff, /\+hello/)
  const sha = sh(d, 'rev-parse', 'HEAD')
  assert.match(ok(await S.get('diff', { repo: d, file: 'f1.txt', sha })).diff, /\+v1/)
  write(d, 'bin.dat', Buffer.from([0, 1, 2, 0])); sh(d, 'add', 'bin.dat')
  assert.match(ok(await S.get('diff', { repo: d, file: 'bin.dat', staged: 'true' })).diff, /Binary files/)
})

// ---- F04 remotes
test('F04-H1 first push sets upstream, fetch and fast-forward pull bring another clone up to date', async () => {
  const bare = tmp(); sh(bare, 'init', '-q', '--bare', '-b', 'main')
  const a = repo(); sh(a, 'remote', 'add', 'origin', bare)
  ok(await S.post('push', { repo: a }))
  assert.equal(sh(a, 'rev-parse', '--abbrev-ref', '@{u}'), 'origin/main')
  const b = join(tmp(), 'clone'); ok(await S.post('clone', { url: bare, dir: b }))
  sh(b, 'config', 'user.email', 't@t.t'); sh(b, 'config', 'user.name', 'B')
  commit(b, 'from-b.txt', 'b', 'from b'); sh(b, 'push', '-q')
  ok(await S.post('fetch', { repo: a }))
  ok(await S.post('pull', { repo: a, ff: true }))
  assert.equal(sh(a, 'log', '-1', '--format=%s'), 'from b')
})
test('F04-H2 checkout of a remote branch pulls into its existing local twin and creates it when missing', async () => {
  const bare = tmp(); sh(bare, 'init', '-q', '--bare', '-b', 'main')
  const a = repo(); sh(a, 'remote', 'add', 'origin', bare); ok(await S.post('push', { repo: a }))
  sh(a, 'switch', '-q', '-c', 'topic'); ok(await S.post('push', { repo: a, upstream: true })); sh(a, 'switch', '-q', 'main')
  const b = join(tmp(), 'clone'); ok(await S.post('clone', { url: bare, dir: b }))
  sh(b, 'config', 'user.email', 't@t.t'); sh(b, 'config', 'user.name', 'B')
  sh(b, 'switch', '-q', 'topic'); commit(b, 't.txt', 't', 'on topic'); sh(b, 'push', '-q')
  ok(await S.post('fetch', { repo: a }))
  ok(await S.post('checkout', { repo: a, ref: 'origin/topic', track: true })) // local topic exists: no "already exists" error
  assert.equal(sh(a, 'branch', '--show-current'), 'topic'); assert.equal(sh(a, 'log', '-1', '--format=%s'), 'on topic')
  sh(a, 'switch', '-q', 'main'); sh(a, 'branch', '-q', '-D', 'topic')
  ok(await S.post('checkout', { repo: a, ref: 'origin/topic', track: true })) // missing: created
  assert.equal(sh(a, 'branch', '--show-current'), 'topic')
})
test('F04-N1 push to an unreachable remote fails with git’s message, nothing hangs', async () => {
  const a = repo(); sh(a, 'remote', 'add', 'origin', join(tmp(), 'missing.git'))
  const r = await S.post('push', { repo: a })
  assert.equal(r.status, 400); assert.ok(r.json.error.length > 0)
})
test('F04-N2 a diverged pull with ff-only is refused', async () => {
  const bare = tmp(); sh(bare, 'init', '-q', '--bare', '-b', 'main')
  const a = repo(); sh(a, 'remote', 'add', 'origin', bare); sh(a, 'push', '-q', '-u', 'origin', 'main')
  const b = join(tmp(), 'b'); sh(tmp(), 'clone', '-q', bare, b); sh(b, 'config', 'user.email', 't@t'); sh(b, 'config', 'user.name', 'b')
  commit(b, 'b.txt', 'b', 'b'); sh(b, 'push', '-q'); commit(a, 'a.txt', 'a', 'a')
  assert.equal((await S.post('pull', { repo: a, ff: true })).status, 400)
})

// ---- F05 / F06 branches
test('F05-H1 branch from a sha, rename, safe delete; unmerged delete is refused', async () => {
  const d = repo({ commits: 3 }); const first = sh(d, 'rev-list', '--max-parents=0', 'HEAD')
  ok(await S.post('branch', { repo: d, name: 'old', from: first }))
  assert.equal(sh(d, 'rev-parse', 'HEAD'), first)
  ok(await S.post('checkout', { repo: d, ref: 'main' }))
  ok(await S.post('rename', { repo: d, from: 'old', to: 'older' }))
  ok(await S.post('delbranch', { repo: d, name: 'older' }))
  sh(d, 'switch', '-qc', 'wip'); commit(d, 'w.txt', 'w', 'w'); sh(d, 'switch', '-q', 'main')
  assert.equal((await S.post('delbranch', { repo: d, name: 'wip' })).status, 400)
})
test('F05-N1 duplicate branch name and dirty checkout conflicts are errors, not crashes', async () => {
  const d = repo(); assert.equal((await S.post('branch', { repo: d, name: 'main' })).status, 400)
  sh(d, 'switch', '-qc', 'x'); commit(d, 'f1.txt', 'x\n', 'x'); sh(d, 'switch', '-q', 'main'); write(d, 'f1.txt', 'dirty\n')
  assert.equal((await S.post('checkout', { repo: d, ref: 'x' })).status, 400)
})
test('F06-H1 ff merge, cherry-pick, revert and the three reset modes', async () => {
  const d = repo({ commits: 2 }); sh(d, 'switch', '-qc', 'f'); const c = commit(d, 'f.txt', 'f', 'feat'); sh(d, 'switch', '-q', 'main')
  ok(await S.post('merge', { repo: d, ref: 'f', ff: true })); assert.equal(sh(d, 'log', '-1', '--format=%s'), 'feat')
  ok(await S.post('revert', { repo: d, sha: c })); assert.match(sh(d, 'log', '-1', '--format=%s'), /^Revert/)
  sh(d, 'reset', '-q', '--hard', 'HEAD~2'); ok(await S.post('cherrypick', { repo: d, sha: c })); assert.equal(sh(d, 'log', '-1', '--format=%s'), 'feat')
  const prev = sh(d, 'rev-parse', 'HEAD~1')
  for (const mode of ['soft', 'mixed', 'hard']) { ok(await S.post('reset', { repo: d, sha: prev, mode })); sh(d, 'reset', '-q', '--hard', c) }
  assert.equal((await S.post('reset', { repo: d, sha: 'HEAD', mode: 'nuke' })).status, 400)
})
test('F06-H2 rebase onto main', async () => {
  const d = repo({ commits: 1 }); sh(d, 'switch', '-qc', 'rb'); commit(d, 'rb.txt', 'r', 'rb1'); sh(d, 'switch', '-q', 'main'); commit(d, 'm.txt', 'm', 'm1'); sh(d, 'switch', '-q', 'rb')
  const r = ok(await S.post('rebase', { repo: d, ref: 'main' })); assert.equal(r.stopped, undefined)
  assert.equal(sh(d, 'log', '--format=%s', '-2'), 'rb1\nm1')
})
test('F06-H3 tags: create, annotate, push to remote, delete remote and local', async () => {
  const bare = tmp(); sh(bare, 'init', '-q', '--bare', '-b', 'main'); const d = repo(); sh(d, 'remote', 'add', 'origin', bare)
  ok(await S.post('tag', { repo: d, name: 'v1', sha: 'HEAD' })); ok(await S.post('tag', { repo: d, name: 'v2', sha: 'HEAD', message: 'rel' }))
  assert.equal(sh(d, 'cat-file', '-t', 'v2'), 'tag')
  ok(await S.post('tag/push', { repo: d, name: 'v1' })); assert.equal(sh(bare, 'tag', '-l', 'v1'), 'v1')
  ok(await S.post('tag/delete-remote', { repo: d, name: 'v1' })); assert.equal(sh(bare, 'tag', '-l', 'v1'), '')
  ok(await S.post('deltag', { repo: d, name: 'v1' })); assert.equal(sh(d, 'tag', '-l', 'v1'), '')
})

// ---- F09 stash
test('F09-H1 stash includes untracked files; list, apply, pop and drop by index', async () => {
  const d = repo(); write(d, 'f1.txt', 'mod\n'); write(d, 'u.txt', 'u')
  ok(await S.post('stash', { repo: d })); assert.equal(sh(d, 'status', '--porcelain'), '')
  assert.equal(ok(await S.get('stashes', { repo: d })).length, 1)
  ok(await S.post('stash/apply', { repo: d, index: 0 })); assert.match(sh(d, 'status', '--porcelain'), /u\.txt/)
  sh(d, 'checkout', '--', '.'); sh(d, 'clean', '-fdq')
  ok(await S.post('stash/pop', { repo: d, index: 0 })); assert.equal(ok(await S.get('stashes', { repo: d })).length, 0)
  ok(await S.post('stash', { repo: d })); ok(await S.post('stash/drop', { repo: d, index: 0 }))
  assert.equal((await S.post('stash/drop', { repo: d, index: '0; rm' })).status, 400)
})
test('F09-N1 a stash is drawn only as a flagged ghost row, never as a normal commit', async () => {
  const d = repo(); write(d, 'f1.txt', 'mod\n'); ok(await S.post('stash', { repo: d }))
  const rows = ok(await S.get('log', { repo: d })).filter(c => /WIP on|On main/.test(c.subject))
  assert.equal(rows.length, 1); assert.equal(rows[0].stash, true)
  assert.ok(!ok(await S.get('refs', { repo: d })).some(r => /stash/.test(r.name)))
})

// ---- F10 clone
test('F10-H1 clone a local bare repo, then the destination is a repo; cloning to an existing folder fails', async () => {
  const bare = tmp(); sh(bare, 'init', '-q', '--bare', '-b', 'main'); const src = repo(); sh(src, 'remote', 'add', 'origin', bare); sh(src, 'push', '-q', 'origin', 'main')
  const dest = join(tmp(), 'c'); assert.equal(ok(await S.post('clone', { url: bare, dir: dest })).path, dest)
  assert.ok(existsSync(join(dest, '.git')))
  assert.equal((await S.post('clone', { url: bare, dir: dest })).status, 400)
})

// ---- F11 hosting (no network in tests)
test('F11-N1 a repo with no GitHub remote returns a readable error for issues and PRs', async () => {
  const d = repo()
  for (const p of ['issues', 'prs']) { const r = await S.get(p, { repo: d }); assert.equal(r.status, 400); assert.ok(r.json.error) }
})

// ---- extras
test('X-1 blame, history and search', async () => {
  const d = repo({ commits: 0 }); commit(d, 'a.txt', 'one\ntwo\n', 'first line'); commit(d, 'a.txt', 'one\nTWO\n', 'change two')
  const b = ok(await S.get('blame', { repo: d, file: 'a.txt' })).rows
  assert.equal(b.length, 2); assert.equal(b[1].summary, 'change two')
  assert.equal(ok(await S.get('history', { repo: d, file: 'a.txt' })).length, 2)
  assert.equal(ok(await S.get('search', { repo: d, q: 'change' }))[0].subject, 'change two')
  assert.equal(ok(await S.get('search', { repo: d, q: 'Tester' })).length, 2)
  assert.equal(ok(await S.get('search', { repo: d, q: sh(d, 'rev-parse', '--short', 'HEAD') }))[0].subject, 'change two')
  assert.equal((await S.get('search', { repo: d, q: '' })).status, 400)
})
test('X-2 worktrees list/add/remove and an empty submodule list', async () => {
  const d = repo({ commits: 2 }); const wt = join(tmp(), 'wt')
  ok(await S.post('worktree/add', { repo: d, path: wt, create: 'side' }))
  assert.equal(ok(await S.get('worktrees', { repo: d })).length, 2)
  ok(await S.post('worktree/remove', { repo: d, path: wt }))
  assert.deepEqual(ok(await S.get('submodules', { repo: d })), [])
})
