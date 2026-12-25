// Playlist entry selection (9.2): one small grammar shared by the headless
// `--playlist-items` flag, the TUI entry picker and the queue's per-entry
// loop. The grammar is yt-dlp's own (`1,3,5-7`), so what the user types is
// exactly what the binary receives. Indexes are 1-based positions in the
// playlist as yt-dlp enumerates it.

/** Hard ceiling on an expanded selection: a spec is user input, and a range
 * like `1-999999999` must not turn into a billion-element array. */
export const MAX_PLAYLIST_SELECTION = 5000

/**
 * Parses `1,3,5-7` into sorted unique 1-based indexes. Returns undefined for
 * anything outside the grammar — empty items, zero or negative numbers,
 * reversed ranges, non-numeric junk, or an expansion past the ceiling.
 * Whitespace around items is tolerated; nothing else is.
 */
export function parsePlaylistItems(spec: string): number[] | undefined {
  const trimmed = spec.trim()
  if (trimmed === '') return undefined
  const indexes = new Set<number>()
  for (const rawItem of trimmed.split(',')) {
    const item = rawItem.trim()
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(item)
    if (range) {
      const from = Number(range[1])
      const to = Number(range[2])
      if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to < from) return undefined
      if (to - from + indexes.size > MAX_PLAYLIST_SELECTION) return undefined
      for (let i = from; i <= to; i++) indexes.add(i)
      continue
    }
    if (!/^\d+$/.test(item)) return undefined
    const n = Number(item)
    if (!Number.isSafeInteger(n) || n < 1) return undefined
    indexes.add(n)
    if (indexes.size > MAX_PLAYLIST_SELECTION) return undefined
  }
  if (indexes.size === 0) return undefined
  return [...indexes].sort((a, b) => a - b)
}

/** True when the spec parses under the selection grammar above. */
export function isValidPlaylistItemsSpec(spec: string): boolean {
  return parsePlaylistItems(spec) !== undefined
}

/**
 * Compresses sorted unique indexes back to yt-dlp's spec grammar, folding
 * runs of three or more into `a-b` (`1,3,5-7`); pairs stay explicit
 * (`1,2,4`) because `1-2,4` reads worse than it saves.
 */
export function playlistItemsSpec(indexes: readonly number[]): string {
  const sorted = [...new Set(indexes)].filter(n => Number.isInteger(n) && n > 0).sort((a, b) => a - b)
  const parts: string[] = []
  let runStart: number | undefined
  let prev: number | undefined
  const flush = () => {
    if (runStart === undefined || prev === undefined) return
    parts.push(prev - runStart >= 2 ? `${runStart}-${prev}` : [...Array(prev - runStart + 1)].map((_, i) => String(runStart! + i)).join(','))
  }
  for (const n of sorted) {
    if (prev === undefined || n === prev + 1) {
      runStart ??= n
    } else {
      flush()
      runStart = n
    }
    prev = n
  }
  flush()
  return parts.join(',')
}

/** Keyboard state of the entry picker (9.2), minus the entries themselves. */
export type EntriesKeyState = {
  marked: number[]
  cursor: number
  scroll: number
  /** Range being typed after `r`, or null when not typing one. */
  range: string | null
  /** Digits being typed to jump the cursor, or ''. */
  jump: string
}

export type EntriesKeyEvent =
  | {type: 'char'; char: string}
  | {type: 'up'}
  | {type: 'down'}
  | {type: 'enter'}
  | {type: 'esc'}
  | {type: 'backspace'}

/**
 * One keypress of the entry picker, pure so the burst-fold in the app and
 * the tests share exactly one behaviour. `total` is the entry count and
 * `visible` the window height; the scroll follows the cursor inside it.
 * A no-op returns the same state object, so callers can skip re-renders.
 */
export function reduceEntriesKey(
  state: EntriesKeyState,
  event: EntriesKeyEvent,
  total: number,
  visible: number,
): {state: EntriesKeyState; action?: 'confirm' | 'cancel'} {
  const withScroll = (cursor: number, scroll: number) => {
    if (cursor < scroll) return cursor
    if (cursor >= scroll + visible) return cursor - visible + 1
    return scroll
  }
  const move = (delta: number) => {
    const cursor = Math.max(0, Math.min(total - 1, state.cursor + delta))
    if (cursor === state.cursor) return {state}
    return {state: {...state, cursor, scroll: withScroll(cursor, state.scroll)}}
  }

  if (event.type === 'down') return move(1)
  if (event.type === 'up') return move(-1)

  if (event.type === 'enter') {
    if (state.range !== null) {
      const parsed = parsePlaylistItems(state.range)
      const add = parsed ? parsed.filter(n => n <= total) : []
      return {
        state: {...state, marked: [...new Set([...state.marked, ...add])].sort((a, b) => a - b), range: null},
      }
    }
    if (state.jump !== '') {
      const target = Number(state.jump)
      if (Number.isInteger(target) && target >= 1 && target <= total) {
        return {state: {...state, cursor: target - 1, scroll: withScroll(target - 1, state.scroll), jump: ''}}
      }
      return {state: {...state, jump: ''}}
    }
    return {state, action: 'confirm'}
  }

  if (event.type === 'esc') {
    if (state.range !== null) return {state: {...state, range: null}}
    if (state.jump !== '') return {state: {...state, jump: ''}}
    return {state, action: 'cancel'}
  }

  if (event.type === 'backspace') {
    if (state.range !== null) return {state: {...state, range: state.range.slice(0, -1)}}
    if (state.jump !== '') return {state: {...state, jump: state.jump.slice(0, -1)}}
    return {state}
  }

  const char = event.char
  if (state.range !== null) {
    return /^[0-9-]$/.test(char) ? {state: {...state, range: state.range + char}} : {state}
  }
  if (char === ' ') {
    const oneBased = state.cursor + 1
    const marked = state.marked.includes(oneBased)
      ? state.marked.filter(n => n !== oneBased)
      : [...state.marked, oneBased].sort((a, b) => a - b)
    return {state: {...state, marked}}
  }
  if (char === 'a') return {state: {...state, marked: Array.from({length: total}, (_, i) => i + 1)}}
  if (char === 'n') return {state: {...state, marked: []}}
  if (char === 'r') return {state: {...state, range: ''}}
  if (/^[0-9]$/.test(char)) return {state: {...state, jump: state.jump + char}}
  return {state}
}
