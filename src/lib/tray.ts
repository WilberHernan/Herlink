import {formatSpeed, truncate} from './format.js'
import {getActiveLocale, t, type Locale} from './i18n.js'
import type {ItemStateStatus} from './queue.js'
import type {DownloadProgress} from './ytdlp.js'
import {statusLabel} from './status.js'

/**
 * The background tray: the jobs you left running, under the home screen's
 * footer. It answers one question at a glance — "what is still moving?" — and
 * deliberately answers nothing else. No paths, no modal, no per-file
 * announcement: the people who use this know where the files land.
 *
 * Shape is one line per job, plus a second muted line only when a job failed
 * (a ✗ with no reason is a dead end; the reason is the whole message).
 */
export type TrayEntry = {
  id: string
  url: string
  title?: string
  status: ItemStateStatus
  progress?: DownloadProgress
  error?: string
}

export type TrayTone = 'working' | 'queued' | 'done' | 'failed'

export type TrayRow = {
  id: string
  tone: TrayTone
  /**
   * Always a number, never absent: a finished job keeps its bar at 100% and a
   * failed one keeps the fill it reached. Blanking the column when a job ended
   * left a hole where the bar had been, with the ✓ floating at its left edge.
   */
  percent: number
  label: string
  /**
   * Right-aligned, and always about the same thing: what this row is doing
   * right now. Speed while it moves, "en cola" before it starts, ✓ / ✗ after
   * it ends — the mark belongs at the end of the name, not in front of the bar.
   */
  tail: string
  /** second line, only for a failure: why */
  detail?: string
}

const MARK: Partial<Record<TrayTone, string>> = {done: '✓', failed: '✗'}

/**
 * The tray's own captions. The downloads screen can afford "reintentando…"
 * because it owns a whole line; here the value column is nine cells wide, and
 * an ellipsis in the middle of a word reads like a rendering bug.
 */
const SHORT_META: Record<string, [es: string, en: string]> = {
  refreshing: ['reintento', 'retry'],
  processing: ['convirtiendo', 'converting'],
  'audio-fallback': ['audio', 'audio'],
}

const shortMeta = (status: ItemStateStatus, locale: Locale): string => {
  const pair = SHORT_META[status]
  return pair ? (locale === 'en' ? pair[1] : pair[0]) : ''
}

const toneOf = (status: ItemStateStatus): TrayTone => {
  if (status === 'done') return 'done'
  if (status === 'error') return 'failed'
  if (status === 'queued') return 'queued'
  return 'working'
}

/** Playlist downloads report progress per part; the bar shows the whole job. */
export function percentOf(progress: DownloadProgress | undefined): number | undefined {
  if (!progress) return undefined
  if (progress.playlist && progress.playlist.total > 0) {
    return (progress.playlist.done + progress.playlist.fraction) / progress.playlist.total
  }
  if (!progress.totalBytes) return undefined
  return progress.downloadedBytes / progress.totalBytes
}

export function trayRows(
  entries: readonly TrayEntry[],
  limit: number,
  locale: Locale = getActiveLocale(),
): {rows: TrayRow[]; hidden: number} {
  // a cancelled job is not background work: the user stopped it on purpose and
  // nothing was produced, so a ✗ here would announce a failure that never
  // happened — "me lo cancelaste" is not news
  const built: TrayRow[] = entries
    .filter(entry => entry.status !== 'cancelled')
    .map(entry => {
    const tone = toneOf(entry.status)
    const live = percentOf(entry.progress)
    // done pins the bar full; everything else shows the fill it actually has,
    // so a failed job leaves a bar that says where it stopped
    const percent = tone === 'done' ? 1 : (live ?? 0)
    // the title is the human name; the url is the fallback while yt-dlp has
    // not told us one yet — never an empty row
    const label = entry.title?.trim() || entry.url
    let tail = ''
    if (tone === 'working') tail = entry.progress?.speed ? formatSpeed(entry.progress.speed) : shortMeta(entry.status, locale)
    else if (tone === 'queued') tail = statusLabel('queued', locale)
    else tail = MARK[tone] ?? ''
    return {
      id: entry.id,
      tone,
      percent,
      label,
      tail,
      detail: tone === 'failed' && entry.error ? entry.error : undefined,
    }
  })

  if (limit <= 0) return {rows: [], hidden: built.length}

  // the budget is terminal rows, and a failure costs two of them: count lines,
  // not jobs, or the tray overflows exactly when something went wrong
  const rows: TrayRow[] = []
  let lines = 0
  for (const [index, row] of built.entries()) {
    const cost = row.detail ? 2 : 1
    // a job that is not the last one on the list may leave a "+N more" line
    // behind it, and that line is part of the same budget
    const reserve = index + 1 < built.length ? 1 : 0
    if (lines + cost + reserve > limit) break
    rows.push(row)
    lines += cost
  }
  return {rows, hidden: built.length - rows.length}
}

/**
 * How many tray rows the home screen can afford. The tray is the first thing
 * to give rows back: the logo, the input and the keys are the screen, the tray
 * is a strip. Three is the ceiling — the queue runs at most three at a time,
 * so more rows would be a list, and this is not a list screen.
 *
 * The strip is pinned under the keys, so it only needs rows that the page is
 * not already using: from 40 rows up there is room for the first one.
 */
/**
 * Splits the queue into its two views: the run the user is watching and the
 * background module (/fondo). One queue, two screens — a row belongs to
 * exactly one of them, so a job sent to the background can never paint a row
 * over the run in front of you, and a run you are watching is not something
 * /fondo has to report on.
 *
 * Insertion order is kept on both sides: the run reads top-down as it was
 * submitted, and the module keeps the order the jobs were detached in.
 */
export function splitViews<T>(
  items: ReadonlyMap<string, T>,
  detached: ReadonlySet<string>,
): {run: Array<[string, T]>; background: Array<[string, T]>} {
  const run: Array<[string, T]> = []
  const background: Array<[string, T]> = []
  for (const entry of items) {
    if (detached.has(entry[0])) background.push(entry)
    else run.push(entry)
  }
  return {run, background}
}

/**
 * Rows the dedicated background screen can give its jobs. It is a screen, not a
 * strip over the input, so it pays only for the compact chrome and keeps the
 * rest: enough for a queue that outgrew the parallel limit, never so many that
 * the list pushes the keys off screen.
 */
export const backgroundLimit = (termRows: number): number => Math.max(2, Math.min(12, termRows - 26))

/** The bar plus its percent field: ProgressBar draws both. */
export const TRAY_BAR_WIDTH = 10
export const TRAY_BAR_COLUMNS = TRAY_BAR_WIDTH + 5

/**
 * Two columns, and only two: the label, and a short right-aligned value. The
 * meta column is dropped before the label is squeezed to nothing — on a narrow
 * pane the name of the job matters more than its speed.
 */
export function trayWidths(width: number): {label: number; meta: number} {
  const meta = width >= 54 ? 12 : 0
  // the bar starts at column 0 now that the marker moved to the end
  const fixed = TRAY_BAR_COLUMNS + 2
  const label = Math.max(10, width - fixed - (meta > 0 ? meta + 2 : 0))
  return {label, meta}
}

/** The "+N more" line, or '' when everything is on screen. */
export function trayMore(hidden: number, locale: Locale = getActiveLocale()): string {
  return hidden > 0 ? t('tray.more', {count: hidden}, locale) : ''
}

export const truncateLabel = (row: TrayRow, width: number): string => truncate(row.label, width)
