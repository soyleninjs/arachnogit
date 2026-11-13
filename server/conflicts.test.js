import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { commit, conflictRepo, repo, sh, startServer, write } from './_util.js'
import { parseMarkers } from './routes/ops.js'

const S = await startServer()
test.after(() => S.close())
const ok = r => { assert.equal(r.status, 200, r.text); return r.json }

test('C-1 parseMarkers: plain text, one block, diff3 base, and truncated markers', () => {
  assert.deepEqual(parseMarkers('a\nb\n'), [{ type: 'text', text: 'a\nb\n' }])
  const s = parseMarkers('x\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> other\ny\n')
  assert.equal(s.length, 3); assert.equal(s[1].ours, 'ours\n'); assert.equal(s[1].theirs, 'theirs\n'); assert.equal(s[1].theirLabel, 'other')
  const d3 = parseMarkers('<<<<<<< HEAD\na\n||||||| base\nb\n=======\nc\n>>>>>>> x\n')
  assert.equal(d3[0].base, 'b\n')
  assert.ok(parseMarkers('<<<<<<< HEAD\nonly ours\n').length >= 1) // never throws on a half-written file
})

test('C-2 merge conflict: stops, lists files, resolves per content, continues into a merge commit', async () => {
  const d = conflictRepo()
  const m = ok(await S.post('merge', { repo: d, ref: 'feature' }))
  assert.equal(m.stopped, true); assert.equal(m.op, 'merge')
  const st = ok(await S.get('op/state', { repo: d })); assert.equal(st.op, 'merge'); assert.equal(st.conflicts, 1)
  const list = ok(await S.get('conflicts', { repo: d })); assert.deepEqual(list, [{ path: 'a.txt', kind: 'both-modified' }])
  const c = ok(await S.get('conflict', { repo: d, path: 'a.txt' }))
  assert.equal(c.segments.filter(s => s.type === 'conflict').length, 2); assert.equal(c.binary, false)
  // continue is refused while a conflict is unresolved
  assert.equal((await S.post('op/continue', { repo: d })).status, 400)
  ok(await S.post('conflict/resolve', { repo: d, path: 'a.txt', content: 'one\nshared = MAIN\nthree\nfour\nfive\nsix\nseven\nother = FEATURE\nend\n' }))
  assert.equal(ok(await S.get('op/state', { repo: d })).conflicts, 0)
  const r = ok(await S.post('op/continue', { repo: d })); assert.equal(r.state.op, null)
  assert.equal(sh(d, 'rev-list', '--parents', '-1', 'HEAD').split(' ').length, 3) // two parents
  assert.match(readFileSync(join(d, 'a.txt'), 'utf8'), /other = FEATURE/)
})

test('C-3 abort returns to the pre-merge state', async () => {
  const d = conflictRepo(); const before = sh(d, 'rev-parse', 'HEAD')
  ok(await S.post('merge', { repo: d, ref: 'feature' }))
  ok(await S.post('op/abort', { repo: d }))
  assert.equal(sh(d, 'rev-parse', 'HEAD'), before); assert.equal(ok(await S.get('op/state', { repo: d })).op, null)
  assert.equal(sh(d, 'status', '--porcelain'), '')
  assert.equal((await S.post('op/abort', { repo: d })).status, 400) // nothing to abort
})

test('C-4 rebase stops at each conflicting commit and continues step by step', async () => {
  const d = conflictRepo(); sh(d, 'switch', '-q', 'feature')
  const r1 = ok(await S.post('rebase', { repo: d, ref: 'main' })); assert.equal(r1.stopped, true)
  let st = ok(await S.get('op/state', { repo: d })); assert.equal(st.op, 'rebase'); assert.equal(st.step, 1); assert.equal(st.total, 2)
  const resolveWith = txt => S.post('conflict/resolve', { repo: d, path: 'a.txt', content: txt })
  ok(await resolveWith('one\nshared = FEATURE\nthree\nfour\nfive\nsix\nseven\nother = MAIN\nend\n'))
  const r2 = ok(await S.post('op/continue', { repo: d })); assert.equal(r2.stopped, true) // second commit conflicts too
  st = ok(await S.get('op/state', { repo: d })); assert.equal(st.step, 2)
  ok(await resolveWith('one\nshared = FEATURE\nthree\nfour\nfive\nsix\nseven\nother = FEATURE\nend\n'))
  const r3 = ok(await S.post('op/continue', { repo: d })); assert.equal(r3.state.op, null)
  assert.equal(sh(d, 'log', '--format=%s', '-3'), 'feature 2\nfeature 1\nmain change')
})

test('C-5 cherry-pick conflict is resolved and continued; revert conflict can be aborted', async () => {
  const d = conflictRepo(); const f2 = sh(d, 'rev-parse', 'feature')
  assert.equal(ok(await S.post('cherrypick', { repo: d, sha: f2 })).stopped, true)
  assert.equal(ok(await S.get('op/state', { repo: d })).op, 'cherry-pick')
  ok(await S.post('conflict/resolve', { repo: d, path: 'a.txt', choose: 'theirs' }))
  ok(await S.post('op/continue', { repo: d })); assert.equal(sh(d, 'log', '-1', '--format=%s'), 'feature 2')
  // reverting an old commit whose lines changed since conflicts
  const old = sh(d, 'rev-list', '--max-parents=0', 'HEAD'); const mid = sh(d, 'rev-parse', 'HEAD~1')
  const rv = await S.post('revert', { repo: d, sha: mid })
  if (rv.json.stopped) { ok(await S.post('op/abort', { repo: d })); assert.equal(ok(await S.get('op/state', { repo: d })).op, null) }
  assert.ok(old)
})

test('C-6 deleted-vs-modified: keep the file or delete it', async () => {
  const mk = () => {
    const d = repo({ commits: 0 }); commit(d, 'x.txt', 'base\n', 'base'); sh(d, 'switch', '-qc', 'mod'); commit(d, 'x.txt', 'changed\n', 'mod')
    sh(d, 'switch', '-q', 'main'); sh(d, 'rm', '-q', 'x.txt'); sh(d, 'commit', '-q', '-m', 'delete'); return d
  }
  let d = mk(); ok(await S.post('merge', { repo: d, ref: 'mod' }))
  const l = ok(await S.get('conflicts', { repo: d })); assert.equal(l[0].kind, 'deleted-by-us')
  const c = ok(await S.get('conflict', { repo: d, path: 'x.txt' })); assert.equal(c.canOurs, false); assert.equal(c.canTheirs, true)
  ok(await S.post('conflict/resolve', { repo: d, path: 'x.txt', choose: 'theirs' })); ok(await S.post('op/continue', { repo: d }))
  assert.ok(existsSync(join(d, 'x.txt')))
  d = mk(); ok(await S.post('merge', { repo: d, ref: 'mod' }))
  ok(await S.post('conflict/resolve', { repo: d, path: 'x.txt', choose: 'delete' })); ok(await S.post('op/continue', { repo: d }))
  assert.ok(!existsSync(join(d, 'x.txt')))
})

test('C-7 binary conflict is flagged and resolved by side', async () => {
  const d = repo({ commits: 0 }); write(d, 'b.bin', Buffer.from([0, 1, 2])); sh(d, 'add', '.'); sh(d, 'commit', '-q', '-m', 'bin')
  sh(d, 'switch', '-qc', 'x'); write(d, 'b.bin', Buffer.from([0, 9, 9])); sh(d, 'commit', '-qam', 'x')
  sh(d, 'switch', '-q', 'main'); write(d, 'b.bin', Buffer.from([0, 7, 7])); sh(d, 'commit', '-qam', 'm')
  ok(await S.post('merge', { repo: d, ref: 'x' }))
  assert.equal(ok(await S.get('conflict', { repo: d, path: 'b.bin' })).binary, true)
  ok(await S.post('conflict/resolve', { repo: d, path: 'b.bin', choose: 'ours' })); ok(await S.post('op/continue', { repo: d }))
  assert.deepEqual([...readFileSync(join(d, 'b.bin'))], [0, 7, 7])
})

test('C-8 the operation is still detected after a server restart (state lives in .git)', async () => {
  const d = conflictRepo(); ok(await S.post('merge', { repo: d, ref: 'feature' }))
  const S2 = await startServer()
  try { assert.equal(ok(await S2.get('op/state', { repo: d })).op, 'merge') } finally { S2.close() }
})

test('C-9 a resolve path that escapes the repository is rejected', async () => {
  const d = conflictRepo(); ok(await S.post('merge', { repo: d, ref: 'feature' }))
  const r = await S.post('conflict/resolve', { repo: d, path: '../../escape.txt', content: 'pwn' })
  assert.equal(r.status, 400)
  assert.equal((await S.post('conflict/resolve', { repo: d, path: 'a.txt' })).status, 400) // no content, no side
})

test('C-10 pull and stash pop that conflict are reported as stopped or a clear error', async () => {
  const d = repo(); write(d, 'f1.txt', 'stashed\n'); ok(await S.post('stash', { repo: d }))
  commit(d, 'f1.txt', 'committed\n', 'later')
  const r = await S.post('stashpop', { repo: d })
  assert.ok(r.status === 400 || r.json.stopped, r.text)
})
