import test from 'node:test'
import assert from 'node:assert/strict'
import { ACTIONS, eventCombo, format, problem, resolve, reverse, sanitize } from './shortcuts.js'

const ev = (o = {}) => ({ key: '', code: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...o })

test('S-1 eventCombo normalizes modifiers, ignores bare modifiers, and reads letters by position (Alt+letter on macOS)', () => {
  assert.equal(eventCombo(ev({ key: 'f', code: 'KeyF', metaKey: true, shiftKey: true })), 'mod+shift+f')
  assert.equal(eventCombo(ev({ key: 'F', code: 'KeyF', ctrlKey: true, shiftKey: true })), 'mod+shift+f')
  assert.equal(eventCombo(ev({ key: 'ø', code: 'KeyO', altKey: true })), 'alt+o') // the symbol Alt produces is not the key
  assert.equal(eventCombo(ev({ key: ',', code: 'Comma', ctrlKey: true })), 'mod+,')
  assert.equal(eventCombo(ev({ key: '!', code: 'Digit1', metaKey: true, shiftKey: true })), 'mod+shift+1')
  assert.equal(eventCombo(ev({ key: 'Meta', code: 'MetaLeft', metaKey: true })), null)
  assert.equal(eventCombo(ev({ key: 'Shift', code: 'ShiftLeft', shiftKey: true })), null)
})

test('S-2 resolve: defaults, overrides, disabled (empty), garbage ignored; defaults are unique and valid', () => {
  const d = resolve({})
  assert.equal(d.fetch, 'mod+shift+f'); assert.equal(Object.keys(d).length, ACTIONS.length)
  assert.equal(new Set(Object.values(d)).size, ACTIONS.length) // no two actions share a default
  assert.ok(ACTIONS.every(a => problem(a.def, a.id, reverse(d)) === null), 'every default passes its own validation')
  const r = resolve({ fetch: 'alt+f', push: '', pull: 'x', nope: 'mod+q', branch: 5 })
  assert.equal(r.fetch, 'alt+f'); assert.equal(r.push, ''); assert.equal(r.pull, 'mod+shift+l'); assert.equal(r.branch, 'mod+shift+b'); assert.equal(r.nope, undefined)
  assert.deepEqual(sanitize({ fetch: 'alt+f', zz: 'mod+k', push: 9, pull: '' }), { fetch: 'alt+f', pull: '' })
  assert.deepEqual(sanitize(null), {}); assert.deepEqual(sanitize([1]), {})
})

test('S-3 problem: needs mod or alt, keeps tab digits and system keys free, and detects clashes', () => {
  const taken = reverse(resolve({}))
  assert.match(problem('f', 'fetch', taken), /tecla suelta/)
  assert.match(problem('shift+f', 'fetch', taken), /tecla suelta/)
  assert.match(problem('mod+3', 'fetch', taken), /pestaña/)
  assert.match(problem('mod+c', 'fetch', taken), /sistema/)
  assert.match(problem('mod+k', 'fetch', taken), /«Paleta de comandos»/)
  assert.equal(problem('mod+k', 'palette', taken), null) // re-pressing its own binding is fine
  assert.equal(problem('alt+j', 'console', taken), null)
  assert.equal(problem('mod+alt+shift+;', 'fetch', taken), null)
})

test('S-4 format: macOS symbols and Ctrl/Alt/Shift names', () => {
  assert.equal(format('mod+shift+f', true), '⇧⌘F'); assert.equal(format('mod+alt+j', true), '⌥⌘J'); assert.equal(format('mod+,', true), '⌘,')
  assert.equal(format('mod+shift+f', false), 'Ctrl+Shift+F'); assert.equal(format('alt+arrowup', false), 'Alt+↑')
  assert.equal(format('', true), 'Sin atajo')
  assert.equal(format('mod++', false), 'Ctrl++') // the plus key itself
})
