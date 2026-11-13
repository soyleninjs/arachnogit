import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { repo, startServer } from './_util.js'

const S = await startServer()

test('S-4 option-looking arguments are rejected everywhere they are used as refs or paths', async () => {
  const d = repo()
  const cases = [['checkout', { ref: '--detach' }], ['merge', { ref: '--abort' }], ['reset', { sha: '--hard', mode: 'soft' }], ['tag', { name: '-d', sha: 'HEAD' }],
    ['rename', { from: 'main', to: '-D' }], ['cherrypick', { sha: '--continue' }], ['branch', { name: '--orphan' }], ['tag/push', { name: '--all' }]]
  for (const [p, b] of cases) assert.equal((await S.post(p, { repo: d, ...b })).status, 400, p)
  await S.get('diff', { repo: d, file: '--output=/tmp/gs-pwn' }) // after `--` it is only a file name: it must not act as git's --output
  assert.ok(!existsSync('/tmp/gs-pwn'))
  assert.equal((await S.get('commitinfo', { repo: d, sha: '--output=/tmp/gs-pwn' })).status, 400)
  assert.equal((await S.post('clone', { url: '--upload-pack=touch /tmp/gs-pwn', dir: join(tmpdir(), 'x') })).status, 400)
})
test('S-6 unknown API routes are refused', async () => {
  const r = await S.call('GET', '/api/nope'); assert.equal(r.status, 404); assert.ok(r.json.error)
})
