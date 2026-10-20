import {useRef, useState} from 'react'
import {Text, useInput, type Key} from 'ink'
import {stripMouseReports} from '../lib/use-mouse-click.js'
import {useTheme} from '../theme.js'

type Props = {
  value: string
  onChange: (value: string) => void
  onSubmit?: (value: string) => void
  placeholder?: string
  /** visible columns — text scrolls horizontally to keep the cursor in view */
  width?: number
  /** newest-first entries recalled with ↑/↓ */
  history?: string[]
  /** when a paste into an empty field satisfies this, submit immediately */
  submitOnPaste?: (value: string) => boolean
  /** tab pressed — return a value to replace the field (cursor moves to its end) */
  onTab?: () => string | undefined
  /** pre-handler; return true to consume the key */
  onKey?: (input: string, key: Key) => boolean
}

const wordLeft = (text: string, from: number) => {
  let i = from
  while (i > 0 && !/\w/.test(text[i - 1]!)) i--
  while (i > 0 && /\w/.test(text[i - 1]!)) i--
  return i
}

const wordRight = (text: string, from: number) => {
  let i = from
  while (i < text.length && !/\w/.test(text[i]!)) i++
  while (i < text.length && /\w/.test(text[i]!)) i++
  return i
}

export {wordLeft, wordRight}

/**
 * One ↑/↓ step through the recall list, as a pure decision.
 *
 * Extracted for the same reason deriveScrollIndex is pure in ScrollableList:
 * Ink's useInput only activates against a real raw-mode stdin, so a component
 * test cannot drive these keys. The arithmetic is the part worth pinning —
 * newest-first ordering, the draft hand-back on ↓ past the newest entry, and
 * the no-op at both ends.
 */
export type HistoryStep = {
  /** New position, or null when ↓ has walked back off the list into the draft. */
  pos: number | null
  /** Restore the saved draft instead of history[pos] (↓ past the newest entry). */
  restoreDraft: boolean
  /** Snapshot the current value as the draft first (↑ leaving a fresh edit). */
  captureDraft: boolean
}

export function historyStep(
  pos: number | null,
  direction: 'up' | 'down',
  historyLength: number,
): HistoryStep | undefined {
  if (historyLength === 0) return undefined
  if (direction === 'up') {
    const next = pos === null ? 0 : Math.min(pos + 1, historyLength - 1)
    if (next === pos) return undefined // already at the oldest entry
    return {pos: next, restoreDraft: false, captureDraft: pos === null}
  }
  if (pos === null) return undefined // not walking history, ↓ is a no-op
  const next = pos - 1
  return {pos: next < 0 ? null : next, restoreDraft: next < 0, captureDraft: false}
}

/** The text/history range a kill key removes. `selection` wins over the cursor. */
export function killRange(
  kind: 'line-start' | 'line-end' | 'word',
  text: string,
  cursor: number,
  selection: [number, number] | null,
): {start: number; end: number} {
  if (kind === 'line-start') return {start: 0, end: selection ? selection[1] : cursor}
  if (kind === 'line-end') return {start: selection ? selection[0] : cursor, end: text.length}
  return {start: wordLeft(text, selection ? selection[0] : cursor), end: selection ? selection[1] : cursor}
}

/**
 * A paste only auto-submits when it lands in an empty field and is more than
 * one character, and it is accepted if EITHER the whole trimmed value or ANY
 * whitespace-separated token is a url — so "url1 url2" and a mixed
 * valid+invalid paste both reach the validated submit path (H-3).
 */
export function shouldAutoSubmit(
  previousValue: string,
  pasted: string,
  nextValue: string,
  isUrl: (value: string) => boolean,
): boolean {
  if (pasted.length <= 1) return false
  if (previousValue !== '') return false
  const trimmed = nextValue.trim()
  if (isUrl(trimmed)) return true
  return trimmed.split(/\s+/).filter(Boolean).some(token => isUrl(token))
}

/**
 * Single-line editor with readline-style keys ink-text-input lacks:
 * word jumps (⌥←/→, ⌥b/f), word delete (⌥⌫, ^w), kill line (^u/^k),
 * home/end (^a/^e), shift+arrow selection, ↑/↓ history recall,
 * paste auto-submit, and horizontal scrolling.
 */
export function TextInput({
  value,
  onChange,
  onSubmit,
  placeholder = '',
  width = 40,
  history = [],
  submitOnPaste,
  onTab,
  onKey,
}: Props) {
  const theme = useTheme()
  const [cursorState, setCursorState] = useState(value.length)
  const [anchorState, setAnchorState] = useState<number | null>(null)
  const [historyPos, setHistoryPos] = useState<number | null>(null)
  const draftRef = useRef('')
  const offsetRef = useRef(0)

  // the parent can reset value (e.g. after submit) — clamp stale positions
  const cursor = Math.min(cursorState, value.length)
  const anchor = anchorState === null ? null : Math.min(anchorState, value.length)
  const selection: [number, number] | null =
    anchor !== null && anchor !== cursor ? [Math.min(anchor, cursor), Math.max(anchor, cursor)] : null

  const place = (position: number, selecting = false) => {
    if (selecting) {
      if (anchor === null) setAnchorState(cursor)
    } else {
      setAnchorState(null)
    }
    setCursorState(Math.max(0, Math.min(value.length, position)))
  }

  const edit = (next: string, position: number) => {
    setAnchorState(null)
    setCursorState(Math.max(0, Math.min(next.length, position)))
    setHistoryPos(null) // editing a recalled entry turns it into a fresh draft
    onChange(next)
  }

  const recall = (text: string) => {
    setAnchorState(null)
    setCursorState(text.length)
    onChange(text)
  }

  const removeRange = (start: number, end: number) => edit(value.slice(0, start) + value.slice(end), start)
  const removeSpan = (span: {start: number; end: number}) => removeRange(span.start, span.end)

  useInput((input, key) => {
    if (onKey?.(input, key)) return
    if (key.return) {
      onSubmit?.(value)
      return
    }
    if (key.tab) {
      // the suggestion must replace the text through recall(), not through a
      // parent setState: only recall knows to move the cursor to the new end
      const suggestion = onTab?.()
      if (typeof suggestion === 'string') recall(suggestion)
      return
    }
    if (key.pageUp || key.pageDown) return
    if (key.escape) {
      setAnchorState(null)
      return
    }

    if (key.upArrow || key.downArrow) {
      const step = historyStep(historyPos, key.upArrow ? 'up' : 'down', history.length)
      if (!step) return
      if (step.captureDraft) draftRef.current = value
      setHistoryPos(step.pos)
      recall(step.restoreDraft ? draftRef.current : history[step.pos!]!)
      return
    }

    if (key.home) return place(0)
    if (key.end) return place(value.length)

    if (key.leftArrow || key.rightArrow) {
      const dir = key.leftArrow ? -1 : 1
      // plain arrow with a selection collapses to its edge
      if (selection && !key.shift) return place(dir < 0 ? selection[0] : selection[1])
      const byWord = key.meta || key.ctrl
      const target = byWord ? (dir < 0 ? wordLeft(value, cursor) : wordRight(value, cursor)) : cursor + dir
      return place(target, key.shift)
    }

    if (key.backspace) {
      if (selection) return removeRange(selection[0], selection[1])
      return removeRange(key.meta ? wordLeft(value, cursor) : Math.max(0, cursor - 1), cursor)
    }
    if (key.delete) {
      if (selection) return removeRange(selection[0], selection[1])
      return removeRange(cursor, key.meta ? wordRight(value, cursor) : Math.min(value.length, cursor + 1))
    }

    if (key.ctrl) {
      if (input === 'a') return place(0)
      if (input === 'e') return place(value.length)
      if (input === 'u') return removeSpan(killRange('line-start', value, cursor, selection))
      if (input === 'k') return removeSpan(killRange('line-end', value, cursor, selection))
      if (input === 'w') return removeSpan(killRange('word', value, cursor, selection))
      return
    }
    if (key.meta) {
      if (input === 'b') return place(wordLeft(value, cursor))
      if (input === 'f') return place(wordRight(value, cursor))
      return
    }

    if (!input) return
    // typed or pasted text — drop leaked mouse reports (a click elsewhere on
    // the screen otherwise pastes `[<0;34;12M`) and control chars, then
    // replace the selection. MED-4: keep a paste's newlines as spaces so a
    // multi-line paste ("url1\nurl2") stays separable instead of splicing
    // into "url1url2" — the paste auto-submit below splits on \s+ tokens.
    // eslint-disable-next-line no-control-regex
    const clean = stripMouseReports(input).replace(/\n/g, ' ').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
    if (!clean) return
    const [start, end] = selection ?? [cursor, cursor]
    const next = value.slice(0, start) + clean + value.slice(end)
    edit(next, start + clean.length)
    // a multi-char chunk is a paste — submit right away when it completes the field;
    // if the paste carries whitespace-separated tokens, check each token so a mixed
    // valid+invalid paste still triggers the validated submit path (H-3)
    if (shouldAutoSubmit(value, clean, next, submitOnPaste ?? (() => false))) onSubmit?.(next)
  })

  // scroll the window so the cursor stays visible (it can sit one past the end)
  const span = Math.max(8, width)
  let offset = Math.min(offsetRef.current, Math.max(0, value.length + 1 - span))
  if (cursor < offset) offset = cursor
  if (cursor > offset + span - 1) offset = cursor - span + 1
  offsetRef.current = offset

  if (!value) {
    return (
      <Text>
        <Text inverse> </Text>
        <Text color={theme.muted}>{placeholder.slice(0, span - 1)}</Text>
      </Text>
    )
  }

  const cells = Array.from({length: Math.min(span, value.length - offset + 1)}, (_, column) => {
    const index = offset + column
    const selected = selection !== null && index >= selection[0] && index < selection[1]
    const atCursor = selection === null && index === cursor
    return (
      <Text key={index} color={theme.text} inverse={selected || atCursor}>
        {value[index] ?? ' '}
      </Text>
    )
  })
  return <Text>{cells}</Text>
}
