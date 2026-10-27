import test from 'node:test'
import assert from 'node:assert/strict'
import type {DownloadProgress} from './ytdlp.js'
import {backgroundLimit, percentOf, splitViews, trayMore, trayRows, trayWidths, TRAY_BAR_COLUMNS} from './tray.js'
import type {ItemStateStatus} from './queue.js'

const progress = (over: Partial<DownloadProgress> = {}): DownloadProgress => ({
  downloadedBytes: 5_000_000,
  totalBytes: 10_000_000,
  speed: 2_500_000,
  part: 1,
  totalParts: 1,
  ...over,
})

const entry = (status: ItemStateStatus, over: Record<string, unknown> = {}) => ({
  id: `item-${status}`,
  url: 'https://example.com/v',
  title: 'Un video',
  status,
  ...over,
})

test('percentOf: the bar reads the whole job, playlists included', () => {
  assert.equal(percentOf(progress()), 0.5)
  assert.equal(percentOf(progress({totalBytes: undefined})), undefined, 'no total, no percentage')
  assert.equal(percentOf(undefined), undefined)
  // a playlist reports per part: the bar is the job, not the current file
  const playlist = progress({playlist: {done: 1, total: 4, fraction: 0.5}})
  assert.equal(percentOf(playlist), 0.375)
})

test('trayRows: the end of the row says what happened, the bar says how far', () => {
  const cases: Array<[ItemStateStatus, string, string, number]> = [
    ['queued', 'en cola', 'queued', 0],
    ['done', '✓', 'done', 1],
    ['error', '✗', 'failed', 0],
  ]
  for (const [status, tail, tone, percent] of cases) {
    const {rows} = trayRows([entry(status)], 3, 'es')
    assert.equal(rows[0]?.tail, tail, `${status} tail`)
    assert.equal(rows[0]?.tone, tone, `${status} tone`)
    assert.equal(rows[0]?.percent, percent, `${status} bar`)
  }
  // a working row spends its tail on the speed (or the phase); no glyph there
  assert.equal(trayRows([entry('downloading', {progress: progress()})], 3, 'es').rows[0]?.percent! > 0, true)
})

test('trayRows: a finished job keeps its bar full instead of blanking the column', () => {
  // the bug: percent went undefined on done, the bar was replaced by spaces and
  // the ✓ sat alone in front of a hole. The bar is now part of the shape.
  const {rows} = trayRows([entry('done')], 3, 'es')
  assert.equal(rows[0]?.percent, 1)
  assert.equal(rows[0]?.tail, '✓')
  const failed = trayRows([entry('error', {error: 'boom', progress: progress({downloadedBytes: 4_000_000, totalBytes: 10_000_000})})], 3, 'es').rows[0]
  assert.equal(failed?.percent, 0.4, 'a failure keeps the fill it reached')
  assert.equal(failed?.tail, '✗')
})

test('trayRows: a working caption fits the column, no ellipsis mid-word', () => {
  for (const status of ['refreshing', 'processing', 'audio-fallback'] as const) {
    for (const locale of ['es', 'en'] as const) {
      const {rows} = trayRows([entry(status)], 3, locale)
      assert.ok((rows[0]?.tail.length ?? 0) <= 12, `${status}/${locale} must fit: ${rows[0]?.tail}`)
      assert.equal(rows[0]?.tail.includes('…'), false, `${status}/${locale} must not be clipped`)
    }
  }
})

test('trayRows: a job the user cancelled never shows up as a failure', () => {
  const {rows, hidden} = trayRows(
    [entry('downloading', {id: 'a'}), entry('cancelled', {id: 'b'})],
    3,
    'es',
  )
  assert.deepEqual(rows.map(row => row.id), ['a'])
  assert.equal(hidden, 0, 'a cancelled job is not hidden work either')
})

test('trayRows: the url stands in until yt-dlp names the video', () => {
  const {rows} = trayRows([entry('queued', {title: undefined})], 3, 'es')
  assert.equal(rows[0]?.label, 'https://example.com/v')
})

test('trayRows: a failure carries its reason on a second line', () => {
  const {rows} = trayRows([entry('error', {error: 'el disco está lleno'})], 3, 'es')
  assert.equal(rows[0]?.detail, 'el disco está lleno', 'a ✗ with no reason is a dead end')
  assert.equal(rows[0]?.tail, '✗', 'the mark is the whole value; the column is not spent twice')
})

test('trayRows: the budget counts lines, because a failure costs two', () => {
  const entries = [
    entry('error', {id: 'a', error: 'falló'}), // 2 lines
    entry('downloading', {id: 'b', progress: progress()}),
    entry('queued', {id: 'c'}),
  ]
  // three lines: the failure takes two, the third is the "+2 más" line — one
  // job plus an honest count beats three jobs and a clipped row
  const tight = trayRows(entries, 3, 'es')
  assert.deepEqual(tight.rows.map(row => row.id), ['a'])
  assert.equal(tight.hidden, 2)

  // four lines hold all three (2 + 1 + 1) with nothing hidden
  const roomy = trayRows(entries, 4, 'es')
  assert.deepEqual(roomy.rows.map(row => row.id), ['a', 'b', 'c'])
  assert.equal(roomy.hidden, 0)
})

test('trayRows: everything fits, nothing is hidden', () => {
  const {rows, hidden} = trayRows([entry('done'), entry('queued')], 3, 'es')
  assert.equal(rows.length, 2)
  assert.equal(hidden, 0)
  assert.equal(trayMore(hidden), '')
})

test('trayRows: no room is a valid answer, not a crash', () => {
  const {rows, hidden} = trayRows([entry('done')], 0, 'es')
  assert.deepEqual(rows, [])
  assert.equal(hidden, 1)
})

test('trayMore: says how many are off screen, in both languages', () => {
  assert.equal(trayMore(2, 'es'), '+2 más')
  assert.equal(trayMore(2, 'en'), '+2 more')
})

test('trayWidths: the meta column goes before the name is squeezed', () => {
  const wide = trayWidths(64)
  assert.equal(wide.meta, 12)
  assert.equal(wide.label, 64 - (TRAY_BAR_COLUMNS + 2) - (12 + 2))
  const narrow = trayWidths(50)
  assert.equal(narrow.meta, 0, 'a narrow pane drops the speed, not the title')
  assert.equal(narrow.label, 50 - (TRAY_BAR_COLUMNS + 2))
  assert.equal(trayWidths(10).label, 10, 'the label never collapses below ten cells')
})

test('backgroundLimit: the screen keeps the rows the strip used to hide', () => {
  // The old strip had to beg for three rows under the keys. A screen of its own
  // pays for the chrome once, so a tall terminal can show the whole queue.
  assert.equal(backgroundLimit(50), 12, 'a normal terminal shows the queue, not a sample')
  assert.equal(backgroundLimit(60), 12, 'there is a ceiling: a list is not a log')
  assert.equal(backgroundLimit(36), 10)
  assert.equal(backgroundLimit(28), 2, 'a short terminal still shows the jobs it has')
  assert.equal(backgroundLimit(20), 2, 'and never fewer than two')
})

test('splitViews: a detached job lives only in /fondo, never in the run', () => {
  const items = new Map([
    ['one', 'Uno'],
    ['two', 'Dos'],
    ['three', 'Tres'],
  ])
  // "one" and "two" were sent behind the home screen; "three" is the run the
  // user is watching now (the mid-run join that used to drag the older rows
  // back onto the progress screen).
  const {run, background} = splitViews(items, new Set(['one', 'two']))
  assert.deepEqual(
    run.map(([id]) => id),
    ['three'],
    'the run screen shows only what the user submitted after detaching',
  )
  assert.deepEqual(
    background.map(([id]) => id),
    ['one', 'two'],
    '/fondo shows only the detached jobs, in detach order',
  )
  // the union is the queue: nothing is lost, nothing is duplicated
  assert.equal(run.length + background.length, items.size)
})

test('splitViews: with nothing detached the whole queue is the run', () => {
  const items = new Map([['one', 'Uno']])
  assert.deepEqual(splitViews(items, new Set()).run.map(([id]) => id), ['one'])
  assert.deepEqual(splitViews(items, new Set()).background, [])
})
