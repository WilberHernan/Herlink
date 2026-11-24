import assert from 'node:assert/strict'
import {describe, test} from 'node:test'

import {checkSection} from './sections.js'

describe('checkSection', () => {
  test('a chapter regex is left for yt-dlp to compile', () => {
    assert.deepEqual(checkSection('intro'), {ok: true})
    assert.deepEqual(checkSection('.*'), {ok: true})
  })

  test('a time range accepts seconds, MM:SS and HH:MM:SS', () => {
    assert.deepEqual(checkSection('*10-20'), {ok: true})
    assert.deepEqual(checkSection('*1:10-2:20'), {ok: true})
    assert.deepEqual(checkSection('*00:01:23-00:02:45'), {ok: true})
  })

  test('an omitted start or end is valid, a bare dash is not', () => {
    assert.deepEqual(checkSection('*-10'), {ok: true})
    assert.deepEqual(checkSection('*10-'), {ok: true})
    assert.deepEqual(checkSection('*-'), {ok: false, reason: 'malformedRange'})
    assert.deepEqual(checkSection('*'), {ok: false, reason: 'malformedRange'})
  })

  test('negative timestamps and inf are valid, -inf as an end is not', () => {
    assert.deepEqual(checkSection('*-10--5'), {ok: true})
    assert.deepEqual(checkSection('*10-inf'), {ok: true})
    assert.deepEqual(checkSection('*10-infinite'), {ok: true})
    assert.deepEqual(checkSection('*10--inf'), {ok: false, reason: 'negativeInfiniteEnd'})
    assert.deepEqual(checkSection('*10--infinite'), {ok: false, reason: 'negativeInfiniteEnd'})
  })

  test('several ranges in one value and *from-url are valid', () => {
    assert.deepEqual(checkSection('*1:10-2:20,3:00-4:00'), {ok: true})
    assert.deepEqual(checkSection('*from-url'), {ok: true})
  })

  test('a range with no dash or an unparseable timestamp is rejected', () => {
    assert.deepEqual(checkSection('*abc'), {ok: false, reason: 'malformedRange'})
    assert.deepEqual(checkSection('*abc-def'), {ok: false, reason: 'badTimestamp'})
    assert.deepEqual(checkSection('*10-20,'), {ok: false, reason: 'malformedRange'})
  })

  test('an empty section is rejected', () => {
    assert.deepEqual(checkSection(''), {ok: false, reason: 'empty'})
  })
})
