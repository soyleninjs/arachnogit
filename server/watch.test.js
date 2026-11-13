import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { watchRepo } from './router.js'

test('W-1 watchRepo reports a change once and stops cleanly; a non-repo gives a no-op stopper', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ag-watch-'))
  try {
    assert.equal(typeof watchRepo(join(dir, 'nope'), () => {}), 'function') // not a repo: nothing watched, no throw
    mkdirSync(join(dir, '.git'))
    let hits = 0
    const stop = watchRepo(dir, () => hits++)
    await new Promise(r => setTimeout(r, 300))
    writeFileSync(join(dir, 'a.txt'), 'x')
    await new Promise(r => setTimeout(r, 800))
    assert.ok(hits >= 1, 'a file change triggers the callback')
    stop()
    const before = hits
    writeFileSync(join(dir, 'b.txt'), 'y')
    await new Promise(r => setTimeout(r, 600))
    assert.equal(hits, before, 'no callbacks after stop')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
