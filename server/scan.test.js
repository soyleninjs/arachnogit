import test from 'node:test'
import assert from 'node:assert/strict'
import { webUrl } from './git.js'

test('webUrl turns an origin into the repo page', () => {
  assert.equal(webUrl('git@github.com:o/r.git'), 'https://github.com/o/r')
  assert.equal(webUrl('https://gitlab.com/g/s/r.git'), 'https://gitlab.com/g/s/r')
  assert.equal(webUrl('https://user@bitbucket.org/o/r'), 'https://bitbucket.org/o/r')
  assert.equal(webUrl('ssh://git@host.com:22/o/r.git'), 'https://host.com/o/r')
  assert.equal(webUrl(''), null)
  assert.equal(webUrl('/local/path/repo'), null)
})
