import test from 'node:test'
import assert from 'node:assert/strict'
import { repo, sh, startServer } from './_util.js'

const S = await startServer()
test.after(() => S.close())
const ok = r => { assert.equal(r.status, 200, r.text); return r.json }
const subjects = d => sh(d, 'log', '--format=%s', '--reverse').split('\n')

test('R-1 plan lists the commits above base, oldest first', async () => {
  const d = repo({ commits: 4 })
  const plan = ok(await S.get('rebase/plan', { repo: d, base: 'HEAD~3' }))
  assert.deepEqual(plan.map(c => c.subject), ['c2', 'c3', 'c4'])
})

test('R-2 reorder, drop, squash and reword in one run', async () => {
  const d = repo({ commits: 5 })
  const [c2, c3, c4, c5] = ok(await S.get('rebase/plan', { repo: d, base: 'HEAD~4' })).map(c => c.sha)
  ok(await S.post('rebase/interactive', { repo: d, base: 'HEAD~4', todo: [
    { action: 'pick', sha: c3 }, { action: 'squash', sha: c2 }, { action: 'drop', sha: c4 }, { action: 'reword', sha: c5, message: 'five renamed' },
  ] }))
  const s = subjects(d)
  assert.equal(s.length, 3); assert.equal(s[2], 'five renamed'); assert.ok(s[1].startsWith('c3'))
  assert.equal(sh(d, 'status', '--porcelain'), '')
})

test('R-3 bad input is refused before touching the repo', async () => {
  const d = repo({ commits: 3 }), head = sh(d, 'rev-parse', 'HEAD')
  const sha = ok(await S.get('rebase/plan', { repo: d, base: 'HEAD~1' }))[0].sha
  assert.equal((await S.post('rebase/interactive', { repo: d, base: 'HEAD~1', todo: [{ action: 'exec', sha }] })).status, 400)
  assert.equal((await S.post('rebase/interactive', { repo: d, base: 'HEAD~1', todo: [{ action: 'reword', sha, message: ' ' }] })).status, 400)
  assert.equal((await S.post('rebase/interactive', { repo: d, base: '--root', todo: [{ action: 'pick', sha }] })).status, 400)
  assert.equal(sh(d, 'rev-parse', 'HEAD'), head)
})
