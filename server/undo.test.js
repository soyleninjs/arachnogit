import test from 'node:test'
import assert from 'node:assert/strict'
import { commit, conflictRepo, repo, sh, startServer, write } from './_util.js'

const S = await startServer()
test.after(() => S.close())
const ok = r => { assert.equal(r.status, 200, r.text); return r.json }
const state = d => S.get('undo/state', { repo: d }).then(r => r.json)

test('U-1 nothing to undo in a fresh repo; undo/redo of a commit', async () => {
  const d = repo({ commits: 1 }); assert.equal((await state(d)).undo, null)
  commit(d, 'a.txt', 'a', 'second'); assert.match((await state(d)).undo, /commit/)
  ok(await S.post('undo', { repo: d })); assert.equal(sh(d, 'log', '-1', '--format=%s'), 'c1')
  assert.ok((await state(d)).redo)
  ok(await S.post('redo', { repo: d })); assert.equal(sh(d, 'log', '-1', '--format=%s'), 'second')
  assert.equal((await state(d)).redo, null)
})

test('U-2 undo and redo of a checkout', async () => {
  const d = repo({ commits: 2 }); sh(d, 'branch', 'other'); sh(d, 'switch', '-q', 'other')
  ok(await S.post('undo', { repo: d })); assert.equal(sh(d, 'branch', '--show-current'), 'main')
  ok(await S.post('redo', { repo: d })); assert.equal(sh(d, 'branch', '--show-current'), 'other')
})

test('U-3 a new action invalidates redo', async () => {
  const d = repo({ commits: 2 }); commit(d, 'a.txt', 'a', 'third')
  ok(await S.post('undo', { repo: d })); commit(d, 'b.txt', 'b', 'other')
  assert.equal((await state(d)).redo, null); assert.equal((await S.post('redo', { repo: d })).status, 400)
})

test('U-4 undo never discards uncommitted edits it would overwrite', async () => {
  const d = repo({ commits: 1 }); commit(d, 'f1.txt', 'changed\n', 'edit'); write(d, 'f1.txt', 'my local edit\n')
  const r = await S.post('undo', { repo: d })
  assert.equal(r.status, 400); assert.equal(sh(d, 'show', 'HEAD:f1.txt'), 'changed')
})

test('U-5 undo is blocked while an operation is in progress', async () => {
  const d = conflictRepo(); ok(await S.post('merge', { repo: d, ref: 'feature' }))
  assert.equal((await state(d)).undo, null); assert.equal((await S.post('undo', { repo: d })).status, 400)
})

test('U-6 a finished rebase is undone in one step', async () => {
  const d = repo({ commits: 1 }); sh(d, 'switch', '-qc', 'rb'); commit(d, 'r1.txt', '1', 'rb1'); commit(d, 'r2.txt', '2', 'rb2')
  const orig = sh(d, 'rev-parse', 'HEAD'); sh(d, 'switch', '-q', 'main'); commit(d, 'm.txt', 'm', 'm1'); sh(d, 'switch', '-q', 'rb')
  ok(await S.post('rebase', { repo: d, ref: 'main' })); assert.notEqual(sh(d, 'rev-parse', 'HEAD'), orig)
  ok(await S.post('undo', { repo: d })); assert.equal(sh(d, 'rev-parse', 'HEAD'), orig)
})

test('U-7 Undo steps back through history: a second Undo does not toggle back, and Redo after two undos returns to the middle', async () => {
  const d = repo({ commits: 1 }); commit(d, 'a.txt', 'a\n', 'two'); commit(d, 'b.txt', 'b\n', 'three')
  ok(await S.post('undo', { repo: d })); assert.equal(sh(d, 'log', '-1', '--format=%s'), 'two')
  ok(await S.post('undo', { repo: d })); assert.equal(sh(d, 'log', '-1', '--format=%s'), 'c1') // before the fix this went back to "three"
  ok(await S.post('redo', { repo: d })); assert.equal(sh(d, 'log', '-1', '--format=%s'), 'two')
  assert.match((await state(d)).undo, /commit/); ok(await S.post('undo', { repo: d })); assert.equal(sh(d, 'log', '-1', '--format=%s'), 'c1') // and undoing again still moves back
})

test('U-8 the same for checkouts: undoing two switches lands on the original branch, not back on the last one', async () => {
  const d = repo({ commits: 2 }); sh(d, 'branch', 'one'); sh(d, 'branch', 'two')
  sh(d, 'switch', '-q', 'one'); sh(d, 'switch', '-q', 'two')
  ok(await S.post('undo', { repo: d })); assert.equal(sh(d, 'branch', '--show-current'), 'one')
  ok(await S.post('undo', { repo: d })); assert.equal(sh(d, 'branch', '--show-current'), 'main')
})
