import test from 'node:test'
import assert from 'node:assert/strict'
import { layout } from './layout.js'

const c = (sha, ...parents) => ({ sha, parents })

test('linear history stays in lane 0 with one color', () => {
  const rows = layout([c('c', 'b'), c('b', 'a'), c('a')])
  assert.deepEqual(rows.map(r => r.lane), [0, 0, 0])
  assert.equal(new Set(rows.map(r => r.color)).size, 1)
})

test('branch + merge: feature gets its own lane and color, then converges', () => {
  // m merges f into main; f and b both descend from a
  const rows = layout([c('m', 'b', 'f'), c('f', 'a'), c('b', 'a'), c('a')])
  assert.deepEqual(rows.map(r => r.lane), [0, 1, 0, 0])
  assert.notEqual(rows[0].color, rows[1].color)
  // at 'a' the feature lane (1) curves into lane 0
  assert.ok(rows[3].incoming.some(s => s.from === 1 && s.to === 0 && s.color === rows[1].color))
  // the merge-in lane starts at the merge commit's lane
  assert.ok(rows[1].incoming.some(s => s.from === 0 && s.to === 1))
})

test('two branch tips get different lanes and colors', () => {
  const rows = layout([c('x', 'a'), c('y', 'a'), c('a')])
  assert.deepEqual(rows.map(r => r.lane), [0, 1, 0])
  assert.notEqual(rows[0].color, rows[1].color)
})

test('octopus merge opens one lane per extra parent', () => {
  const rows = layout([c('m', 'a', 'b', 'd'), c('a'), c('b'), c('d')])
  assert.deepEqual(rows.map(r => r.lane), [0, 0, 1, 2])
})
