import assert from 'node:assert/strict'
import test from 'node:test'
import {isValidPlaylistItemsSpec, parsePlaylistItems, playlistItemsSpec, reduceEntriesKey, type EntriesKeyState} from './playlist-selection.js'

test('parsePlaylistItems reads yt-dlp grammar: singles, ranges, mixed', () => {
  assert.deepEqual(parsePlaylistItems('3'), [3])
  assert.deepEqual(parsePlaylistItems('1,3,5-7'), [1, 3, 5, 6, 7])
  assert.deepEqual(parsePlaylistItems(' 2 , 4 - 6 '), [2, 4, 5, 6])
})

test('parsePlaylistItems sorts and dedupes instead of trusting order', () => {
  assert.deepEqual(parsePlaylistItems('7,1-3,2,7'), [1, 2, 3, 7])
})

test('parsePlaylistItems refuses everything outside the grammar', () => {
  for (const bad of ['', ' ', '0', '0-3', '5-3', 'a', '1,,2', '1,', ',1', '1-', '-3', '1.5', '1-2-3', '1;2', '--1']) {
    assert.equal(parsePlaylistItems(bad), undefined, `"${bad}" must not parse`)
    assert.equal(isValidPlaylistItemsSpec(bad), false)
  }
})

test('parsePlaylistItems refuses expansions past the ceiling', () => {
  assert.equal(parsePlaylistItems('1-999999999'), undefined)
  assert.equal(parsePlaylistItems(Array.from({length: 5001}, (_, i) => String(i + 1)).join(',')), undefined)
  assert.equal(parsePlaylistItems('1-5000')?.length, 5000)
})

test('playlistItemsSpec folds runs of three or more, keeps pairs explicit', () => {
  assert.equal(playlistItemsSpec([]), '')
  assert.equal(playlistItemsSpec([3]), '3')
  assert.equal(playlistItemsSpec([1, 2, 4]), '1,2,4')
  assert.equal(playlistItemsSpec([1, 3, 5, 6, 7]), '1,3,5-7')
  assert.equal(playlistItemsSpec([7, 5, 6, 1, 3, 3]), '1,3,5-7')
  assert.equal(playlistItemsSpec([1, 2, 3, 4, 9, 10, 12, 13, 14]), '1-4,9,10,12-14')
})

test('spec round-trips through the parser', () => {
  const indexes = [1, 2, 4, 5, 6, 9, 11, 12, 13]
  assert.deepEqual(parsePlaylistItems(playlistItemsSpec(indexes)), indexes)
})

const ready = (over: Partial<EntriesKeyState> = {}): EntriesKeyState => ({
  marked: [1, 2, 3],
  cursor: 0,
  scroll: 0,
  range: null,
  jump: '',
  ...over,
})
const fold = (state: EntriesKeyState, burst: string) =>
  [...burst].reduce((s, char) => reduceEntriesKey(s, {type: 'char', char}, 3, 10).state, state)

test('entries reducer: space toggles, a/n mark all or none', () => {
  assert.deepEqual(fold(ready(), ' ').marked, [2, 3])
  assert.deepEqual(fold(ready({marked: []}), 'a').marked, [1, 2, 3])
  assert.deepEqual(fold(ready(), 'n').marked, [])
})

test('entries reducer: a pasted burst "2-3" after r marks the range (9.2)', () => {
  // the app folds a multi-char input event char by char; this pins that a
  // burst behaves exactly like typing slowly (found live in tmux)
  const typed = fold(fold(ready({marked: []}), 'r'), '2-3')
  assert.equal(typed.range, '2-3')
  const {state} = reduceEntriesKey(typed, {type: 'enter'}, 3, 10)
  assert.deepEqual(state.marked, [2, 3])
  assert.equal(state.range, null)
})

test('entries reducer: digits jump the cursor, esc peels one layer at a time', () => {
  const jumped = reduceEntriesKey(fold(ready(), '3'), {type: 'enter'}, 3, 10).state
  assert.equal(jumped.cursor, 2)
  const ranged = fold(ready(), 'r')
  assert.equal(reduceEntriesKey(ranged, {type: 'esc'}, 3, 10).state.range, null)
  assert.equal(reduceEntriesKey(ready(), {type: 'esc'}, 3, 10).action, 'cancel')
  assert.equal(reduceEntriesKey(ready(), {type: 'enter'}, 3, 10).action, 'confirm')
})
