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
  /** rows the visible window can hold (history/files only) */
  listRows?: number
  /** rows the list actually has (history/files only) */
  rowCount?: number
  /** an item is still probing/picking/queued, so ↵ cannot leave yet */
  activeProbe?: boolean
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

  // downloads: ↵ cannot leave while the probe is still running, and esc cancels
  // one link or a whole batch, never "all" of a single thing.
  if (screen === 'downloads') {
    return rows.map(([key, label]): [string, string] => {
      if (key === '↵' && state.activeProbe) return [key, t('hint.wait', undefined, locale)]
      if (key === 'esc') return [key, cancelLabel(locale, state.runItems ?? 1)]
      return [key, label]
    })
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

  if ((screen === 'history' || screen === 'files') && overflows) {
    out.unshift(['↑↓', t('hint.move', undefined, locale)])
  }

  // a file row can be deleted one at a time — and only while there is a row to
  // delete. There is no "delete all" on purpose.
  if (screen === 'files' && (state.rowCount ?? 0) > 0) {
    out.splice(overflows ? 1 : 0, 0, ['d', t('hint.delete', undefined, locale)])
  }

  if (screen === 'input') {
    if ((state.historyCount ?? 0) > 0) {
      // recall lives on ↑ only while the field has something to recall
      out.splice(Math.max(1, out.length - 1), 0, ['↑', t('hint.history', undefined, locale)])
    }
    if (state.runActive) {
      // esc cancels the live run; with nothing running it does nothing here,
      // so the row is added rather than permanently taking space
      out.splice(Math.max(1, out.length - 1), 0, ['esc', cancelLabel(locale, state.runItems ?? 1)])
    }
  }

  return out
}
