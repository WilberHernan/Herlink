import assert from 'node:assert/strict'
import test from 'node:test'
import {redactCommandShape, redactDiagnosticText, redactSecrets, redactUrl} from './redact.js'

test('redactSecrets hides credential-shaped values', () => {
  assert.equal(redactSecrets('token=abc123 id=7'), 'token=<redacted> id=7')
  assert.equal(redactSecrets('Cookie: a=b'), 'Cookie: <redacted>')
  assert.equal(redactSecrets('Authorization: Bearer secret'), 'Authorization: Bearer <redacted>')
})

test('redactUrl keeps protocol but drops host/path details', () => {
  assert.equal(redactUrl('https://example.com/watch?v=abc&token=x'), 'https://<host>/...')
  assert.equal(redactUrl('not-a-url'), '<url>')
})

test('redactDiagnosticText redacts secrets and urls', () => {
  const out = redactDiagnosticText('ERROR https://user:pass@example.com/path?token=abc Cookie: a=b')
  assert.match(out, /https:\/\/<host>\/\.\.\./)
  assert.match(out, /Cookie: <redacted>/)
  assert.doesNotMatch(out, /example\.com/)
  assert.doesNotMatch(out, /token=abc/)
})

test('redactCommandShape redacts url args and sensitive flags', () => {
  const out = redactCommandShape(['yt-dlp', '--cookies', 'jar.txt', 'https://x.test/v?sig=1'])
  assert.deepEqual(out, ['yt-dlp', '--cookies', '<redacted>', 'https://<host>/...'])
})
