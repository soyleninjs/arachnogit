import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { commit, repo, sh, startServer, write } from './_util.js'

const S = await startServer()
test.after(() => S.close())
const ok = r => { assert.equal(r.status, 200, r.text); return r.json }
const state = d => S.get('undo/state', { repo: d }).then(r => r.json)
const staged = d => sh(d, 'diff', '--cached', '--name-only')

test('J-1 stage and unstage are undone and redone, with readable labels', async () => {
  const d = repo({ commits: 1 }); write(d, 'f1.txt', 'edit\n'); write(d, 'n.txt', 'new\n')
  ok(await S.post('stage', { repo: d, files: ['f1.txt', 'n.txt'] }))
  assert.match((await state(d)).undo, /Preparar 2 archivos/)
  ok(await S.post('undo', { repo: d })); assert.equal(staged(d), '')
  assert.match((await state(d)).redo, /Preparar 2 archivos/)
  ok(await S.post('redo', { repo: d })); assert.deepEqual(staged(d).split('\n').sort(), ['f1.txt', 'n.txt'])
  ok(await S.post('unstage', { repo: d, files: ['n.txt'] })); assert.equal(staged(d), 'f1.txt')
  ok(await S.post('undo', { repo: d })); assert.deepEqual(staged(d).split('\n').sort(), ['f1.txt', 'n.txt'])
})

test('J-2 undo of a discard brings back tracked edits and untracked files; redo discards again', async () => {
  const d = repo({ commits: 1 }); write(d, 'f1.txt', 'precious\n'); write(d, 'new.txt', 'untracked\n')
  ok(await S.post('discard', { repo: d, files: ['f1.txt', 'new.txt'] })); assert.equal(sh(d, 'status', '--porcelain'), '')
  assert.match((await state(d)).undo, /Descartar cambios/)
  ok(await S.post('undo', { repo: d }))
  assert.equal(readFileSync(join(d, 'f1.txt'), 'utf8'), 'precious\n'); assert.equal(readFileSync(join(d, 'new.txt'), 'utf8'), 'untracked\n')
  ok(await S.post('redo', { repo: d })); assert.equal(sh(d, 'status', '--porcelain'), ''); assert.ok(!existsSync(join(d, 'new.txt')))
  ok(await S.post('undo', { repo: d })); assert.equal(readFileSync(join(d, 'f1.txt'), 'utf8'), 'precious\n') // the second undo works too
})

test('J-3 undoing a discard refuses when the file changed afterwards, and a file that was deleted comes back deleted', async () => {
  const d = repo({ commits: 2 }); write(d, 'f1.txt', 'edit\n')
  ok(await S.post('discard', { repo: d, files: ['f1.txt'] })); write(d, 'f1.txt', 'newer work\n')
  const r = await S.post('undo', { repo: d }); assert.equal(r.status, 400); assert.match(r.json.error, /cambiaron/)
  assert.equal(readFileSync(join(d, 'f1.txt'), 'utf8'), 'newer work\n')
  const e = repo({ commits: 2 }); (await import('node:fs')).rmSync(join(e, 'f2.txt'))
  ok(await S.post('discard', { repo: e, files: ['f2.txt'] })); assert.ok(existsSync(join(e, 'f2.txt')))
  ok(await S.post('undo', { repo: e })); assert.ok(!existsSync(join(e, 'f2.txt')))
})

test('J-4 hunks: staging a hunk is undoable; discarding a hunk is undoable but not redoable', async () => {
  const d = repo({ commits: 1 }); write(d, 'f1.txt', 'one hunk\n')
  const patch = ok(await S.get('diff', { repo: d, file: 'f1.txt' })).diff
  ok(await S.post('stage/hunk', { repo: d, patch })); assert.equal(staged(d), 'f1.txt')
  ok(await S.post('undo', { repo: d })); assert.equal(staged(d), '')
  ok(await S.post('stage/hunk', { repo: d, patch, reverse: true, worktree: true })); assert.equal(sh(d, 'status', '--porcelain'), '')
  ok(await S.post('undo', { repo: d })); assert.equal(readFileSync(join(d, 'f1.txt'), 'utf8'), 'one hunk\n')
  assert.equal((await state(d)).redo, null)
})

test('J-5 after a commit the commit is undone first; HEAD moving drops older staging entries; a new action clears every redo', async () => {
  const d = repo({ commits: 1 }); write(d, 'a.txt', 'a\n')
  ok(await S.post('stage', { repo: d, files: ['a.txt'] })); sh(d, 'commit', '-q', '-m', 'add a')
  assert.match((await state(d)).undo, /commit/) // the reflog entry, not the stale staging entry
  ok(await S.post('undo', { repo: d })); assert.equal(sh(d, 'log', '-1', '--format=%s'), 'c1')
  assert.ok((await state(d)).redo) // the undone commit can be redone: it is the reflog's redo, not a resurfaced staging entry
  ok(await S.post('redo', { repo: d })); assert.equal(sh(d, 'log', '-1', '--format=%s'), 'add a')
  write(d, 'b.txt', 'b\n'); ok(await S.post('stage', { repo: d, files: ['b.txt'] }))
  ok(await S.post('undo', { repo: d })); assert.ok((await state(d)).redo)
  write(d, 'c.txt', 'c\n'); ok(await S.post('stage', { repo: d, files: ['c.txt'] })) // a new action
  assert.equal((await state(d)).redo, null)
})

test('J-6 nothing to undo in a clean repo keeps the old behaviour (no journal entries)', async () => {
  const d = repo({ commits: 1 }); assert.equal((await state(d)).undo, null)
  ok(await S.post('stage', { repo: d, files: ['f1.txt'] })) // nothing changed: no entry
  assert.equal((await state(d)).undo, null)
})
