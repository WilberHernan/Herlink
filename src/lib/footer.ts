import {hints, t, type HintScreen, type Locale} from './i18n.js'

/**
 * The footer is user-facing copy that must never over-promise.
 *
 * Rule: a row exists only for an action that does something *in this state*.
 * "cancel all" over a single link is a lie (there is no "all"), a second row
 * saying "back" with the same label as the first is noise, and arrows are only
 * worth announcing when the list is actually longer than the window on screen.
 *
 * Kept pure and exported so the rules are testable: a render test cannot reach
 * every state (picker needs yt-dlp, downloads needs a queue), and copy that no
 * test can see is copy that rots.
 */
export type FooterState = {
  screen: HintScreen
  locale: Locale
  /** the palette owns the footer while it is open on the input screen */
  palette?: 'closed' | 'list' | 'menu'
  /** the query field carries recall (input only) */
  historyCount?: number
  /** a queue is alive, so esc really does cancel it (input only) */
  runActive?: boolean
  /** items in that run: "cancel all" is only said when there is more than one */
  runItems?: number
  /**
   * at least one item is past the format choice and still moving. Sending work
   * to the background is only a real option once that work exists: while the
   * link is still being probed, ↵ still leaves the screen — the label says so
   * instead of promising a download nobody started.
   */
  downloading?: boolean
  /** rows the visible window can hold (history/files only) */
  listRows?: number
  /** rows the list actually has (history/files only) */
  rowCount?: number
  /** the queue is held or a restored item is paused: `p` is the way back in */
  paused?: boolean
  /** the done run left failures, so `r` has something to retry */
  retryable?: boolean
  /** the update screen found a release, so `o` has notes to open */
  updateAvailable?: boolean
  /** files the done run produced, so `o` has something to open */
  fileCount?: number
}

/** "cancelar todo" only when there is more than one thing to cancel. */
const cancelLabel = (locale: Locale, items: number): string =>
  items > 1 ? t('hint.cancelAll', undefined, locale) : t('hint.cancel', undefined, locale)

export function footerHints(state: FooterState): Array<[string, string]> {
  const {screen, locale} = state

  if (screen === 'input' && state.palette && state.palette !== 'closed') {
    // Only palette actions: recall and run-cancel are unreachable from here.
    return state.palette === 'menu'
      ? [
          ['↑↓', t('hint.move', undefined, locale)],
          ['↵', t('hint.select', undefined, locale)],
          ['esc', t('hint.back', undefined, locale)],
        ]
      : [
          ['↑↓', t('hint.choose', undefined, locale)],
          ['↵', t('hint.open', undefined, locale)],
          ['esc', t('hint.close', undefined, locale)],
        ]
  }

  const rows = hints(locale)[screen].map(([key, label]): [string, string] => [key, label])

  // downloads: esc cancels one link or a whole batch, never "all" of a single
  // thing. ↵ always leaves — the run keeps going behind the home screen, and
  // the copy says that instead of the old "back".
  if (screen === 'downloads') {
    return rows.map(([key, label]): [string, string] => {
      if (key === 'esc') return [key, cancelLabel(locale, state.runItems ?? 1)]
      if (key === '↵') return [key, state.downloading ? t('hint.background', undefined, locale) : t('hint.back', undefined, locale)]
      // one key, both directions: a held queue or a restored paused item
      // offers the way back in
      if (key === 'p') return [key, state.paused ? t('hint.resume', undefined, locale) : t('hint.pause', undefined, locale)]
      return [key, label]
    })
  }

  if (screen === 'done') {
    const doneRows: Array<[string, string]> = []
    if (state.retryable) doneRows.push(['r', t('hint.retry', undefined, locale)])
    // 7.2: scrolling exists only while files sit below the visible window;
    // a short list has nothing to announce
    if ((state.rowCount ?? 0) > (state.listRows ?? 0)) {
      doneRows.push(['↑↓', t('hint.move', undefined, locale)])
    }
    if ((state.fileCount ?? 0) > 0) {
      doneRows.push(['o', t('hint.open', undefined, locale)])
    }
    return [...doneRows, ...rows]
  }

  // update: `o` opens the release notes only when a release was found, and the
  // document announces scrolling only when it outgrows the window. Re-checking
  // (`r`) is always possible, even offline.
  if (screen === 'update') {
    const updateRows: Array<[string, string]> = []
    if (state.updateAvailable) updateRows.push(['o', t('hint.release', undefined, locale)])
    if ((state.rowCount ?? 0) > (state.listRows ?? 0)) {
      updateRows.push(['↑↓', t('hint.move', undefined, locale)])
    }
    return [...updateRows, ...rows]
  }

  const out: Array<[string, string]> = [...rows]

  // arrows are announced only when they move something: a list that fits on
  // screen does not care which row is highlighted
  const overflows = (state.rowCount ?? 0) > (state.listRows ?? 0)

  // about: the document scrolls, and `o` hands the repository to the browser.
  // Both rows are earned: the arrows only when there is more text than window,
  // the repo key only because it does something the screen itself cannot.
  if (screen === 'about') {
    // `o` leads: it is the only row here that changes something outside the
    // screen. Scrolling is announced next only when there is more text than
    // window, and fitShortcuts' "the first row always stays" rule then protects
    // the action instead of a convenience key that a 40-column footer cannot fit.
    const aboutRows: Array<[string, string]> = [['o', t('hint.repo', undefined, locale)]]
    if (overflows) aboutRows.push(['↑↓', t('hint.move', undefined, locale)])
    return [...aboutRows, ...rows]
  }

  // entries: marking IS the screen's action, so it leads and fitShortcuts'
  // first-row rule protects it; the arrows/ranged hints are the convenience
  // rows a 40-column footer may drop instead.
  if (screen === 'entries') {
    return [['␣', t('entries.toggle', undefined, locale)], ...rows.filter((_, index) => index !== 1)]
  }

  if ((screen === 'history' || screen === 'files') && overflows) {
    out.unshift(['↑↓', t('hint.move', undefined, locale)])
  }

  // a file row can be opened or deleted one at a time — and only while there
  // is a row to act on. There is no "open all" or "delete all" on purpose.
  if (screen === 'files' && (state.rowCount ?? 0) > 0) {
    out.splice(
      overflows ? 1 : 0,
      0,
      ['d', t('hint.delete', undefined, locale)],
      ['o', t('hint.open', undefined, locale)],
    )
  }

  if (screen === 'input') {
    if ((state.historyCount ?? 0) > 0) {
      // recall lives on ↑ only while the field has something to recall
      out.splice(Math.max(1, out.length - 1), 0, ['↑', t('hint.history', undefined, locale)])
    }
    if (state.runActive) {
      // ^f is how home reaches the run it left behind; the row exists only
      // while there is something to reach. Esc used to sit here as "cancel",
      // which turned the reflex key on the home screen into data loss.
      out.splice(Math.max(1, out.length - 1), 0, ['^f', t('hint.viewQueue', undefined, locale)])
    }
  }

  return out
}
