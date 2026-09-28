import assert from 'node:assert/strict'
import test from 'node:test'
import {
  historyStep,
  killRange,
  shouldAutoSubmit,
  wordLeft,
  wordRight,
} from './text-input.js'

// These cover the pure key-decision helpers, not a rendered component: Ink's
// useInput only activates against a real raw-mode stdin, and Ink 7 + React 19
// passive effects never flush under node:test, so a fake-TTY harness cannot
// drive the keys. The helpers were extracted for the same reason
// deriveScrollIndex is pure in ScrollableList — the arithmetic is the part
// worth pinning, and these are the exact functions the component calls.

// history is stored newest-first, so ↑ walks index 0, 1, 2 … and ↓ walks back.
const HISTORY = ['https://a.example/v', 'https://b.example/v', 'https://c.example/v']

test('TextInput: ↑ walks history newest-first and ↓ past the newest entry restores the draft (REQ-par-026)', () => {
  // ↑ from a fresh edit: index 0 is the newest, and the draft is captured once
  const first = historyStep(null, 'up', HISTORY.length)!
  assert.equal(first.pos, 0)
  assert.equal(first.restoreDraft, false)
  assert.equal(first.captureDraft, true, 'the first ↑ must snapshot the current value as the draft')
  assert.equal(HISTORY[first.pos!], 'https://a.example/v', 'newest-first: index 0 is the most recent url')

  // ↑ keeps going deeper and no longer re-captures the draft
  const second = historyStep(first.pos, 'up', HISTORY.length)!
  assert.equal(second.pos, 1)
  assert.equal(second.captureDraft, false)
  assert.equal(HISTORY[second.pos!], 'https://b.example/v')

  // ↑ stops at the oldest instead of running off the end
  const last = historyStep(HISTORY.length - 1, 'up', HISTORY.length)
  assert.equal(last, undefined, '↑ at the oldest entry must be a no-op')

  // ↓ walks back toward the newest
  const down = historyStep(second.pos, 'down', HISTORY.length)!
  assert.equal(down.pos, 0)
  assert.equal(down.restoreDraft, false)

  // ↓ off the newest entry hands the user's own text back, not a url
  const off = historyStep(0, 'down', HISTORY.length)!
  assert.equal(off.pos, null, '↓ past the newest entry leaves history')
  assert.equal(off.restoreDraft, true, 'the draft must be restored, never a history entry')

  // ↓ without ever having recalled anything is a no-op, never a crash
  assert.equal(historyStep(null, 'down', HISTORY.length), undefined)
  // no history at all disables both directions
  assert.equal(historyStep(null, 'up', 0), undefined)
  assert.equal(historyStep(0, 'down', 0), undefined)
})

test('TextInput: ^w kills the previous word, ^u kills to the start, ^k kills to the end', () => {
  const text = 'alpha beta gamma'
  const atGamma = text.length // cursor after the last word

  // ^w removes exactly one word back from the cursor
  assert.deepEqual(killRange('word', text, atGamma, null), {start: 11, end: 16})
  // …and the cursor never crosses the start of the string
  assert.deepEqual(killRange('word', text, 0, null), {start: 0, end: 0})
  // ^u and ^k are the readline line kills
  assert.deepEqual(killRange('line-start', text, atGamma, null), {start: 0, end: 16})
  assert.deepEqual(killRange('line-end', text, 0, null), {start: 0, end: 16})
  assert.deepEqual(killRange('line-end', text, 6, null), {start: 6, end: 16})

  // a live selection wins over the cursor for the line kills…
  const selection: [number, number] = [6, 10]
  assert.deepEqual(killRange('line-start', text, 16, selection), {start: 0, end: 10})
  assert.deepEqual(killRange('line-end', text, 2, selection), {start: 6, end: 16})
  // …and ^w still anchors on wordLeft of the selection's START, which walks
  // back over the space into the previous word — deleting " beta" here, not
  // just "beta"
  assert.deepEqual(killRange('word', text, 16, selection), {start: 0, end: 10})
})

test('TextInput: word jumps skip separators, then consume the word run', () => {
  const url = 'https://example.com/watch?v=abc'
  // wordRight first skips any non-word run, then the word run itself, so it
  // answers "where does this word end" whether `from` sits on the word or on
  // the separator in front of it
  assert.equal(wordRight(url, 0), 5, '"https" ends at the colon')
  assert.equal(wordRight(url, 6), 15, 'from the colon, it lands at the end of the next run')
  assert.equal(wordRight(url, 8), 15, 'from inside the run, the same end')
  // wordLeft is the mirror: it lands on the start of the run before `from`
  assert.equal(wordLeft(url, 5), 0)
  assert.equal(wordLeft(url, 19), 16)
  // both clamp at the edges instead of running off
  assert.equal(wordLeft(url, 0), 0, 'never negative')
  assert.equal(wordRight(url, url.length), url.length, 'never past the end')
  // a bare word with no separators jumps to both ends at once
  assert.equal(wordRight('solo', 0), 4)
  assert.equal(wordLeft('solo', 4), 0)
})

test('TextInput: a multi-token paste auto-submits, and so does a mixed valid+invalid paste (H-3)', () => {
  const isUrl = (value: string) => /^https?:\/\//.test(value.trim())

  // one clean url pasted into an empty field submits
  assert.equal(shouldAutoSubmit('', 'https://a.example/v', 'https://a.example/v', isUrl), true)
  // several urls in a single paste submit (REQ-par-001)
  assert.equal(
    shouldAutoSubmit('', 'https://a.example/v https://b.example/v', 'https://a.example/v https://b.example/v', isUrl),
    true,
  )
  // a MIXED paste still submits: one token is enough to reach the validated path
  assert.equal(
    shouldAutoSubmit('', 'basura https://a.example/v', 'basura https://a.example/v', isUrl),
    true,
    'a mixed valid+invalid paste must not be silently dropped',
  )

  // nothing usable → no submit, the field just holds the text
  assert.equal(shouldAutoSubmit('', 'basura', 'basura', isUrl), false)
  // a single character is typing, not a paste
  assert.equal(shouldAutoSubmit('', 'h', 'h', isUrl), false)
  // pasting into a field that already has content never hijacks it
  assert.equal(shouldAutoSubmit('ya tengo', 'https://a.example/v', 'ya tengohttps://a.example/v', isUrl), false)
})
