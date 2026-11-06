import assert from 'node:assert/strict'
import test from 'node:test'
import {queueNoticeText} from './queue-notice.js'

test('a quarantined queue says where it was moved', () => {
  const shown = '~/.config/herlink/queue.json.corrupt-1'
  assert.equal(
    queueNoticeText({kind: 'quarantined', path: '/real/path'}, shown, 'es'),
    'La cola estaba dañada; se movió a ~/.config/herlink/queue.json.corrupt-1',
  )
  assert.equal(
    queueNoticeText({kind: 'quarantined', path: '/real/path'}, shown, 'en'),
    'The queue was damaged; it was moved to ~/.config/herlink/queue.json.corrupt-1',
  )
})

test('an unreadable queue is not reported as moved', () => {
  const shown = '~/.config/herlink/queue.json'
  const es = queueNoticeText({kind: 'unreadable', path: '/real/path'}, shown, 'es')
  assert.match(es, /quedó intacta en ~\/\.config\/herlink\/queue\.json/)
  assert.doesNotMatch(es, /se movió/)

  const en = queueNoticeText({kind: 'unreadable', path: '/real/path'}, shown, 'en')
  assert.match(en, /left untouched at ~\/\.config\/herlink\/queue\.json/)
  assert.doesNotMatch(en, /was moved/)
})
