import assert from 'node:assert/strict'
import test from 'node:test'
import {sanitizeAnsi} from './sanitize.js'

test('sanitizeAnsi() keeps plain text untouched', () => {
  assert.equal(sanitizeAnsi('hello world'), 'hello world')
})

test('sanitizeAnsi() strips CSI color sequences', () => {
  assert.equal(sanitizeAnsi('\u001B[31mred\u001B[0m'), 'red')
})

test('sanitizeAnsi() strips OSC hyperlink sequences (BEL-terminated)', () => {
  assert.equal(sanitizeAnsi('\u001B]8;;https://example.com\u0007link\u001B]8;;\u0007'), 'link')
})

test('sanitizeAnsi() strips OSC window-title sequences (ST-terminated)', () => {
  assert.equal(sanitizeAnsi('\u001B]0;herlink\u001B\\text'), 'text')
})

test('sanitizeAnsi() keeps tabs and newlines', () => {
  assert.equal(sanitizeAnsi('a\tb\nc'), 'a\tb\nc')
})

test('sanitizeAnsi() strips other C0 controls', () => {
  assert.equal(sanitizeAnsi('a\x07b\x00c'), 'abc')
})

test('sanitizeAnsi() strips a lone ESC and a truncated CSI prefix', () => {
  assert.equal(sanitizeAnsi('ab\u001Bcd'), 'abcd')
  assert.equal(sanitizeAnsi('abc\u001B[31'), 'abc[31')
})

test('sanitizeAnsi() keeps unicode text', () => {
  assert.equal(sanitizeAnsi('vídeo ¡hola! 日本語'), 'vídeo ¡hola! 日本語')
})

test('sanitizeAnsi() strips raw C1 control bytes (B8)', () => {
  // \x9B = raw CSI, \x9D = raw OSC, \x90 = DCS, \x98 = SPA, \x9E = EPA, \x9F = STS
  const cleaned = sanitizeAnsi('a\x9Bb\x9Dc\x90d\x98e\x9Ef\x9Fg')
  assert.equal(cleaned, 'abcdefg')
  assert.ok(!/[\x80-\x9F]/.test(cleaned), 'no C1 byte may survive')
})

test('sanitizeAnsi() strips raw C1 forms like \x9B2J and \x9D OSC hyperlinks, keeping printable text (B8)', () => {
  // raw CSI: the \x9B anchor is removed, printable payload text kept
  assert.equal(sanitizeAnsi('\x9B2J'), '2J')
  // raw OSC hyperlink: no C1 byte survives, the printable payload remains
  const osc = sanitizeAnsi('\x9D]8;;https://evil\x07')
  assert.ok(!/[\x80-\x9F]/.test(osc), 'no C1 byte may survive')
  assert.ok(osc.includes('https://evil'), 'printable OSC payload text must be kept')
  // slow path (ESC present): C1 bytes are stripped too
  const mixed = sanitizeAnsi('\u001B[31m\x9B2Jtexto\x9D]8;;https://evil\x07')
  assert.ok(!/[\x80-\x9F]/.test(mixed), 'no C1 byte may survive on the slow path either')
  assert.ok(mixed.includes('texto'), 'printable text must survive')
})