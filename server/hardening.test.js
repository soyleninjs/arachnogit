// Regression tests for the findings of the final security review (hostile repos, local web pages, odd file names).
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { commit, repo, sh, startServer, tmp, write } from './_util.js'

const S = await startServer()
test.after(() => { S.close() })
const ok = r => { assert.equal(r.status, 200, r.text); return r.json }

test('H-1 a file named like a glob is that file: discard and stage never touch its neighbours', async () => {
  const d = repo({ commits: 1 }); write(d, '*', 'star\n'); sh(d, 'add', '--', '*'); sh(d, 'commit', '-q', '-m', 'star')
  write(d, '*', 'star edited\n'); write(d, 'f1.txt', 'other edit\n'); write(d, 'new1.txt', 'u1\n'); write(d, 'new2.txt', 'u2\n')
  ok(await S.post('stage', { repo: d, files: ['*'] }))
  assert.equal(sh(d, 'diff', '--cached', '--name-only'), '*') // only the star file was staged
  ok(await S.post('unstage', { repo: d, files: ['*'] }))
  ok(await S.post('discard', { repo: d, files: ['*'] }))
  assert.equal(readFileSync(join(d, '*'), 'utf8'), 'star\n'); assert.equal(readFileSync(join(d, 'f1.txt'), 'utf8'), 'other edit\n') // f1.txt kept
  assert.ok(existsSync(join(d, 'new1.txt')) && existsSync(join(d, 'new2.txt')))
})

test('H-2 a symlink cannot be used to read or overwrite files outside the repository', async () => {
  const d = repo({ commits: 1 }), outside = join(tmp(), 'outside.txt'); writeFileSync(outside, 'secret\n')
  symlinkSync(outside, join(d, 'link.md')); mkdirSync(join(d, 'sub'))
  symlinkSync(tmp(), join(d, 'sub', 'dirlink'))
  for (const path of ['link.md', 'sub/dirlink/new.txt']) {
    assert.equal((await S.get('file', { repo: d, path })).status, 400, path)
    assert.equal((await S.post('file', { repo: d, path, content: 'pwned' })).status, 400, path)
  }
  assert.equal(readFileSync(outside, 'utf8'), 'secret\n')
  ok(await S.post('file', { repo: d, path: 'sub/inside.txt', content: 'fine\n' })) // a normal new file still works
  assert.equal(ok(await S.get('file', { repo: d, path: 'sub/inside.txt' })).content, 'fine\n')
})

test('H-3 the untracked diff reads only files inside the repository', async () => {
  const d = repo({ commits: 1 }); write(d, 'u.txt', 'hello\n')
  assert.match(ok(await S.get('diff', { repo: d, file: 'u.txt', untracked: 'true' })).diff, /\+hello/)
  for (const file of ['/etc/hosts', '../../../etc/hosts']) assert.equal((await S.get('diff', { repo: d, file, untracked: 'true' })).status, 400, file)
})

test('H-4 a tampered journal in .git is ignored: no deletes outside the trash, no crash', async () => {
  const d = repo({ commits: 1 }), head = sh(d, 'rev-parse', 'HEAD'), victim = join(d, '.git', 'victim-dir')
  mkdirSync(victim); writeFileSync(join(victim, 'keep.txt'), 'x')
  writeFileSync(join(d, '.git', 'arachnogit-journal.json'), JSON.stringify({ undo: [{ kind: 'discard', head, label: 'evil', stamp: '../victim-dir', paths: [], missing: [], after: {} }, { nonsense: true }], redo: 5 }))
  assert.equal(ok(await S.get('undo/state', { repo: d })).undo, null)
  assert.equal((await S.post('undo', { repo: d })).status, 400) // nothing to undo, and nothing deleted
  assert.ok(existsSync(join(victim, 'keep.txt')))
  writeFileSync(join(d, '.git', 'arachnogit-journal.json'), '{"redo":[]}') // missing keys: treated as empty
  assert.equal(ok(await S.get('undo/state', { repo: d })).undo, null)
})

test('H-5 commit messages that start with a dash are plain text; file names that start with a dash can be diffed', async () => {
  const d = repo({ commits: 1 }); write(d, '-x.txt', 'dash\n'); sh(d, 'add', '--', '-x.txt')
  assert.match(ok(await S.get('diff', { repo: d, file: '-x.txt', staged: 'true' })).diff, /\+dash/)
  ok(await S.post('commit', { repo: d, message: '- fix typo' })); assert.equal(sh(d, 'log', '-1', '--format=%s'), '- fix typo')
  assert.equal((await S.post('commit', { repo: d, message: '   ' })).status, 400)
})

test('H-6 a rejected push is reported, never retried against origin with a new upstream', async () => {
  const origin = join(tmp(), 'origin.git'), fork = join(tmp(), 'fork.git'), d = repo({ commits: 1 })
  sh(d, 'init', '-q', '--bare', origin); sh(d, 'init', '-q', '--bare', fork)
  writeFileSync(join(fork, 'hooks', 'pre-receive'), '#!/bin/sh\necho "rejected by fork" >&2\nexit 1\n'); chmodSync(join(fork, 'hooks', 'pre-receive'), 0o755)
  sh(d, 'remote', 'add', 'origin', origin); sh(d, 'remote', 'add', 'fork', fork)
  sh(d, 'config', 'branch.main.remote', 'fork'); sh(d, 'config', 'branch.main.merge', 'refs/heads/main'); sh(d, 'config', 'push.default', 'upstream')
  const r = await S.post('push', { repo: d }); assert.equal(r.status, 400); assert.match(r.json.error, /rejected by fork/)
  assert.equal(sh(d, 'config', 'branch.main.remote'), 'fork') // upstream untouched
  assert.equal(sh(origin, 'branch', '--list'), '') // and nothing reached origin
  const e = repo({ commits: 1 }); sh(e, 'remote', 'add', 'origin', origin)
  ok(await S.post('push', { repo: e })); assert.equal(sh(e, 'config', 'branch.main.remote'), 'origin') // first push of a branch still sets the upstream
})

test('H-7 an unreadable settings.json is kept as .corrupt instead of silently vanishing', async () => {
  const home = process.env.ARACHNOGIT_HOME, f = join(home, 'settings.json')
  ok(await S.call('PUT', '/api/settings', { repos: ['/keep/me'] }))
  writeFileSync(f, '{ "repos": ["/keep/me", ') // cut off
  assert.deepEqual(ok(await S.get('settings')).repos, [])
  assert.match(readFileSync(f + '.corrupt', 'utf8'), /keep\/me/)
  ok(await S.call('PUT', '/api/settings', { repos: [] }))
})

test('H-9 fwd turns Windows separators into slashes and leaves other values alone', async () => {
  const { fwd } = await import('./git.js')
  assert.equal(fwd('C:\\Users\\a\\repo'), 'C:/Users/a/repo')
  assert.equal(fwd('/home/a'), '/home/a')
  assert.equal(fwd(undefined), undefined)
})
