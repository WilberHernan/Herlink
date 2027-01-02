import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import os from 'node:os'
import path from 'node:path'
import {Box, Text, useApp, useInput, useWindowSize, type Key} from 'ink'
import {BackgroundScreen} from './components/background-screen.js'
import {ChoiceMenu, CommandMenu, COMMAND_SLOT_ROWS, type PaletteChoice} from './components/command-menu.js'
import {FullScreen} from './components/fullscreen.js'
import {ListScreen, listLimit} from './components/list-screen.js'
import {PulseDots} from './components/pulse-dots.js'
import {Logo, PRODUCT_NAME, ROSE_ROWS} from './components/logo.js'
import {Panel} from './components/panel.js'
import {ProgressBar} from './components/progress-bar.js'
import {ScrollableList, deriveScrollIndex, type ItemProps} from './components/scrollable-list.js'
import {AboutScreen, Signature} from './components/about-screen.js'
import {fitShortcuts, Shortcuts} from './components/shortcuts.js'
import {TextInput} from './components/text-input.js'
import {UnderlineInput, underlineButtonWidth} from './components/underline-input.js'
import {UpdateScreen} from './components/update-screen.js'
import {clickTargetAt, findFrameRow, frameRowSpan, type ClickTarget} from './lib/click-map.js'
import {footerHints} from './lib/footer.js'
import {clampCommandIndex, isCommandQuery, matchCommands, nextCommandIndex, type Command} from './lib/commands.js'
import {canAutoUpdate, checkAppUpdate, detectInstallMethod, installRootFor, type LatestRelease} from './lib/app-update.js'
import {reduceEntriesKey, type EntriesKeyEvent} from './lib/playlist-selection.js'
import {layoutHelp} from './lib/help-doc.js'
import {type UpdateScreenState, updateLines, updateView} from './lib/update-view.js'
import {saveConfig} from './lib/config.js'
import {
  getActiveLocale,
  hints,
  isLocale,
  LOCALE_ENDONYMS,
  LOCALES,
  localeName,
  setActiveLocale,
  t,
  type Locale,
} from './lib/i18n.js'
import {deleteDownload, doneOpenTarget, formatDownloadRow, listDownloads, type DownloadFile} from './lib/downloads.js'
import {checkOnline, connectionKind, networkGate, type ConnectionKind} from './lib/network.js'
import {formatBytes, formatDuration, formatSpeed, shortenPath, truncate, wrapText} from './lib/format.js'
import {
  aboutBlocks,
  aboutDocWidth,
  aboutLimit,
  ABOUT_SIGNATURE_GAP,
  ABOUT_TOP_AIR,
  clampScroll,
  layoutAbout,
  REPO_URL,
} from './lib/about.js'
import {isFinished} from './lib/status.js'
import {backgroundLimit, splitViews} from './lib/tray.js'
import {openFile, openUrl} from './lib/open-url.js'
import {addToHistory, loadHistory} from './lib/history.js'
import {detectPlatform, isProbablyUrl} from './lib/platforms.js'
import {sanitizeAnsi} from './lib/sanitize.js'
import {
  acquireWakeLock,
  isTermux,
  releaseWakeLock,
  resolveOutDir,
} from './lib/termux.js'
import {prepareStorageDir} from './lib/storage.js'
import {useMouseClick, type MouseEventKind} from './lib/use-mouse-click.js'
import {isThemeMode, THEME_MODES, ThemeProvider, type ThemeMode, useTheme} from './theme.js'
import {
  createParallelQueue,
  type DoneInfo,
  type ItemStateStatus,
  type Outcome,
  type QueueItem,
} from './lib/queue.js'
export type {Outcome} from './lib/queue.js'
import {
  newQueueItemId,
  type QueueFile,
  type QueuePersistence,
  type StoredQueueItem,
} from './lib/queue-store.js'
import {failedToQueueItems, type FailurePersistence} from './lib/failed.js'
import {
  buildChoices,
  effectiveNoUpdate,
  ensureYtDlp,
  findAria2c,
  prepareAria2cShim,
  resolveJsRuntime,
  findFfmpeg,
  isBundledBinary,
  maybeSelfUpdate,
  playlistOptions,
  probePlaylistEntries,
  type PlaylistEntryInfo,
  type Access,
  type Aria2cStatus,
  type DownloadChoice,
  type DownloadProgress,
  type FfmpegStatus,
  type PostprocessStage,
  type SearchResult,
  type VideoInfo,
  searchVideos,
} from './lib/ytdlp.js'

// SelectInput sentinel values for the playlist options (REQ-018): multiple
// playlist choices map to negative values -(i + 1) for index i (so -1, -2, ...),
// which can never collide with the non-negative real choice indexes.
const choiceValueFor = (playlistIndex: number) => -(playlistIndex + 1)

const choiceLabel = (choice: DownloadChoice) => `${choice.kind === 'audio' ? '♪ ' : '▶ '}${choice.label}`

/**
 * Picker options — REQ-018: a playlist URL shows ONLY the playlist
 * options (MAX / 360p / AUDIO plus the 9.2 entry-picker lead-in), hiding the single-video "Actual · MAX (1)” and
 * "Audio · mp3" rows (a playlist never matches the "1 video / 1 file" mental
 * model those labels promise). A plain video shows the single-video choices.
 * The two sets are never shown together.
 *
 * Gating happens here, not in buildChoices, on purpose: buildChoices also
 * feeds the queue's per-entry bestChoice for a max-quality playlist download,
 * which must keep its explicit `-S vcodec:avc` / `--merge-output-format mp4`
 * args. Only the picker is filtered; the download path stays untouched.
 */
export function pickerOptions(
  info: VideoInfo,
  ffmpeg?: FfmpegStatus,
): {choices: DownloadChoice[]; playlists: DownloadChoice[]; ffmpegBroken: boolean} {
  // a warning, never a filter: ffmpeg's absence must not remove choices
  const ffmpegBroken = ffmpeg?.available === false
  const playlists = playlistOptions(info, ffmpeg)
  if (playlists.length > 0) return {choices: [], playlists, ffmpegBroken}
  return {choices: buildChoices(info, ffmpeg), playlists: [], ffmpegBroken}
}

function ChoiceIndicator() {
  return (
    <Box marginRight={1}>
      <Text> </Text>
    </Box>
  )
}

function ChoiceItem({isSelected, label}: ItemProps) {
  const theme = useTheme()
  return (
    <Text
      bold={isSelected}
      color={isSelected ? theme.text : theme.muted}
      backgroundColor={isSelected ? theme.selection : undefined}
    >
      {label}
    </Text>
  )
}

// explicit blank lines — empty <Box height={1}/> spacers can collapse, and
// ink boxes default to flexShrink=1, so spacers are the first thing yoga
// crushes when content overflows the terminal
export const Gap = ({lines = 1}: {lines?: number}) => (
  <Box flexDirection="column" flexShrink={0}>
    {Array.from({length: lines}, (_, i) => (
      <Text key={i}> </Text>
    ))}
  </Box>
)

/**
 * Blank lines between the screen content and the footer shortcuts (REQ-044).
 *
 * Extracted because the done screen cannot be rendered in a test: App's init
 * runs in effects that never flush outside a real terminal, so every
 * renderToString starts back on input. The decision itself is still worth
 * pinning — REQ-029 set this to zero on done, and the reason it gave
 * ("the block already grows into the air") turned out to be false.
 *
 * The done screen used to be the exception (zero, with the block supplying its
 * own tail). It is not one anymore: identical gaps are what makes the shortcuts
 * land in the same place on every screen.
 */
export const footerGapLines = (screen: Screen): number =>
  // The input keeps one slot more than the rest: that is the palette area (one
  // line of air, the rows, one more), so opening the menu fills space that was
  // already blank and neither the URL row nor the shortcuts move.
  //
  // Every other screen gets the same four lines. The done screen used to get
  // zero and supply its own tail inside the block, which left its shortcuts in
  // a different place from every other screen — it read as misaligned.
  screen === 'input' ? COMMAND_SLOT_ROWS : 4

/**
 * Terminal height below which the rose logo (17 rows) is replaced by a single
 * "Herlink" line. Measured against the tallest screen (done): with the logo the
 * footer needs 33 rows, so at 32 and below the shortcuts were clipped off. The
 * compact line keeps the name and the click-to-home target without spending the
 * rows the footer needs.
 */
export const LOGO_MIN_ROWS = 33

/** True when the full logo does not fit and the compact name line is used. */
export const logoIsCompact = (termRows: number): boolean => termRows < LOGO_MIN_ROWS

/**
 * Screens that browse content instead of running a download. The about and
 * update screens belong here for layout reasons, not for their data: they show
 * a document, not a list, but they are read the same way — no welcome tagline
 * above them, and the rose only when the room it costs leaves enough lines for
 * the content.
 */
export const isListScreen = (screen: Screen): boolean =>
  screen === 'history' ||
  screen === 'files' ||
  screen === 'background' ||
  screen === 'about' ||
  screen === 'update' ||
  screen === 'entries' ||
  screen === 'help'

/**
 * Below this height a list screen drops the rose. The full layout needs the
 * 20-row logo plus ~29 rows of chrome, so 36 is the first height where the
 * rose and at least five entries fit with the footer on screen.
 */
export const LIST_FULL_MIN_ROWS = 36

/**
 * The list screens keep the rose when there is room for it. They drop the
 * tagline (welcome copy, not a table header) and, below LIST_FULL_MIN_ROWS,
 * the rose too: on a 40-row terminal the old full layout pushed the hints off
 * screen, and on 24 rows it cannot fit at all.
 */
export const usesCompactHeader = (screen: Screen, termRows: number): boolean =>
  logoIsCompact(termRows) || (isListScreen(screen) && termRows < LIST_FULL_MIN_ROWS)

/** 3.1: one flat search hit — title first, then the metadata that identifies it. */
export const formatSearchRow = (result: SearchResult, width: number): string => {
  const title = result.title.replace(/_/g, ' ')
  const meta = [
    result.uploader,
    result.duration === undefined ? undefined : formatDuration(result.duration),
  ]
    .filter(Boolean)
    .join(' · ')
  return truncate(meta ? `${title} · ${meta}` : title, width)
}

// 3.1: the input doubles as a search bar. A handful of rows under it keeps the
// home screen quiet instead of turning a query into another full-screen page.
export const SEARCH_INPUT_LIMIT = 5
export const SEARCH_DEBOUNCE_MS = 250
const SEARCH_MIN_QUERY = 2

export const searchQueryReady = (query: string): boolean => query.trim().length >= SEARCH_MIN_QUERY

/** Which result is highlighted and where the visible window starts. */
export type SearchCursor = {index: number; scroll: number}

/**
 * One arrow step of the search cursor. Kept pure so a whole key burst can be
 * applied in order in tests: the component feeds each functional state update
 * the previous cursor, which is what keeps a held key from collapsing.
 */
export function nextSearchCursor(
  prev: SearchCursor,
  delta: -1 | 1,
  count: number,
  limit = SEARCH_INPUT_LIMIT,
): SearchCursor {
  if (count <= 0) return {index: 0, scroll: 0}
  const index = nextCommandIndex(prev.index, delta, count)
  const scroll = deriveScrollIndex(index, limit, count, prev.scroll)
  return {index, scroll}
}

/** The clamped visible slice plus its absolute start index, for rendering. */
export function searchWindow<T>(
  results: T[],
  cursor: SearchCursor,
  limit = SEARCH_INPUT_LIMIT,
): {start: number; rows: T[]} {
  const start = Math.min(cursor.scroll, Math.max(0, results.length - limit))
  return {start, rows: results.slice(start, start + limit)}
}

export type SearchKey = {
  ctrl?: boolean
  input?: string
  upArrow?: boolean
  downArrow?: boolean
  return?: boolean
  escape?: boolean
}

export type SearchKeyAction = 'toggle' | 'close' | 'up' | 'down' | 'pick'

/** Pure keyboard contract, so the keys that own the input are pinned by tests. */
export const searchKeyAction = (key: SearchKey, hasResults: boolean): SearchKeyAction | undefined => {
  if (key.ctrl && key.input === 'g') return 'toggle'
  if (key.escape) return 'close'
  if (key.upArrow && hasResults) return 'up'
  if (key.downArrow && hasResults) return 'down'
  // ↵ is consumed even with no hits: falling through would submit the query
  // as a URL and show "not a link" over the search results.
  if (key.return) return 'pick'
  return undefined
}

// C9/C10/C11: the compact per-item progress line — percentage, downloaded/total
// bytes, speed and a live ETA — centered under the title|bar row.
//
// REQ-045: the line is built from its non-empty segments only, and every
// segment except the last is padded to a fixed width. The old version joined
// all three unconditionally, which broke in the state every download starts
// in — before a speed and an ETA exist:
//
//   "4.8 MB de 9.5 MB  ·              ·              "
//
// Two separators with nothing between them, and `eta.padEnd(12)` leaving 14
// invisible trailing columns. Because the line is centered, that trailing
// width pushed the visible text 7 columns LEFT of true center, so the row
// visibly jumped sideways the moment the ETA appeared.
//
// Padding the interior slots keeps each `·` at a fixed column, so the line
// still does not jitter as values tick; padding the last one is what broke the
// centering, so it is never padded. `bytes.padStart(8)` was a no-op — the
// formatted byte string is never shorter than 8 — and is gone with the rest.
//
// REQ-050, then REQ-051, then REQ-052: "parte 1/2" is gone, a percentage was
// put in its place, and now that is gone too — the user wants the line to be
//
//   "6.7 MB de 6.7 MB  ·  833 KB/s"
//
// and nothing else. The percentage was never missing from the screen: the bar
// directly above this line already draws it, so the text was saying it twice.
const META_SLOT_WIDTH = 10

// REQ-055: the gap between a row's text and its pulse. One space is the
// pulse's own inter-dot rhythm, so a single space made the group read as one
// more dot slot glued to the last word. Four columns give the pulse a clear
// breath of its own without turning it into a separate column.
/** Every run item occupies three rows, whatever its status: a probing dot is
 *  one row and a downloading item is three, and the centred page would lift
 *  and drop the whole screen on every transition. */
const ITEM_ROWS = 3

const PULSE_TEXT_GAP = '    '

/**
 * The pulse that means "working, nothing to show yet". It is rendered from two
 * places — the placeholder that covers the gap between a submit and the queue's
 * first event, and the real row once that event lands — and both must be the
 * SAME element. Anything two pixels off (a centred box instead of a top-aligned
 * one, a different width) turns the hand-off into a visible second load: the
 * dots blink out and reappear one row higher.
 */
function ProbingRow({width}: {width: number}) {
  const theme = useTheme()
  return (
    <Box alignItems="center" justifyContent="center" width={width}>
      <Text color={theme.accent}>
        <PulseDots color={theme.accent} />
      </Text>
    </Box>
  )
}

export function downloadMeta(progress: DownloadProgress): string {
  // REQ-050: formatBytes(0) is '' on purpose — an empty progress cell reads
  // better than "0 B" when there is no total to compare against. Inside this
  // line the total IS known, so the pair would render as " de 6.7 MB" with a
  // hole where the amount should be. Fall back to 0 B here only; formatBytes
  // keeps its own contract for the cell that wants the blank.
  const downloaded = formatBytes(progress.downloadedBytes) || '0 B'
  const bytes = progress.totalBytes
    ? `${downloaded} ${t('ui.of')} ${formatBytes(progress.totalBytes)}`
    : formatBytes(progress.downloadedBytes)
  // Which segments get a fixed slot, and why. The speed is short and bounded,
  // so padding it holds its `·` on one column. The byte count is NOT padded:
  // its width genuinely varies with the download, and forcing it into a slot
  // would add a wide blank gap before the separator instead of separating
  // anything. Whatever ends up last is never padded, since trailing width is
  // invisible and would push a centered line off-centre.
  //
  // REQ-053: the ETA segment is gone. The user saw it flicker — "restante"
  // appearing on one tick and vanishing on the next, so the centred line
  // changed width and the row jumped sideways. yt-dlp reports the ETA as NA on
  // the ticks it cannot compute, so the field was genuinely absent half the
  // time. Latching the value in the progress parser (lib/ytdlp.ts) fixes the
  // class of bug; the user asked for the two-segment line, so the ETA leaves.
  const segments: Array<{text: string; slot: boolean}> = []
  segments.push({text: bytes, slot: false})
  if (progress.speed) segments.push({text: formatSpeed(progress.speed), slot: true})
  return segments
    .map((segment, index) => {
      const isLast = index === segments.length - 1
      return segment.slot && !isLast ? segment.text.padEnd(META_SLOT_WIDTH) : segment.text
    })
    .join('  ·  ')
}

/** -o wins over the ~/Downloads default (D12); the Termux effect is skipped when an override is set. */
export function resolveInitialOutDir(outDirOverride: string | undefined, homeDir: string): string {
  return outDirOverride ?? path.join(homeDir, 'Downloads')
}

// ── T4a: pure helpers shared by the screens rewrite (D5/D9/D10) ─────────────

/** Screen model replacing the phase enum (D4) — 'error' is gone: failures are
 * per-item rows in done (REQ-par-016). */
export type Screen =
  | 'input'
  | 'picker'
  | 'downloads'
  | 'done'
  | 'history'
  | 'files'
  | 'background'
  | 'about'
  | 'update'
  | 'welcome'
  | 'entries'
  | 'help'

/** One row of the downloads screen, keyed by itemId in insertion order (D5). */
export type ItemState = {
  status: ItemStateStatus
  url: string
  title?: string
  progress?: DownloadProgress
  /** Named post-processing phase, only while status is `processing`. */
  stage?: PostprocessStage
  error?: string
}

/** What the done screen renders — heading, sub line and every failed item's
 * error (REQ-par-015/016, D10). */
export type DoneSummary = {heading: string; sub: string; errors: string[]}

/**
 * Aggregates the finished run into done-screen copy. The four goldens are
 * verbatim from the sequential build (REQ-par-015): 1 file → singular, N →
 * plural; cancelled → ✗ Cancelado with kept-files or none. Every failed item's
 * error is surfaced, never only errors[0] (REQ-par-016).
 */
export function doneSummary(done: DoneInfo, locale: Locale = getActiveLocale()): DoneSummary {
  const {filepaths, cancelled} = done
  // the same failure said twice (first attempt + audio fallback) is one line
  // of news, not two — exact repeats collapse, order preserved (7.5)
  const errors = [...new Set(done.errors)]
  if (cancelled) {
    return {
      heading: t('done.cancelledHeading', undefined, locale),
      sub:
        filepaths.length > 0
          ? t('done.cancelledKept', undefined, locale)
          : t('done.cancelledNone', undefined, locale),
      errors: [...errors],
    }
  }
  if (errors.length > 0) {
    const partial = filepaths.length > 0
    return {
      heading: t(partial ? 'done.partialHeading' : 'done.failedHeading', undefined, locale),
      sub: t(partial ? 'done.partialKept' : 'done.partialNone', undefined, locale),
      errors: [...errors],
    }
  }
  return {
    heading:
      filepaths.length > 1
        ? t('done.okHeadingMany', {count: filepaths.length}, locale)
        : t('done.okHeadingOne', undefined, locale),
    sub: t(filepaths.length > 1 ? 'done.okSubMany' : 'done.okSubOne', undefined, locale),
    errors: [...errors],
  }
}

// valid status edges fired by the parallel driver (D5, REQ-par-006 s2): the
// picker cancel and abort paths settle with no errors, so probing and picking
// may go straight to done; 'queued' → 'queued' is the idempotent row-creation
// event emitted by start() right after the map entry is created. processing →
// processing covers a multi-entry playlist with per-entry ffmpeg merges;
// refreshing → processing is the fresh-extraction retry landing straight in
// the merge step (queue.ts runItem retry path); refreshing → refreshing is the
// SECOND retry announcing itself again (DEFAULT_MAX_RETRY_ATTEMPTS is 3, and
// onRetry fires once per attempt — without this edge the second retry crashed
// the whole app); refreshing → audio-fallback is the DRM-blocked video stream
// retrying once as audio-only; downloading → audio-fallback is the same edge
// taken on the first failure, where MED-3 skips the refresh entirely.
// probing → downloading is a restored queue item:
// its stored choice survives the restart, so the probe skips the picker and
// goes straight to the download.
const VALID_TRANSITIONS: Record<ItemStateStatus, readonly ItemStateStatus[]> = {
  queued: ['queued', 'probing', 'cancelled'],
  probing: ['picking', 'downloading', 'done', 'error', 'cancelled'],
  picking: ['downloading', 'done', 'error', 'cancelled'],
  downloading: ['processing', 'refreshing', 'audio-fallback', 'done', 'error', 'cancelled'],
  processing: ['processing', 'refreshing', 'downloading', 'done', 'error', 'cancelled'],
  refreshing: ['refreshing', 'downloading', 'processing', 'audio-fallback', 'done', 'error', 'cancelled'],
  'audio-fallback': ['processing', 'done', 'error', 'cancelled'],
  done: [],
  error: [],
  cancelled: [],
}

// statuses that may receive a progress tick
const PROGRESS_STATUSES: readonly ItemStateStatus[] = ['downloading', 'processing', 'refreshing', 'audio-fallback']

/**
 * Pure reducer for one downloads-screen row (D5). Applies the driver's status
 * events (onItemState) and progress ticks (onProgress) to the item's ItemState,
 * throwing on an impossible transition — a wiring bug in T4b surfaces as a loud
 * error instead of a silently corrupted row.
 */
export function itemStateTransition(
  prev: ItemState,
  event:
    | ItemStateStatus
    | {type: 'progress'; progress: DownloadProgress}
    | {type: 'title'; title: string}
    | {type: 'stage'; stage: PostprocessStage},
): ItemState {
  if (typeof event === 'object') {
    if (event.type === 'progress') {
      if (!PROGRESS_STATUSES.includes(prev.status)) {
        throw new Error(`invalid itemStateTransition: progress event in status ${prev.status}`)
      }
      return {...prev, progress: event.progress}
    }
    if (event.type === 'stage') {
      if (prev.status !== 'processing') {
        throw new Error(`invalid itemStateTransition: stage event in status ${prev.status}`)
      }
      return {...prev, stage: event.stage}
    }
    // title event: stash the probe title on the row
    return {...prev, title: event.title}
  }
  if (!VALID_TRANSITIONS[prev.status].includes(event)) {
    throw new Error(`invalid itemStateTransition: ${prev.status} → ${event}`)
  }
  // A stage belongs to `processing`; any other status owns no stage.
  return event === 'processing' ? {...prev, status: event} : {...prev, status: event, stage: undefined}
}

/**
 * Paints one item event onto the downloads rows — but only for the run that
 * currently owns the screen.
 *
 * A cancelled (or replaced) queue keeps emitting while its children abort: the
 * item ids restart at `item-0` for every queue, so a late `cancelled` from the
 * dead run landed on the *new* run's first row and stole its URL. That is how
 * resubmitting after a cancel ended up showing "✗ Cancelado" for a link the
 * user had just asked for. Events from a superseded run are dropped whole.
 */
export function applyItemState(
  prev: Map<string, ItemState>,
  event: {itemId: string; status: ItemStateStatus; stage?: PostprocessStage},
  opts: {current: boolean; takeUrl?: () => string | undefined},
): Map<string, ItemState> {
  if (!opts.current) return prev
  const row = prev.get(event.itemId)
  if (!row) {
    const url = opts.takeUrl?.()
    if (url === undefined) return prev
    return new Map(prev).set(event.itemId, {status: event.status, url})
  }
  const next = itemStateTransition(row, event.status)
  const staged = event.stage ? itemStateTransition(next, {type: 'stage', stage: event.stage}) : next
  return new Map(prev).set(event.itemId, staged)
}

/** An init attempt was aborted by the user (ESC), not failed. */
export class InitCancelled extends Error {
  name = 'InitCancelled'
  constructor() {
    super(t('queue.initCancelled'))
  }
}

/**
 * Init-once memoization (D9, REQ-par-021): get() caches the run() promise, so
 * a second submit mid-init awaits the SAME pending promise (one yt-dlp
 * download / self-update per startup). A rejected init clears the cache (next
 * get() retries fresh); reset() forces a fresh run on demand.
 *
 * Cancellation is owned HERE, not by a controller the caller keeps around.
 * The caller used to hold the AbortController and abort it on every ESC, which
 * broke the second submit for good: init had already finished and was cached,
 * so the factory never ran again to hand out a fresh signal, and the stale
 * aborted controller made every later submit look cancelled. Now cancel() can
 * only ever touch an attempt that is still in flight, and a settled attempt
 * clears its controller immediately.
 */
export function createCachedInit<T>(
  run: (signal: AbortSignal) => Promise<T>,
): {get: () => Promise<T>; reset: () => void; cancel: () => void} {
  let cached: Promise<T> | undefined
  let inFlight: AbortController | undefined
  return {
    get: () => {
      if (!cached) {
        const controller = new AbortController()
        inFlight = controller
        const promise = run(controller.signal).finally(() => {
          // a settled attempt has nothing left to abort
          if (inFlight === controller) inFlight = undefined
        })
        cached = promise
        // identity guard: an older rejection must not clear a newer promise
        // started after an explicit reset()
        promise.catch(() => {
          if (cached === promise) cached = undefined
        })
      }
      return cached
    },
    reset: () => {
      cached = undefined
    },
    cancel: () => {
      inFlight?.abort()
    },
  }
}

/**
 * Where the app goes when one picker closes (REQ-par-005): the last open
 * picker returning to the run leaves the picker frame — an empty picker
 * screen would render just the logo and hints with no progress rows.
 */
/**
 * ^c with work in flight asks once. The rule is small enough to test and too
 * important to leave inside a handler: a background job is invisible work, and
 * the first keypress must not be the decision that destroys it.
 */
export function exitAction(armed: boolean, busy: number): 'exit' | 'arm' {
  return armed || busy === 0 ? 'exit' : 'arm'
}

/**
 * Where the screen goes when a run drains. Three rules, and each one is a
 * regression waiting to happen:
 *
 * - a run the user aborted before a single file landed goes HOME: "No se
 *   descargó ningún archivo" over something they just cancelled reads as a
 *   failure they caused, and there is nothing to read;
 * - a run left in the background never takes the screen back — the tray is
 *   where it reports;
 * - anything else surfaces the done summary, including a run that finished
 *   while the user was typing.
 */
export function finishScreen(
  done: {cancelled: boolean; aborted?: boolean; filepaths: readonly string[]},
  state: {background: boolean; stayOnInput: boolean},
): Screen | 'keep' {
  if (done.cancelled && done.aborted && done.filepaths.length === 0) return 'input'
  return state.background || state.stayOnInput ? 'keep' : 'done'
}

/** The background-finish heads-up (9.5): a run that ended while the user
 * was elsewhere earns a beep and a footer line, never a screen. Nothing to
 * report (clean abort before the first byte) stays silent by design. */
export function pendingNoticeText(counts: {files: number; errors: number}): string {
  return counts.errors > 0
    ? t('run.partialNotice', {files: counts.files, errors: counts.errors})
    : t('run.doneNotice', {count: counts.files})
}

export function runFinishedNotice(done: {
  cancelled: boolean
  filepaths: readonly string[]
  errors?: readonly string[]
}): string | undefined {
  const files = done.filepaths.length
  const errors = done.errors?.length ?? 0
  if (files === 0 && errors === 0) return undefined
  return pendingNoticeText({files, errors})
}

/** Terminal bell: one BEL byte. On the raw stream Ink never counts it as a
 * cell, so the frame stays clean; terminals turn it into the audible ping
 * the user asked for (9.5). */
export const RUN_FINISH_BELL = '\x07'

export function screenAfterPickerClose(
  remainingPickers: number,
  current: Screen,
  origin: Screen = 'downloads',
): Screen {
  // a pick answered from the home screen goes back home: the run was left in
  // the background on purpose, and closing the picker is not a reason to
  // reopen the progress screen the user walked away from
  return remainingPickers === 0 && current === 'picker' ? origin : current
}

/**
 * Where ESC-cancel lands after closing pickers. Deliberately NOT
 * screenAfterPickerClose: a cancel must return to the START (input), never to
 * the run/done screens where a stale "Descargado" summary could render. A real
 * pick (screenAfterPickerClose) goes to the run; a cancel goes home. Sibling
 * pickers still showing → stay on the picker.
 */
export function screenAfterPickerCancel(remainingPickers: number): Screen {
  return remainingPickers > 0 ? 'picker' : 'input'
}

/**
 * Wheel event → picker cursor step: wheel-up scrolls TOWARD the first choice
 * (index 0, i.e. −1), wheel-down toward the higher choices (+1). Clicks move
 * nothing — their path is the existing text hit-testing (clickTargetAt).
 */
export function pickerWheelStep(kind: MouseEventKind): -1 | 0 | 1 {
  switch (kind) {
    case 'wheel-up':
      return -1
    case 'wheel-down':
      return 1
    default:
      return 0
  }
}

/**
 * Splits one submit value into the plausible URLs it carries — a single paste
 * may bring several links separated by whitespace (REQ-par-001).
 */
export function splitSubmittedUrls(value: string): string[] {
  return value
    .trim()
    .split(/\s+/)
    .filter(url => isProbablyUrl(url))
}

/**
 * B5: the same value can't enqueue twice across keypresses — trim + unique,
 * order preserved (a second Enter in the startingRef window would otherwise
 * duplicate a pending URL on the join/retry path).
 */
export function dedupeUrls(urls: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const url of urls) {
    const normalized = url.trim()
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized)
      result.push(normalized)
    }
  }
  return result
}

/**
 * B6/7.2: the done screen lists filepaths below the errors. The list is a
 * window, not a cut: a 300-video playlist run shows as many rows as the
 * terminal can hold and the rest stay reachable with the arrow keys, so no
 * finished file is only ever announced as "+N more".
 *
 * `visible` keeps the old floor of five rows on short terminals, and the
 * offset is clamped here so a stale scroll position can never open a window
 * past the end of the list.
 */
export function filepathWindow(
  filepaths: string[],
  termRows: number,
  offset = 0,
): {shown: string[]; start: number; end: number; total: number; visible: number} {
  const visible = Math.max(5, termRows - 34)
  const total = filepaths.length
  const start = Math.max(0, Math.min(offset, Math.max(0, total - visible)))
  const shown = filepaths.slice(start, start + visible)
  return {shown, start, end: start + shown.length, total, visible}
}

/** One scroll step for the done-screen file list, clamped to its real range. */
export function nextDoneScroll(current: number, delta: number, total: number, visible: number): number {
  return Math.max(0, Math.min(current + delta, Math.max(0, total - visible)))
}

/**
 * After a rejected submit (the queue never accepted the links), the input is
 * restored to the submitted value — unless the user already typed something
 * new while the attempt was in flight, which must never be clobbered.
 */
export function restoreAfterRejectedSubmit(current: string, rejectedValue: string): string {
  return current.trim() === '' ? rejectedValue : current
}

/** queue.json's record, back into the queue's entry, without the probe result. */
export function storedToQueueItem(item: StoredQueueItem): QueueItem {
  return {
    id: item.id,
    url: item.url,
    paused: item.paused,
    ...(item.playlistIndex === undefined ? {} : {playlistIndex: item.playlistIndex}),
    ...(item.choice === undefined ? {} : {choice: item.choice}),
    ...(item.options === undefined ? {} : {options: item.options}),
  }
}

/** The queue's entry, back to the record the file stores (the inverse mapping). */
export function queueItemToStored(item: QueueItem): StoredQueueItem {
  if (!item.id) throw new Error('a queued item needs a durable id before it can be stored')
  return {
    id: item.id,
    url: item.url,
    paused: item.paused ?? false,
    ...(item.playlistIndex === undefined ? {} : {playlistIndex: item.playlistIndex}),
    ...(item.choice === undefined ? {} : {choice: item.choice}),
    ...(item.options === undefined ? {} : {options: item.options}),
  }
}

/** The ids a restored queue must keep paused until the user resumes them. */
export function pausedItemIds(items: StoredQueueItem[]): ReadonlySet<string> {
  return new Set(items.filter(item => item.paused).map(item => item.id))
}

/**
 * queue.json's records, back into queue entries. `pausedIds` is the live
 * intent: an item the user already resumed before the queue existed must start
 * now, even though the file still says it was paused.
 */
export function restoredQueueItems(
  items: StoredQueueItem[],
  pausedIds: ReadonlySet<string>,
): QueueItem[] {
  return items.map(item => storedToQueueItem({...item, paused: item.paused && pausedIds.has(item.id)}))
}

export type PauseAction = 'release' | 'resume-paused' | 'release-and-resume' | 'hold'

/** What a terminal item state means for the failed history. */
export type FailureRecordAction = 'clear' | 'record' | 'forget'

export function failureRecordAction(status: ItemStateStatus): FailureRecordAction | undefined {
  if (status === 'done') return 'clear'
  if (status === 'error') return 'record'
  if (status === 'cancelled') return 'forget'
  return undefined
}

/** What `p` means in this state: one key, four states, no dead end. */
export function pauseAction(held: boolean, pausedCount: number): PauseAction {
  if (held) return pausedCount > 0 ? 'release-and-resume' : 'release'
  return pausedCount > 0 ? 'resume-paused' : 'hold'
}

/** Injectable so the gate can be tested without a network or /proc. */
export type NetworkCheckDeps = {
  connectionKind?: () => Promise<ConnectionKind>
  checkOnline?: () => Promise<boolean>
}

/**
 * The one question a run asks before its first link (2.6). The facts are read
 * once, here — never polled and never re-checked per item. A blocked start is
 * a held queue with a reason, not a run of failed items.
 */
export async function runStartNetworkState(
  wifiOnly: boolean,
  deps: NetworkCheckDeps = {},
): Promise<{held: boolean; warning?: string}> {
  const kind = await (deps.connectionKind ?? connectionKind)()
  // the transport already answers when wifi-only is on a data link — spending
  // the online timeout there would only delay a message we already have
  const wifiBlocked = wifiOnly && (kind === 'cellular' || kind === 'tethering')
  const online = wifiBlocked ? false : await (deps.checkOnline ?? checkOnline)()
  const gate = networkGate(wifiOnly, kind, online)
  if (!gate.blocked) return {held: false}
  return {
    held: true,
    warning: gate.reason === 'offline' ? t('ui.networkOffline') : t('ui.networkWifiOnly'),
  }
}

// The words for a job's state live in lib/status.ts: the downloads screen and
// the background tray must not invent two vocabularies for the same job.
export {stageLabel, statusLabel} from './lib/status.js'
import {stageLabel, statusLabel} from './lib/status.js'

// Exported for its test: the hint rows are user-facing copy, and they drifted
// once already (REQ-042). A render test cannot reach the picker without a full
// yt-dlp init, and copy that no test can see is copy that rots again.
export const HINTS: Record<Screen, Array<[string, string]>> = hints('es')

// everything the first submit needs before a queue can exist (D9)
// outDir is resolved here too (Termux shared-storage is async) so the queue
// is created with the FINAL destination, not a stale ~/Downloads (race fix)
type InitContext = {ytdlp: string; ffmpeg: FfmpegStatus; noUpdate: boolean; outDir: string; aria2c: Aria2cStatus; aria2cShimDir?: string; jsRuntime?: string}
type CachedInit<T> = ReturnType<typeof createCachedInit<T>>

type AppProps = {
  initialUrls?: string[]
  /** One startup sentence (today: where a corrupt queue went). */
  initialWarning?: string
  /** What the CLI loaded from queue.json before Ink took the terminal. */
  initialQueue?: QueueFile
  /** Omitted by tests and any path that must not write to disk. */
  queuePersistence?: QueuePersistence
  /** Record terminal failures and clear them when the same link succeeds. */
  failurePersistence?: FailurePersistence
  initialLanguage?: Locale
  /** 3.1: `herlink search <query>` — run once on mount, then show the hits. */
  initialSearch?: {query: string; limit?: number}
  clipboardUrl?: string
  initialThemeMode?: ThemeMode
  outDirOverride?: string
  resume?: boolean
  /** Jar, browser cookies and their user agent, shared by probe and download. */
  access?: Access
  embedMetadata?: boolean
  embedThumbnail?: boolean
  embedSubs?: boolean
  aria2c?: boolean
  limitRate?: string
  playlistItems?: string
  concurrentFragments?: number
  impersonate?: string
  player?: string
  filenameTemplate?: string
  /** 3.4: cut specs and the opt-in precise cut, per download. */
  sections?: string[]
  preciseCut?: boolean
  subs?: string
  noUpdate?: boolean
  retries?: number
  fragmentRetries?: number
  retrySleep?: string
  socketTimeout?: number
  downloadArchive?: string
  breakOnExisting?: boolean
  sponsorblockRemove?: string
  sponsorblockMark?: string
  extraArgs?: string[]
  /** 2.6: --wifi-only > config.json > off. Undefined means off. */
  wifiOnly?: boolean
  /** 2.6: injectable probes, so a held run can be tested offline. */
  networkCheck?: NetworkCheckDeps
  onOutcome: (outcome: Outcome) => void
  /** Current package version (for the first-run / what's-new marker). */
  appVersion?: string
  /** Last dismissed version from config. */
  initialSeenVersion?: string
}

export function App({initialThemeMode = 'warm', initialLanguage, ...props}: AppProps) {
  const [themeMode, setThemeMode] = useState(initialThemeMode)
  // A palette choice is a decision, not a toggle, so it is written down: the
  // next run opens with the theme the user picked instead of the default.
  const selectTheme = useCallback((mode: ThemeMode) => {
    setThemeMode(mode)
    void saveConfig({theme: mode})
  }, [])
  const [language, setLanguage] = useState<Locale>(initialLanguage ?? getActiveLocale())
  // The palette updates the process locale AND the persisted config, so the lib
  // layer (yt-dlp warnings, queue errors) speaks the same language as the
  // interface without threading a locale through every call.
  const selectLanguage = useCallback((next: Locale) => {
    setLanguage(next)
    setActiveLocale(next)
    void saveConfig({language: next})
  }, [])

  return (
    <ThemeProvider mode={themeMode}>
      <AppContent {...props} selectTheme={selectTheme} selectLanguage={selectLanguage} language={language} />
    </ThemeProvider>
  )
}

/**
 * The done screen's content block (REQ-par-029).
 *
 * REQ-045: the picker's container, so the block centres inside the height it
 * is given. It replaces the pair of equal flexGrow spacers this used to be
 * bracketed by (REQ-par-029), which split the leftover space above and below
 * the content — so the block's y-position moved as the content grew, and both
 * spacers collapsed to nothing once the terminal filled up, gluing the summary
 * to the filepath. Adapted from the 2026-08-30 "wip done-screen centering"
 * stash. The spacers bracketed errors AND filepaths together, because B6 moved
 * the errors first, so the whole block is what gets centred.
 *
 * With a windowed list (7.2) the layout degrades to "content fills the screen"
 * rather than overflowing, which is why the footer can also drop its fixed gap
 * on this screen.
 *
 * Extracted from AppContent so it can actually be rendered in a test. The done
 * screen is unreachable through renderToString: App's init runs in effects that
 * never flush outside a real terminal, so every render starts back on input.
 */
export function DoneBlock({
  doneInfo,
  termRows,
  termCols = 80,
  scrollOffset = 0,
}: {
  doneInfo: DoneInfo
  termRows: number
  /** Terminal width: paths shorten to it instead of wrapping at phone size (7.5). */
  termCols?: number
  scrollOffset?: number
}) {
  const theme = useTheme()
  const doneSummaryInfo = doneSummary(doneInfo)
  return (
    // REQ-047: the SAME plain container the input screen uses, so FullScreen
    // centres this block the way it centres the start screen.
    //
    // This box used to carry flexGrow={1} and bracket its content with two more
    // flexGrow spacers, centring itself on top of the centering FullScreen
    // already does. The two fought: the block landed high in the terminal
    // instead of on the input screen's line, which is what made the summary
    // read as cramped and out of step with the screen before it. One
    // centring, owned by one component.
    //
    // The blank lines the user asked for are CONTENT, not spacers, so they
    // travel with the block: the REQ-044 Gap after the summary, and the
    // REQ-046 gap before the footer. They hold at any terminal height because
    // Gap is flexShrink={0}. Nothing here needs to know the terminal size.
    <Box flexDirection="column" alignItems="center">
      <Text>
        <Text bold color={doneInfo.cancelled || doneSummaryInfo.errors.length > 0 ? theme.error : theme.success}>
          {doneInfo.cancelled || doneSummaryInfo.errors.length > 0 ? '✗ ' : '✓ '}
        </Text>
        <Text bold color={theme.accent}>{doneSummaryInfo.heading.replace(/^[✓✗]\s*/, '')}{'. '}</Text>
        <Text color={theme.muted}>{doneSummaryInfo.sub}</Text>
      </Text>
      {/* REQ-044: a real blank line between the summary and what follows. The
          Gap is the whole reason a spacer is not enough — flexShrink={0} keeps
          this line alive through the overflow that crushes a bare spacer. */}
      <Gap />
      {/* B6: errors come FIRST — they are the signal; filepaths are context */}
      {doneSummaryInfo.errors.map((error, index) => (
        // one line per error: the full text lives in the failed history, and
        // at phone width a wrapped error pushes the footer off-screen (7.5)
        <Text key={index} color={theme.error} wrap="truncate">
          {truncate(`✗ ${sanitizeAnsi(error)}`, Math.max(10, termCols - 2))}
        </Text>
      ))}
      {(() => {
        // B6/7.2: the filepath list is a window, so a huge playlist run never
        // pushes the summary off-screen and still every file is reachable.
        const {shown, start, end, total, visible} = filepathWindow(
          doneInfo.filepaths,
          termRows,
          scrollOffset,
        )
        return (
          <>
            {shown.map((filepath, index) => (
              // two files may resolve to the same path (same title from
              // different urls) — a unique key keeps the map stable
              <Text key={`${filepath}-${index}`} color={theme.muted} dimColor>
                {shortenPath(filepath, os.homedir(), Math.min(60, Math.max(20, termCols - 2)))}
              </Text>
            ))}
            {total > visible ? (
              <Text color={theme.muted}>
                {t('ui.fileRange', {start: start + 1, end, total})}
              </Text>
            ) : null}
          </>
        )
      })()}
    </Box>
  )
}

function AppContent({
  initialUrls,
  initialWarning,
  initialQueue,
  queuePersistence,
  failurePersistence,
  clipboardUrl,
  outDirOverride,
  resume,
  access,
  embedMetadata,
  embedThumbnail,
  embedSubs,
  aria2c,
  limitRate,
  playlistItems,
  concurrentFragments,
  impersonate,
  player,
  filenameTemplate,
  sections,
  preciseCut,
  subs,
  noUpdate,
  retries,
  fragmentRetries,
  retrySleep,
  socketTimeout,
  downloadArchive,
  breakOnExisting,
  sponsorblockRemove,
  sponsorblockMark,
  extraArgs,
  wifiOnly,
  networkCheck,
  onOutcome,
  selectTheme,
  selectLanguage,
  language,
  initialSearch,
  appVersion,
  initialSeenVersion,
}: {
  initialUrls?: string[]
  initialWarning?: string
  initialQueue?: QueueFile
  queuePersistence?: QueuePersistence
  failurePersistence?: FailurePersistence
  clipboardUrl?: string
  /** 3.1: `herlink search <query>` — run once on mount, then show the hits. */
  initialSearch?: {query: string; limit?: number}
  outDirOverride?: string
  resume?: boolean
  /** Jar, browser cookies and their user agent, shared by probe and download. */
  access?: Access
  embedMetadata?: boolean
  embedThumbnail?: boolean
  embedSubs?: boolean
  aria2c?: boolean
  limitRate?: string
  playlistItems?: string
  concurrentFragments?: number
  impersonate?: string
  player?: string
  filenameTemplate?: string
  /** 3.4: cut specs and the opt-in precise cut, per download. */
  sections?: string[]
  preciseCut?: boolean
  subs?: string
  noUpdate?: boolean
  retries?: number
  fragmentRetries?: number
  retrySleep?: string
  socketTimeout?: number
  downloadArchive?: string
  breakOnExisting?: boolean
  sponsorblockRemove?: string
  sponsorblockMark?: string
  extraArgs?: string[]
  wifiOnly?: boolean
  networkCheck?: NetworkCheckDeps
  onOutcome: (outcome: Outcome) => void
  selectTheme: (mode: ThemeMode) => void
  selectLanguage: (locale: Locale) => void
  language: Locale
  /** Current package version, used for the first-run / what's-new marker. */
  appVersion?: string
  /** Last version whose welcome panel was dismissed, from config. */
  initialSeenVersion?: string
}) {
  const theme = useTheme()
  const {exit} = useApp()
  const {columns: termCols, rows: termRows} = useWindowSize()
  const [seenVersion, setSeenVersion] = useState(initialSeenVersion)
  const [screen, setScreen] = useState<Screen>(
    initialUrls?.length || (initialQueue?.items.length ?? 0) > 0
      ? 'downloads'
      : !initialSearch && appVersion && initialSeenVersion !== appVersion
        ? 'welcome'
        : 'input',
  )
  // one row per link, keyed by itemId in insertion order (D5)
  const [items, setItems] = useState<Map<string, ItemState>>(new Map())
  // Ids that belong to the background module (/fondo). The queue is one, the
  // views are two: a run you sent behind the home screen is not part of the
  // next run you watch, and it must never paint a row there. Everything in
  // `items` minus this set is the current run; this set alone is /fondo.
  const [detachedIds, setDetachedIds] = useState<ReadonlySet<string>>(() => new Set<string>())
  const [doneInfo, setDoneInfo] = useState<DoneInfo>()
  // 7.2: offset of the done screen's file window (see filepathWindow). Reset
  // whenever a run finishes or the screen is left, so a new summary always
  // opens at its first file.
  const [doneScroll, setDoneScroll] = useState(0)
  // 3.1: the same input turns into a search bar with ^g. While it is in that
  // mode the value is a query, not a URL, and live results sit under the field.
  const [searchMode, setSearchMode] = useState(Boolean(initialSearch))
  const [urlInput, setUrlInput] = useState(initialSearch?.query ?? '')
  // Cursor and its visible window live in one state object on purpose: arrow
  // bursts (a held key or one pasted escape sequence) queue several functional
  // updates, and each one receives the previous cursor, so a burst walks one
  // row per press instead of every press reading the same stale closure.
  const [searchCursor, setSearchCursor] = useState({index: 0, scroll: 0})
  const searchIndex = searchCursor.index
  // slash palette: cursor inside the match list, cursor inside a list screen,
  // and the listing captured when the files screen opened
  const [commandIndex, setCommandIndex] = useState(0)
  // Submenu opened in place of the command list (theme, language). The cursor
  // is separate so going back to the commands does not shift their highlight.
  const [paletteMenu, setPaletteMenu] = useState<'theme' | 'language'>()
  const [paletteChoiceIndex, setPaletteChoiceIndex] = useState(0)
  const [listIndex, setListIndex] = useState(0)
  // 3.1: the candidate list is data, not downloads. Nothing is queued until
  // the user picks a row, and a failed search stays on screen as an empty
  // state rather than hijacking the input field.
  const [searchResults, setSearchResults] = useState<SearchResult[]>([])
  const [searchLoading, setSearchLoading] = useState(Boolean(initialSearch))
  const [searchError, setSearchError] = useState<string>()
  const [files, setFiles] = useState<DownloadFile[]>([])
  const [filesDir, setFilesDir] = useState('')
  // one-file delete is a two-step action: `d` arms the selected row, Enter
  // deletes it, Esc backs out. Destroying a file by accident is not recoverable
  // here, so the second step is not optional. (There is no delete-all.)
  const [armedDelete, setArmedDelete] = useState<string>()
  const [deleteNotice, setDeleteNotice] = useState<string>()
  // opening a file can fail where there is no visible footer leading to say
  // so (files/done): one transient notice, cleared by the next keypress
  const [openNotice, setOpenNotice] = useState<string>()
  // about: a document, so it scrolls instead of selecting rows
  const [aboutScroll, setAboutScroll] = useState(0)
  const [repoNotice, setRepoNotice] = useState<string>()
  // -o override wins; ~/Downloads default, then shared storage on Termux once
  // resolveOutDir lands (effect below is skipped when the override is set)
  const [outDir, setOutDir] = useState(() => resolveInitialOutDir(outDirOverride, os.homedir()))
  const [history, setHistory] = useState(loadHistory)
  // oldest open picker (FIFO); undefined when no item is waiting (REQ-par-005)
  const [pickerItemId, setPickerItemId] = useState<string>()
  // controlled picker cursor — drives the ScrollableList viewport from the
  // wheel and the keys; highlightRef mirrors it for the click/↵-hint paths
  const [pickerActiveIndex, setPickerActiveIndex] = useState(0)
  // 9.2: the playlist entry picker. Its marks ride back to the strategy
  // picker on entriesSelectionRef and attach to the resolved choice.
  const [entriesItemId, setEntriesItemId] = useState<string>()
  const [entriesState, setEntriesState] = useState<
    | {phase: 'loading'}
    | {phase: 'error'}
    | {
        phase: 'ready'
        entries: PlaylistEntryInfo[]
        marked: number[]
        cursor: number
        scroll: number
        range: string | null
        jump: string
      }
  >()
  const entriesSelectionRef = useRef(new Map<string, number[]>())
  const entriesLoadRef = useRef(0)
  const [warning, setWarning] = useState<string | undefined>(initialWarning)
  // 5.5: a newer release, if one exists. The check runs in the background after
  // the first frame; a slow or offline network never holds the interface. It
  // also drives the availability dot on the name line and the palette row.
  const [updateRelease, setUpdateRelease] = useState<LatestRelease>()
  // The update screen owns its own state: a forced check can still be running
  // while the rest of the app is usable.
  const [updateState, setUpdateState] = useState<UpdateScreenState>({kind: 'checking'})
  // A failed "open the release notes" is a line on that screen, never a crash.
  const [updateLinkNotice, setUpdateLinkNotice] = useState<string>()
  // The document scrolls: at 40x24 the command and the release URL outgrow the
  // window. Same wheel/j-k model as the about page.
  const [updateScroll, setUpdateScroll] = useState(0)
  // 9.6: ? anywhere opens the shortcuts document; its scroll is its own
  const [helpScroll, setHelpScroll] = useState(0)
  const helpReturnRef = useRef<Screen>('input')
  // Only the latest forced check may write its result: `r` can be pressed while
  // the previous request is still in flight.
  const updateCheckRef = useRef(0)
  // a confirmed in-app update (9.1) rides out through the unmount outcome:
  // the screen asks, exit() tears Ink down, run.tsx applies and relaunches
  const applyRequestRef = useRef<
    | {method: 'git' | 'npm-global' | 'portable'; version: string; root?: string; portable?: {url: string; sha256: string}}
    | undefined
  >(undefined)
  // ^c with work in flight arms instead of exiting: background jobs are
  // invisible work, and killing them on the first keypress is not a decision
  // the user can take back
  const [exitArmed, setExitArmed] = useState(false)
  // 9.5: a run that finished in the background leaves this line in the footer
  // (with the bell) instead of ever taking the screen. Typing dismisses it.
  const [runNotice, setRunNotice] = useState<string | undefined>(() =>
    initialQueue?.pendingNotice ? pendingNoticeText(initialQueue.pendingNotice) : undefined,
  )
  const screenAtFinishRef = useRef<Screen | undefined>(undefined)
  // A held queue survives the restart as held: the rows are there, nothing
  // starts until the user releases it.
  const [held, setHeld] = useState(initialQueue?.held ?? false)
  // A restored item marked paused is skipped by the queue. This is the app's
  // mirror of that intent, so `p` can resume it and the footer can name the
  // direction the key will take.
  const [pausedIds, setPausedIds] = useState<ReadonlySet<string>>(() =>
    pausedItemIds(initialQueue?.items ?? []),
  )
  // what startup must replay, read once — re-reading the prop after a rerender
  // would resurrect items the user already cancelled this session
  const resumeRef = useRef<StoredQueueItem[]>(initialQueue?.items ?? [])

  const itemsRef = useRef(items)
  itemsRef.current = items
  const detachedRef = useRef<ReadonlySet<string>>(detachedIds)
  detachedRef.current = detachedIds
  const queueRef = useRef<ReturnType<typeof createParallelQueue> | undefined>(undefined)
  const heldRef = useRef(held)
  heldRef.current = held
  const pausedIdsRef = useRef(pausedIds)
  pausedIdsRef.current = pausedIds
  const initRef = useRef<CachedInit<InitContext> | undefined>(undefined)
  // resolved once init completes — the picker reads it to know if ffmpeg is
  // present (decides whether to offer mp3/merge options; BUG-3)
  const ffmpegRef = useRef<FfmpegStatus | undefined>(undefined)
  // resolves each open picker's choiceFor promise once the user answers; esc
  // resolves with 'cancel' so only that item skips (REQ-par-009)
  const pickersRef = useRef(new Map<string, (choice: DownloadChoice | 'cancel') => void>())
  const pickInfosRef = useRef(new Map<string, VideoInfo>())
  // what the failed history needs when an item ends: the row's url, options and
  // the choice it actually used, not the screen's copy of them
  const failureMetaRef = useRef(
    new Map<string, {item: QueueItem; title?: string; attempts: number; reason?: string}>(),
  )
  // itemId whose choiceFor is about to fire — set by the 'picking' event
  const pickForRef = useRef<string | undefined>(undefined)
  // urls whose queue.start() has not yet emitted the row-creating event; the
  // driver emits synchronously inside start(), before the app knows itemId, so
  // the FIFO pairs each emitted row with its url in order
  const pendingUrlsRef = useRef<string[]>([])
  // one startItems may be mid-init; a second submit joins it instead of
  // creating a second queue (Termux resolveOutDir can refire this effect)
  const startingRef = useRef(false)
  const pendingJoinRef = useRef<string[]>([])
  // initialUrls are submitted exactly once; on Termux the async outDir
  // resolution recreates startItems and would otherwise re-enqueue them
  const initialSubmittedRef = useRef(false)
  // 3.1: a live search cancels the previous request on every keystroke. The ref
  // holds the in-flight controller so Esc and a fresh query can both stop it.
  const searchAbortRef = useRef<AbortController | undefined>(undefined)
  const highlightRef = useRef(0) // choice under the cursor, for the ↵ hint click
  const submittedRef = useRef<string[]>([])
  // A1: the picker-cancel path goes home (input) while the run continues; its
  // onAllDone must NOT yank the user back to a done screen. Every other finish
  // (mid-run join, ESC-cancel, natural drain) surfaces the done summary.
  const stayOnInputRef = useRef(false)
  // the run left the downloads screen, so its finish belongs to the tray and
  // must never take the screen away from what the user is typing
  const backgroundRef = useRef(false)
  // where the picker was opened from: a pick answered while the user is home
  // returns home, not to the progress screen they walked away from
  const pickerOriginRef = useRef<Screen>('input')
  const screenRef = useRef<Screen>(screen)
  screenRef.current = screen
  // work that is still moving: what ^c would destroy, and what the tray exists
  // to keep visible
  const busyCount = Array.from(items.values()).filter(item => !isFinished(item.status)).length
  // Two views of one queue. The run screen owns what the user is watching;
  // /fondo owns what they sent behind it. A row is in exactly one of them, so
  // a background job can never paint a row over the run in front of you.
  const views = splitViews(items, detachedIds)
  const runEntries = views.run
  const trayEntries = views.background.map(([id, item]) => ({id, ...item}))
  // which run owns the downloads rows: a cancelled queue keeps emitting for a
  // moment while its children abort, and those events must not paint over a
  // run the user has already started again
  const runGenRef = useRef(0)

  const columns = termCols > 0 ? termCols : 80
  const boxWidth = Math.max(14, Math.min(64, columns - 6))
  const contentWidth = Math.max(10, Math.min(columns - 4, 78))
  // Lists share the input/palette column (boxWidth caps at 64) instead of
  // spanning the full content width: the header is centered, and a table that
  // runs edge to edge under it reads left-heavy on a wide terminal.
  const listWidth = Math.min(contentWidth, boxWidth)
  // picker: panel takes ~45% of content width, clamped for readability
  const pickerPanelWidth = Math.max(28, Math.min(44, Math.round(contentWidth * 0.45)))
  // below ~56 columns the panel's 28-column floor leaves the info column
  // under 24 cols and the title wraps mid-word; the picker stacks instead (7.5)
  const pickerStacked = contentWidth - pickerPanelWidth < 24
  // picker list cap respects the terminal height: the logo (~19 rows) + header
  // + hints claim roughly 30 rows, so the visible list shrinks on short
  // terminals (never more than the old hard-coded 8, never below 3), keeping
  // the highlight on screen instead of scrolling off below the fold
  const pickerListLimit = Math.max(3, Math.min(8, termRows - 30))
  // download rows: progress bar and title truncation scale with width
  const progressBarWidth = Math.max(10, Math.min(20, Math.round(columns * 0.18)))
  // title + two spaces + gauge + percent field always fit the box on one line
  const downloadTitleMax = Math.max(16, boxWidth - progressBarWidth - 8)

  // a leading slash opens the palette below the input — except in search mode,
  // where the field is a query and slash is an ordinary character in it
  const commandMenuOpen = !searchMode && isCommandQuery(urlInput)
  // The theme command reports the live mode, so removing the footer hint does
  // not hide which palette is active.
  const commandMatches = matchCommands(urlInput, language).map(command => {
    if (command.menu === 'theme') {
      const current = t(`theme.${theme.mode}`, undefined, language)
      return {...command, description: t('cmd.themeCurrent', {mode: current}, language)}
    }
    if (command.menu === 'language') {
      return {...command, description: t('cmd.languageCurrent', {language: localeName(language)}, language)}
    }
    return command
  })
  const activeCommandIndex = clampCommandIndex(commandIndex, commandMatches.length)
  // Options of the open submenu; empty when no submenu is open.
  const paletteChoices: PaletteChoice[] =
    paletteMenu === 'theme'
      ? THEME_MODES.map(mode => ({
          value: mode,
          label: t(`theme.${mode}`, undefined, language),
          current: mode === theme.mode,
        }))
      : paletteMenu === 'language'
        ? LOCALES.map(value => ({value, label: LOCALE_ENDONYMS[value], current: value === language}))
        : []
  const activeChoiceIndex = clampCommandIndex(paletteChoiceIndex, paletteChoices.length)

  // binary + ffmpeg init happens once per process, cached across runs
  const getInit = useCallback((): CachedInit<InitContext> => {
    if (!initRef.current) {
      // A3: ESC during init aborts this attempt. The signal belongs to the
      // attempt (createCachedInit owns the controller), so a finished init can
      // never leave an aborted signal behind for the next submit to trip over.
      initRef.current = createCachedInit<InitContext>(async signal => {
        const checkAborted = () => {
          if (signal.aborted) throw new InitCancelled()
        }
        // init status is no longer surfaced to the UI (quiet startup); the
        // CLI path still streams it to stderr via its own onStatus callback
        const ytdlp = await ensureYtDlp(() => {}, signal)
        checkAborted()
        // herlink manages freshness of the bundled copy: silent -U once per run
        // (D11, REQ-020/021) and --no-update in probe/download args (REQ-022);
        // --no-update opts out; failure never blocks startup
        const bundled = isBundledBinary(ytdlp)
        const noUpdate_ = effectiveNoUpdate(noUpdate ?? false, ytdlp)
        if (!noUpdate && bundled) {
          await maybeSelfUpdate(ytdlp)
          checkAborted()
        }
        const ffmpeg = await findFfmpeg()
        checkAborted()
        // REQ-032: only probe for aria2c when it was asked for — the check is a
        // spawn, and the flag is opt-in
        const aria2cStatus: Aria2cStatus = aria2c ? await findAria2c() : {available: false}
        checkAborted()
        // I line-buffer aria2c through a stdbuf shim so its readout ticks
        // arrive live; without it every tick sits in the pipe until exit
        const aria2cShimDir = aria2cStatus.available ? await prepareAria2cShim() : undefined
        checkAborted()
        // I lend yt-dlp my own node when no deno is around: herlink only runs
        // on node >= 22, which yt-dlp accepts when told explicitly, and the
        // resolver asks the binary itself before trusting the flag
        const jsRuntime = (await resolveJsRuntime(ytdlp)).arg
        checkAborted()
        // resolve the Termux download dir INSIDE init, before the queue exists:
        // the old async effect raced queue creation, leaving the queue bound to
        // stale ~/Downloads even after shared-storage resolved (initialSubmittedRef
        // blocked the effect re-run). Freeze the real destination here.
        let outDir_ = outDir
        if (isTermux() && !outDirOverride) {
          const {dir, hint} = await resolveOutDir()
          checkAborted()
          outDir_ = dir
          if (hint) process.stderr.write(hint + '\n')
        }
        const requestedDir = outDir_
        const storage = await prepareStorageDir(requestedDir, {allowFallback: !outDirOverride})
        checkAborted()
        outDir_ = storage.dir
        const sizeMb = Math.floor(storage.availableBytes / (1024 * 1024))
        if (storage.issue === 'notWritable') {
          setWarning(t('storage.notWritable', {dir: storage.realPath}))
        } else if (storage.issue === 'lowSpace') {
          setWarning(t('storage.lowSpace', {size: sizeMb, dir: storage.realPath}))
        } else if (storage.usedFallback) {
          setWarning(t('storage.fallback', {preferred: requestedDir, dir: storage.realPath}))
        }
        ffmpegRef.current = ffmpeg
        setOutDir(outDir_)
        return {ytdlp, ffmpeg, noUpdate: noUpdate_, outDir: outDir_, aria2c: aria2cStatus, aria2cShimDir, jsRuntime}
      })
    }
    return initRef.current
  }, [noUpdate, outDir, outDirOverride])

  // a failed save must not take the run down: the download is the work, the
  // file is the memory of it. Say it once on the warning line and keep going.
  // The cause is deliberately not interpolated: it is an internal English
  // string (often with an absolute path), not interface copy.
  const persist = useCallback((operation: () => Promise<void>) => {
    operation().catch(() => setWarning(t('ui.queueSaveFailed')))
  }, [])

  // the failed history is a side record, exactly like the queue: losing it
  // never takes the download down. Say it once and keep going.
  const persistFailure = useCallback((operation: () => Promise<void>) => {
    operation().catch(() => setWarning(t('ui.failedSaveFailed')))
  }, [])

  // the store's record of an item: choice and options, never the probe result
  const rememberQueued = useCallback(
    (entries: QueueItem[]) => {
      if (!queuePersistence) return
      for (const entry of entries) {
        if (!entry.id) continue
        const record = queueItemToStored(entry)
        persist(() => queuePersistence.add(record))
      }
    },
    [persist, queuePersistence],
  )

  // appends links to the live queue, or creates the queue on the first submit;
  // resolves true when the queue accepted the urls (false on init failure)
  const startItems = useCallback(
    async (
      urls: string[],
      resumedItems: StoredQueueItem[] = [],
      options: {preserveWarning?: boolean} = {},
    ): Promise<boolean> => {
      // A startup notice (a quarantined queue) belongs to the first automatic
      // resume too; a user submit is a new action and clears the stale line.
      if (!options.preserveWarning) setWarning(undefined)
      // A1: any submit re-enters the run UI — a finished run must surface its
      // done summary, not stay hidden on the input screen
      stayOnInputRef.current = false
      const existing = queueRef.current
      if (existing) {
        // REQ-par-001: back at the input mid-run, more links join the SAME pool.
        // A1: a submit is a foreground action — the loader has to show while the
        // link is probed, exactly like the first submit of the run did. The row
        // then joins the queue on screen; detaching with ↵ or ^f sends it back
        // to the tray.
        backgroundRef.current = false
        setScreen('downloads')
        // work that is still moving owns its url: a retry must not start a
        // second download beside a row that is already running. Terminal rows
        // (done/error/cancelled) do not block their url.
        const liveUrls = new Set(
          [...itemsRef.current.values()]
            .filter(row => row.status !== 'done' && row.status !== 'error' && row.status !== 'cancelled')
            .map(row => row.url),
        )
        const added: QueueItem[] = []
        for (const entry of [
          ...restoredQueueItems(resumedItems, pausedIdsRef.current),
          ...dedupeUrls(urls).map(url => ({url, id: newQueueItemId()})),
        ]) {
          if (liveUrls.has(entry.url)) continue
          liveUrls.add(entry.url)
          added.push(entry)
        }
        submittedRef.current.push(...added.map(entry => entry.url))
        enqueue(existing, added)
        rememberQueued(added)
        for (const entry of added) {
          if (entry.id) failureMetaRef.current.set(entry.id, {item: entry, attempts: 1})
        }
        return true
      }
      if (startingRef.current) {
        // second submit while init is pending — join after the first queue exists
        pendingJoinRef.current.push(...dedupeUrls(urls))
        return true
      }
      startingRef.current = true
      backgroundRef.current = false
      setScreen('downloads')
      // a new run starts from a clean sheet: the previous run's rows are not
      // part of it. Without this, "✗ Cancelado" from the last cancelled run
      // stayed on screen under every retry and read as a fresh failure. The
      // background rows stay: they are a different run, still moving.
      setItems(keepBackgroundRows)
      setDoneInfo(undefined)
      setDoneScroll(0)
      submittedRef.current = []
      pendingUrlsRef.current = []
      try {
        // A3: an ESC during init aborts the attempt itself, so this rejects
        // with InitCancelled and the catch below restores the input. No flag to
        // inspect here: a finished init can no longer be "cancelled" at all.
        const init = await getInit().get()
        const netState = await runStartNetworkState(wifiOnly ?? false, networkCheck)
        if (netState.held) {
          // 2.6: no link at start means a held queue, never a run of failures.
          // The existing pause control is how the user starts it once back.
          heldRef.current = true
          setHeld(true)
          if (queuePersistence) persist(() => queuePersistence.setHeld(true))
          if (netState.warning) setWarning(netState.warning)
        }
        const merged = pendingJoinRef.current.length > 0 ? dedupeUrls([...urls, ...pendingJoinRef.current]) : dedupeUrls(urls)
        pendingJoinRef.current = []
        const entries: QueueItem[] = [
          ...restoredQueueItems(resumedItems, pausedIdsRef.current),
          ...merged.map(url => ({url, id: newQueueItemId()})),
        ]
        submittedRef.current.push(...entries.map(entry => entry.url))
        for (const entry of entries) {
          if (entry.id) failureMetaRef.current.set(entry.id, {item: entry, attempts: 1})
        }
        ffmpegRef.current = init.ffmpeg
        const gen = ++runGenRef.current
        const queue = createParallelQueue({
          ytdlp: init.ytdlp,
          outDir: init.outDir,
          ffmpeg: init.ffmpeg,
          aria2c: init.aria2c,
          aria2cShimDir: init.aria2cShimDir,
          jsRuntime: init.jsRuntime,
          limitRate,
          playlistItems,
          concurrentFragments,
          impersonate,
          resume,
          access,
          embedMetadata,
          embedThumbnail,
          embedSubs,
          filenameTemplate,
          subs,
          noUpdate: init.noUpdate,
          retries,
          fragmentRetries,
          retrySleep,
          socketTimeout,
          downloadArchive,
          breakOnExisting,
          sponsorblockRemove,
          sponsorblockMark,
          extraArgs,
          sections,
          preciseCut,
          held: heldRef.current,
          onNetworkHold: () => {
            if (runGenRef.current !== gen) return
            // the pool held itself; the UI must agree or the footer would keep
            // offering "pause" while nothing can start
            heldRef.current = true
            setHeld(true)
            if (queuePersistence) persist(() => queuePersistence.setHeld(true))
            setWarning(t('ui.networkDropped'))
          },
          onItemState: (itemId, status, stage) => {
            if (runGenRef.current !== gen) return
            const meta = failureMetaRef.current.get(itemId)
            const failureAction = failureRecordAction(status)
            if (status === 'refreshing' && meta) meta.attempts += 1
            if (failureAction === 'clear' && meta) {
              failureMetaRef.current.delete(itemId)
              if (failurePersistence) {
                persistFailure(() => failurePersistence.clear(meta.item.url))
              }
            }
            if (failureAction === 'forget') failureMetaRef.current.delete(itemId)
            if (failureAction === 'record' && meta) {
              failureMetaRef.current.delete(itemId)
              if (failurePersistence) {
                persistFailure(() =>
                  failurePersistence.record({
                    url: meta.item.url,
                    title: meta.title,
                    reason: meta.reason ?? t('failed.unknownReason'),
                    attempts: meta.attempts,
                    choice: meta.item.choice,
                    options: meta.item.options,
                  }),
                )
              }
            }
            // the store holds waiting work, not results: a terminal row is
            // removed so the next start does not replay a finished download
            if (status === 'done' || status === 'error' || status === 'cancelled') {
              if (queuePersistence) persist(() => queuePersistence.remove(itemId))
            }
            // the 'picking' event precedes the choiceFor callback; stash the
            // itemId so choiceFor knows which row its picker belongs to
            if (status === 'picking') pickForRef.current = itemId
            setItems(prev =>
              applyItemState(prev, {itemId, status, stage}, {
                current: runGenRef.current === gen,
                takeUrl: () => pendingUrlsRef.current.shift(),
              }),
            )
          },
          onItemError: (itemId, message) => {
            if (runGenRef.current !== gen) return
            const meta = failureMetaRef.current.get(itemId)
            if (meta) meta.reason = message
            setItems(prev => {
              const row = prev.get(itemId)
              if (!row) return prev
              // the tray prints this under the ✗: a failure with no reason is
              // a dead end, and there is no done screen to go read
              return new Map(prev).set(itemId, {...row, error: sanitizeAnsi(message)})
            })
          },
          onTitle: (itemId, title) => {
            if (runGenRef.current !== gen) return
            const meta = failureMetaRef.current.get(itemId)
            if (meta) meta.title = title
            setItems(prev => {
              const row = prev.get(itemId)
              if (!row) return prev
              // B8: yt-dlp titles can carry ANSI color — strip before storing
              return new Map(prev).set(itemId, itemStateTransition(row, {type: 'title', title: sanitizeAnsi(title)}))
            })
          },
          onProgress: (itemId, progress) => {
            if (runGenRef.current !== gen) return
            setItems(prev => {
              const row = prev.get(itemId)
              if (!row) return prev
              return new Map(prev).set(itemId, itemStateTransition(row, {type: 'progress', progress}))
            })
          },
          onItemChoice: (itemId, choice) => {
            if (runGenRef.current !== gen) return
            const meta = failureMetaRef.current.get(itemId)
            if (meta) meta.item = {...meta.item, choice}
            // write the decision, not the format list: a resume must reproduce
            // the download the user already chose
            if (queuePersistence) persist(() => queuePersistence.patch(itemId, {choice}))
          },
          choiceFor: async info => {
            const itemId = pickForRef.current
            pickForRef.current = undefined
            if (!itemId) return 'cancel'
            pickInfosRef.current.set(itemId, info)
            // H2: always render the picker when a pick is answerable — the old
            // `prev === 'input' ? prev : 'picker'` guard prevented the picker
            // from rendering when the user had previously cancelled a picker and
            // returned to input (stayOnInputRef=true).  That left the picker
            // promise registered but never resolved → pendingPicks stuck →
            // onAllDone never fired → run parked.  Reset stayOnInputRef here: a
            // fresh picker means the user is answering a pick, not staying home,
            // so onAllDone must surface the done summary when the run finishes.
            stayOnInputRef.current = false
            pickerOriginRef.current = screenRef.current
            setScreen('picker')
            return new Promise(resolve => {
              pickersRef.current.set(itemId, resolve)
              setPickerItemId(prev => prev ?? itemId)
            })
          },
          onAllDone: done => {
            // MED-2: only the queue that still owns the ref may clear it and
            // paint the done screen — a stale run (cancelled, then the user
            // already started a fresh queue before this one drained) must not
            // wipe a newer run's UI state or its queueRef binding.
            const stillCurrent = queueRef.current === queue
            if (stillCurrent) queueRef.current = undefined
            // the run ended — drop the wakelock (P1-1); idempotent, safe on desktop
            releaseWakeLock()
            if (!stillCurrent) return
            // history gains the completed run's links (every submit, including
            // mid-run joins), never a cancelled one
            if (!done.cancelled) for (const itemUrl of submittedRef.current) setHistory(addToHistory(itemUrl))
            // a drained queue is no longer held: the pause was for that work,
            // and the next submit must not start silently paused
            setHeld(false)
            if (queuePersistence) persist(() => queuePersistence.setHeld(false))
            onOutcome(done)
            setDoneInfo(done)
            setDoneScroll(0)
            // A1: onAllDone surfaces the done summary even when the run finished
            // while on input (mid-run join); the picker-cancel path explicitly
            // went home (stayOnInputRef) and must stay there.
            // A run the user aborted before a single byte landed has nothing to
            // report: "No se descargó ningún archivo" over a run they just
            // cancelled is noise, and it reads as a failure they caused.
            const target = finishScreen(done, {
              background: backgroundRef.current,
              stayOnInput: stayOnInputRef.current,
            })
            // 9.5: finishing away from the progress screen earns one bell
            // and a footer heads-up. Ending on the done screen itself stays
            // silent — the summary there already says everything.
            if (target !== 'done' && target !== 'input') {
              const notice = runFinishedNotice(done)
              if (notice) {
                process.stdout.write(RUN_FINISH_BELL)
                setRunNotice(notice)
                screenAtFinishRef.current = screenRef.current
                // 9.7: the counts outlive this process. Exiting now (or a
                // kill) must not erase the news: the next run re-announces
                // them once and clears them on the first keypress.
                if (queuePersistence) {
                  persist(() =>
                    queuePersistence.setPendingNotice({
                      files: done.filepaths.length,
                      errors: done.errors?.length ?? 0,
                    }),
                  )
                }
              }
            }
            stayOnInputRef.current = false
            setScreen(prev => (target === 'keep' ? prev : target))
          },
        })
        queueRef.current = queue
        enqueue(queue, entries)
        rememberQueued(entries)
        // Termux background robustness: hold a CPU wakelock for the whole run,
        // so Android doesn't deep-sleep while the queue works (P1-1). No-op and
        // silent when termux-wake-lock is unavailable.
        if (queue.hasActive()) acquireWakeLock()
        return true
      } catch (error) {
        const toRestore = pendingJoinRef.current.length > 0 ? dedupeUrls([...urls, ...pendingJoinRef.current]).join(' ') : urls.join(' ')
        pendingJoinRef.current = []
        // A3: an ESC abort during init is a silent cancel — restore the input
        // without a scary raw AbortError warning
        if (!(error instanceof InitCancelled)) {
          setWarning(error instanceof Error ? error.message : String(error))
        }
        setScreen(prev => (prev === 'input' ? prev : 'input'))
        setUrlInput(current => restoreAfterRejectedSubmit(current, toRestore))
        return false
      } finally {
        startingRef.current = false
      }
    },
    [outDir, resume, access, embedMetadata, subs, retries, fragmentRetries, retrySleep, socketTimeout, downloadArchive, breakOnExisting, sponsorblockRemove, sponsorblockMark, extraArgs, embedThumbnail, embedSubs, filenameTemplate, aria2c, wifiOnly, networkCheck, getInit, onOutcome, persist, persistFailure, rememberQueued, queuePersistence, failurePersistence],
  )



  // one entry per queue.start(); the driver's synchronous events create the rows
  const enqueue = (queue: ReturnType<typeof createParallelQueue>, entries: QueueItem[]) => {
    for (const entry of entries) {
      pendingUrlsRef.current.push(entry.url)
      queue.start(entry)
    }
  }

  const toggleHold = useCallback(() => {
    // toggle the intent even before the queue exists: init takes a moment, and
    // a user who paused during it expects the work to arrive paused
    const next = !heldRef.current
    setHeld(next)
    if (next) queueRef.current?.hold()
    else queueRef.current?.release()
    if (queuePersistence) persist(() => queuePersistence.setHeld(next))
  }, [persist, queuePersistence])

  // Resume the items a previous session left paused. Without this, `p` could
  // only toggle the held flag and a restored paused item kept the run alive
  // forever with no way to start it (onAllDone waits for an empty queue).
  const resumePaused = useCallback(() => {
    const ids = [...pausedIdsRef.current]
    if (ids.length === 0) return
    const none = new Set<string>()
    // clear the intent first: startItems may run before React re-renders
    pausedIdsRef.current = none
    setPausedIds(none)
    for (const id of ids) {
      queueRef.current?.resume(id)
      if (queuePersistence) persist(() => queuePersistence.patch(id, {paused: false}))
    }
  }, [persist, queuePersistence])

  // `p` is one key with one promise: do what the footer says it will do.
  const togglePause = useCallback(() => {
    const action = pauseAction(heldRef.current, pausedIdsRef.current.size)
    if (action === 'release' || action === 'release-and-resume') toggleHold()
    if (action === 'resume-paused' || action === 'release-and-resume') resumePaused()
  }, [resumePaused, toggleHold])

  useEffect(() => {
    if (initialSubmittedRef.current) return
    const resumed = resumeRef.current
    if (!initialUrls?.length && resumed.length === 0) return
    initialSubmittedRef.current = true
    void startItems(initialUrls ?? [], resumed, {preserveWarning: true})
  }, [initialUrls, startItems])

  // 3.1: search runs from the input itself, on a short debounce, so a query
  // shows hits while it is typed instead of waiting for Enter. Every new query
  // aborts the previous request: a slower, older answer can never overwrite a
  // newer one. Nothing is queued here — picking a row hands its URL to
  // startItems, the exact probe → picker → queue path a pasted link takes.
  useEffect(() => {
    if (!searchMode) {
      searchAbortRef.current?.abort()
      return
    }
    const query = urlInput.trim()
    if (!searchQueryReady(query)) {
      searchAbortRef.current?.abort()
      setSearchResults([])
      setSearchCursor({index: 0, scroll: 0})
      setSearchError(undefined)
      setSearchLoading(false)
      return
    }
    const controller = new AbortController()
    searchAbortRef.current = controller
    setSearchLoading(true)
    setSearchError(undefined)
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const init = await getInit().get()
          if (controller.signal.aborted) return
          const hits = await searchVideos(init.ytdlp, query, {
            limit: initialSearch?.limit,
            noUpdate: init.noUpdate,
            extraArgs,
            jsRuntime: init.jsRuntime,
            impersonate,
            signal: controller.signal,
          })
          if (controller.signal.aborted) return
          setSearchResults(hits)
          setSearchCursor({index: 0, scroll: 0})
        } catch (error) {
          if (controller.signal.aborted) return
          setSearchError(error instanceof Error ? error.message : String(error))
          setSearchResults([])
        } finally {
          if (!controller.signal.aborted) setSearchLoading(false)
        }
      })()
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [searchMode, urlInput, getInit, extraArgs, initialSearch?.limit])

  // early exit mid-run still reports the partial outcome (REQ-par-019); a
  // finished run already reported via onAllDone, so queueRef is undefined here
  useEffect(() => {
    return () => {
      if (applyRequestRef.current) {
        onOutcome({...queueRef.current?.currentOutcome(), applyUpdate: applyRequestRef.current})
      } else if (queueRef.current) {
        onOutcome(queueRef.current.currentOutcome())
      }
    }
  }, [onOutcome])

  // each picker starts at the first option
  useEffect(() => {
    highlightRef.current = 0
    setPickerActiveIndex(0)
  }, [pickerItemId])

  // Leaving the progress screen stops nothing: the run keeps working and its
  // result belongs to the tray from then on. It never takes the screen back —
  // a done summary arriving over a half-typed URL is the bug this exists to
  // prevent.
  const detachRun = useCallback(() => {
    backgroundRef.current = true
    // Every row on screen moves to the background module with the gesture.
    // Marking them (instead of hiding the screen) is what lets a later submit
    // join the same queue without dragging the older rows back into view.
    setDetachedIds(prev => {
      const next = new Set(prev)
      for (const id of itemsRef.current.keys()) next.add(id)
      return next
    })
    setScreen('input')
  }, [])

  // ...and the same gesture in reverse: it does not re-foreground anything —
  // it opens the module where the background work actually lives.
  const openBackground = useCallback(() => {
    setScreen('background')
  }, [])

  // A finished foreground run must not take the background rows down with it:
  // those jobs may still be downloading, and /fondo is the only place they are
  // visible now.
  const keepBackgroundRows = useCallback((prev: Map<string, ItemState>): Map<string, ItemState> => {
    let changed = false
    const next = new Map(prev)
    for (const id of prev.keys()) {
      if (!detachedRef.current.has(id)) {
        next.delete(id)
        changed = true
      }
    }
    return changed ? next : prev
  }, [])

  // Leaving /fondo retires the ✓ rows it was showing: the module answers "what
  // is still moving", and a graveyard of finished jobs answers the opposite.
  // A job that ends while nobody is looking is swept on the next visit.
  const sweepBackground = useCallback(() => {
    const finished = Array.from(itemsRef.current).filter(
      ([id, row]) => detachedRef.current.has(id) && isFinished(row.status),
    )
    if (finished.length === 0) return
    const gone = new Set(finished.map(([id]) => id))
    setItems(prev => {
      const next = new Map(prev)
      for (const id of gone) next.delete(id)
      return next
    })
    setDetachedIds(prev => {
      const next = new Set(prev)
      for (const id of gone) next.delete(id)
      return next
    })
  }, [])

  const resetToInput = useCallback(() => {
    // safe only from 'done' — the queue drained, nothing is running
    setScreen('input')
    // A1: a fresh start — the next run's onAllDone surfaces the done summary
    stayOnInputRef.current = false
    backgroundRef.current = false
    setItems(keepBackgroundRows)
    setDoneInfo(undefined)
    setDoneScroll(0)
    setWarning(undefined)
    setPickerItemId(undefined)
    setUrlInput('')
    highlightRef.current = 0
    setPickerActiveIndex(0)
    submittedRef.current = []
    pickersRef.current.clear()
    pickInfosRef.current.clear()
  }, [keepBackgroundRows])

  // cancels only the oldest open picker — siblings' signals stay untouched.
  // ESC aborts the current pick and returns to the START (input), not to the
  // run/done screens: a cancel must never surface a stale "Descargado" summary.
  // (Picking a real option still routes through screenAfterPickerClose → run.)
  const cancelPendingPick = useCallback(() => {
    if (!pickerItemId) return
    const resolve = pickersRef.current.get(pickerItemId)
    if (resolve) resolve('cancel')
    pickersRef.current.delete(pickerItemId)
    pickInfosRef.current.delete(pickerItemId)
    const nextId = pickersRef.current.keys().next().value as string | undefined
    setPickerItemId(nextId)
    if (!nextId) {
      // last picker cancelled → back to the start (input). The run itself keeps
      // going for the remaining items (this only cancels the resolved pick);
      // A1: mark the stay-on-input suppression so onAllDone doesn't yank the
      // user back to a done screen. History keeps the run's urls — links that
      // did download belong in the archive even when a pick was cancelled (C7).
      stayOnInputRef.current = true
    }
    setScreen(screenAfterPickerCancel(pickersRef.current.size))
  }, [pickerItemId])

  // whole-run cancel (REQ-par-010): abort every item AND resolve EVERY open
  // picker, or onAllDone would wait on the sibling promises forever
  // (pendingPicks guard in queue.ts)
  const cancelRun = useCallback(() => {
    // A3: an ESC during init has no queue to cancel — abort the pending init
    // instead; the aborted init reject path restores the input silently
    initRef.current?.cancel()
    // mark the rows cancelled first (that is the feedback the user gets), then
    // silence the dying run: its children keep settling for a moment and their
    // late events would land on the rows of the next run
    queueRef.current?.cancelAll()
    // Running items only report back after their child process dies — and now
    // that the run is silenced below, that report would be dropped. Paint the
    // cancelled status here so the screen answers the ESC immediately.
    // Finished rows keep their ✓/✗: they are not what the user cancelled.
    setItems(prev => {
      let changed = false
      const next = new Map(prev)
      for (const [id, row] of next) {
        if (row.status === 'done' || row.status === 'error') continue
        next.set(id, {...row, status: 'cancelled'})
        changed = true
      }
      return changed ? next : prev
    })
    runGenRef.current++
    // MED-2: the cancelled queue is closing — detach it immediately so a submit
    // during the settle window starts a FRESH queue instead of joining the
    // dying one (its items are already being cancelled → new links would land
    // on '✗ Cancelado'). onAllDone later sees queueRef !== queue and skips the
    // stale run's UI painting entirely.
    queueRef.current = undefined
    // a cancellation is a decision, not unfinished work: it must not come back
    // on the next start. Clearing also drops any item still waiting.
    setHeld(false)
    // the cancelled run had no paused item left to resume; a set carried into
    // the next run would make the footer offer a resume that does nothing
    const noPaused = new Set<string>()
    pausedIdsRef.current = noPaused
    setPausedIds(noPaused)
    if (queuePersistence) persist(() => queuePersistence.clear())
    for (const resolve of pickersRef.current.values()) resolve('cancel')
    pickersRef.current.clear()
    pickInfosRef.current.clear()
    setPickerItemId(undefined)
    // whole-run cancel ends the background window — drop the wakelock (P1-1)
    releaseWakeLock()
  }, [persist, queuePersistence])

  // The done screen's `r`: load the history and queue it through the same
  // runner, so a failure can be retried without leaving the TUI. The rows stay
  // in failed.json until their download succeeds; a cancellation still clears
  // nothing.
  const retryFailed = useCallback(async () => {
    if (!failurePersistence) return
    const loaded = await failurePersistence.load().catch(() => undefined)
    if (!loaded) {
      setWarning(t('failed.loadFailed'))
      return
    }
    if (loaded.state.items.length === 0) {
      setWarning(t('failed.none'))
      return
    }
    await startItems([], failedToQueueItems(loaded.state))
  }, [failurePersistence, startItems])

  // The palette's Enter/Tab/arrows are consumed by TextInput's pre-handler;
  // only the URL field is mounted on the input screen, so the keys never
  // reach a list screen by accident.
  /** Close the palette without touching anything else (Esc, or after a pick). */
  const closePalette = () => {
    setUrlInput('')
    setCommandIndex(0)
    setListIndex(0)
    setPaletteMenu(undefined)
    setPaletteChoiceIndex(0)
  }

  /** Apply one option by index. Shared by Enter, a click and the arrow cursor. */
  const applyPaletteChoice = (index: number) => {
    const choice = paletteChoices[index]
    if (!choice) return
    if (paletteMenu === 'theme' && isThemeMode(choice.value)) selectTheme(choice.value)
    else if (paletteMenu === 'language' && isLocale(choice.value)) selectLanguage(choice.value)
    closePalette()
  }

  // ── /update ───────────────────────────────────────────────────────────────
  // The palette command opens a screen instead of printing a line that would
  // outlive the answer. Opening it asks GitHub again: a 24-hour-old cache is
  // not an answer to "is there a new version?" asked right now.
  const runUpdateCheck = () => {
    const request = updateCheckRef.current + 1
    updateCheckRef.current = request
    setUpdateLinkNotice(undefined)
    setUpdateScroll(0)
    setUpdateState({kind: 'checking'})
    if (!appVersion) {
      setUpdateState({kind: 'skipped', reason: 'failed'})
      return
    }
    void checkAppUpdate({currentVersion: appVersion, wifiOnly, force: true}).then(result => {
      // `r` may have started a newer request; the older answer is no longer news
      if (request !== updateCheckRef.current) return
      if (result.kind === 'available') {
        setUpdateRelease(result.release)
        setUpdateState({kind: 'available', release: result.release})
        return
      }
      if (result.kind === 'current') {
        setUpdateRelease(undefined)
        setUpdateState({kind: 'current'})
        return
      }
      // a skipped check keeps whatever the startup check already knew: being
      // offline is not evidence against the release it found
      setUpdateState({kind: 'skipped', reason: result.reason})
    })
  }

  const openUpdateScreen = () => {
    closePalette()
    setScreen('update')
    runUpdateCheck()
  }

  /**
   * `s` on the update screen: apply in place (9.1). Refused out loud while
   * work is in flight — the update ends in a relaunch, and a relaunch must
   * never eat a download. Unknown or not-yet-published methods never reach
   * here: the screen offers them the manual text instead.
   */
  const applyUpdateFromScreen = () => {
    if (updateState.kind !== 'available' || !canAutoUpdate(installMethod, updateState.release)) return
    if (busyCount > 0) {
      setUpdateLinkNotice(t('update.applyBusy'))
      return
    }
    applyRequestRef.current = {
      method: installMethod,
      version: updateState.release.version,
      root: installRootFor(installMethod),
      ...(installMethod === 'portable' && updateState.release.portable
        ? {portable: updateState.release.portable}
        : {}),
    }
    exit()
  }

  /** Hand the release page to the browser; a failure stays on the screen. */
  const openRelease = () => {
    const release = updateState.kind === 'available' ? updateState.release : updateRelease
    const result = openUrl(release?.url ?? REPO_URL, {termux: isTermux()})
    setUpdateLinkNotice(result.ok ? undefined : t('update.openFailed', {reason: result.reason}))
  }

  const runCommand = (command: Command) => {
    if (command.screen === 'update') {
      openUpdateScreen()
      return
    }
    // A menu command keeps the palette open and the typed input intact: the
    // user is still inside the same decision, one level deeper.
    if (command.menu === 'theme') {
      setPaletteMenu('theme')
      setPaletteChoiceIndex(Math.max(0, THEME_MODES.indexOf(theme.mode)))
      return
    }
    if (command.menu === 'language') {
      setPaletteMenu('language')
      setPaletteChoiceIndex(Math.max(0, LOCALES.indexOf(language)))
      return
    }
    setUrlInput('')
    setCommandIndex(0)
    setListIndex(0)
    if (command.screen === 'history') {
      setScreen('history')
      return
    }
    if (command.screen === 'background') {
      setScreen('background')
      return
    }
    if (command.screen === 'about') {
      setAboutScroll(0)
      setRepoNotice(undefined)
      setScreen('about')
      return
    }
    if (command.screen !== 'files') return
    const openFiles = async () => {
      // resolved at open time, not at startup: on Termux the shared-storage
      // directory is only known after resolveOutDir has run
      const dir = outDirOverride ?? (await resolveOutDir()).dir
      setFilesDir(dir)
      setFiles(listDownloads(dir))
      setArmedDelete(undefined)
      setDeleteNotice(undefined)
      setScreen('files')
    }
    void openFiles()
  }
  /**
   * Delete the armed file and re-read the folder from disk. The listing is the
   * source of truth: a successful unlink drops the row, a refused one keeps it
   * and leaves the reason on the confirm line — the screen never claims a file
   * is gone when it is still there.
   */
  const removeFile = (filePath: string) => {
    const result = deleteDownload(filePath, filesDir)
    if (!result.ok) {
      setDeleteNotice(result.reason)
      return
    }
    const next = listDownloads(filesDir)
    setFiles(next)
    setListIndex(index => Math.min(index, Math.max(0, next.length - 1)))
    setArmedDelete(undefined)
    setDeleteNotice(undefined)
  }

  // ── about ─────────────────────────────────────────────────────────────────
  // The document is laid out per locale and per width, never per frame: the
  // wrapping is the same on every keystroke, so it is computed once per change.
  const aboutDoc = useMemo(
    () => layoutAbout(aboutBlocks(language), aboutDocWidth(columns)),
    [language, columns],
  )
  const aboutRows = aboutLimit(termRows, usesCompactHeader('about', termRows))
  const helpDoc = useMemo(
    () => layoutHelp(language, aboutDocWidth(columns)),
    [language, columns],
  )
  const helpRows = aboutLimit(termRows, usesCompactHeader('help', termRows))
  const aboutCompact = usesCompactHeader('about', termRows)
  // Where this herlink came from. Asked once: the answer is about the process,
  // not about the frame, and it decides which command the update screen shows.
  const installMethod = useMemo(() => detectInstallMethod(), [])
  const updateRows = aboutLimit(termRows, usesCompactHeader('update', termRows))
  const updateDocLines = updateLines(
    updateView(updateState, appVersion ?? '', installMethod, language, busyCount > 0),
    aboutDocWidth(columns),
    updateLinkNotice,
  )
  // a language switch re-wraps the copy; the offset must stay inside the doc
  useEffect(() => {
    setAboutScroll(scroll => clampScroll(scroll, aboutDoc.lines.length, aboutRows))
  }, [aboutDoc, aboutRows])
  useEffect(() => {
    setHelpScroll(scroll => clampScroll(scroll, helpDoc.lines.length, helpRows))
  }, [helpDoc, helpRows])

  /** Hand the repository to the platform's opener. Failure is said out loud. */
  const openRepo = () => {
    const result = openUrl(REPO_URL, {termux: isTermux()})
    setRepoNotice(result.ok ? undefined : result.reason)
  }

  /** Enter or leave search mode; either way no stale query or request survives. */
  const toggleSearchMode = () => {
    searchAbortRef.current?.abort()
    setSearchMode(on => !on)
    setUrlInput('')
    setSearchResults([])
    setSearchError(undefined)
    setSearchLoading(false)
    setSearchCursor({index: 0, scroll: 0})
    setWarning(undefined)
  }

  /** A picked row is just a URL entering the normal pipeline. */
  const pickSearchResult = (result: SearchResult) => {
    searchAbortRef.current?.abort()
    setSearchMode(false)
    setUrlInput('')
    setSearchResults([])
    setSearchError(undefined)
    setSearchLoading(false)
    void startItems([result.url])
  }

  const handleInputKey = (_input: string, key: Key): boolean => {
    // Search mode owns the arrow keys and ↵ while it has hits: the arrows move
    // the highlight instead of recalling URL history, and ↵ picks a result
    // instead of trying to download the query text as a URL (TextInput otherwise
    // handles all three before our onSubmit/onTab).
    if (searchMode) {
      const action = searchKeyAction(
        {
          ctrl: key.ctrl,
          input: _input,
          upArrow: key.upArrow,
          downArrow: key.downArrow,
          return: key.return,
          escape: key.escape,
        },
        searchResults.length > 0,
      )
      if (action === 'toggle') {
        toggleSearchMode()
        return true
      }
      if (action === 'close') {
        toggleSearchMode()
        return true
      }
      if (action === 'up' || action === 'down') {
        const delta = action === 'up' ? -1 : 1
        setSearchCursor(prev => nextSearchCursor(prev, delta, searchResults.length))
        return true
      }
      if (action === 'pick') {
        const result = searchResults[searchIndex]
        if (result) pickSearchResult(result)
        return true
      }
      return false
    }
    // ^g from the plain URL input opens search. It is not a signal, not tmux's
    // prefix, and no readline key already claims it.
    if (key.ctrl && _input === 'g') {
      toggleSearchMode()
      return true
    }
    if (!commandMenuOpen) return false
    // Inside a submenu the arrows move through the options, Enter picks one and
    // Esc steps back to the command list instead of closing the palette.
    if (paletteMenu) {
      if (key.upArrow) {
        setPaletteChoiceIndex(nextCommandIndex(activeChoiceIndex, -1, paletteChoices.length))
        return true
      }
      if (key.downArrow) {
        setPaletteChoiceIndex(nextCommandIndex(activeChoiceIndex, 1, paletteChoices.length))
        return true
      }
      if (key.return) {
        applyPaletteChoice(activeChoiceIndex)
        return true
      }
      if (key.escape) {
        setPaletteMenu(undefined)
        setPaletteChoiceIndex(0)
        return true
      }
      return false
    }
    if (key.upArrow) {
      setCommandIndex(nextCommandIndex(activeCommandIndex, -1, commandMatches.length))
      return true
    }
    if (key.downArrow) {
      setCommandIndex(nextCommandIndex(activeCommandIndex, 1, commandMatches.length))
      return true
    }
    if (key.return) {
      const cmd = commandMatches[activeCommandIndex]
      if (cmd) runCommand(cmd)
      return true
    }
    if (key.escape) {
      closePalette()
      return true
    }
    return false
  }

  const requestExit = useCallback(() => {
    if (exitAction(exitArmed, busyCount) === 'exit') exit()
    else setExitArmed(true)
  }, [busyCount, exitArmed, exit])

  useInput(
    (_input, key) => {
      // ^c with work in flight arms first: background jobs are invisible work,
      // and the second press is the decision. Any other key disarms, so the
      // arm can never outlive the moment that asked for it.
      if (key.ctrl && _input === 'c') {
        requestExit()
        return
      }
      if (exitArmed) setExitArmed(false)
      if (openNotice) setOpenNotice(undefined)
      // 9.5: the run-finished line lives until the next keypress — typing is
      // the acknowledgement, exactly like the notices above. 9.7 clears the
      // durable counts with it, so the news is announced exactly once.
      if (runNotice) {
        setRunNotice(undefined)
        if (initialQueue?.pendingNotice && queuePersistence) {
          persist(() => queuePersistence.setPendingNotice(undefined))
        }
      }
      // 9.2: the entry picker owns its keys wholesale while it is up. Input
      // folds through the pure reducer one char at a time, so a pasted burst
      // ("2-3" arriving as a single event) behaves exactly like slow typing.
      if (screen === 'entries') {
        if (entriesState?.phase === 'ready') {
          const st = entriesState
          const subset = {marked: st.marked, cursor: st.cursor, scroll: st.scroll, range: st.range, jump: st.jump}
          const applyEntries = (event: EntriesKeyEvent) => {
            const {state: next, action} = reduceEntriesKey(subset, event, st.entries.length, entriesVisibleRows)
            if (action === 'confirm') confirmEntries()
            else if (action === 'cancel') cancelEntries()
            else setEntriesState({...st, ...next})
          }
          if (key.downArrow) { applyEntries({type: 'down'}); return }
          if (key.upArrow) { applyEntries({type: 'up'}); return }
          if (key.return) { applyEntries({type: 'enter'}); return }
          if (key.escape) { applyEntries({type: 'esc'}); return }
          if (key.backspace) { applyEntries({type: 'backspace'}); return }
          if (!key.ctrl && !key.meta && _input.length > 0) {
            let current = subset
            for (const char of _input) {
              current = reduceEntriesKey(current, {type: 'char', char}, st.entries.length, entriesVisibleRows).state
            }
            if (
              current.marked !== st.marked ||
              current.cursor !== st.cursor ||
              current.scroll !== st.scroll ||
              current.range !== st.range ||
              current.jump !== st.jump
            ) {
              setEntriesState({...st, ...current})
            }
          }
          return
        }
        if (key.escape) cancelEntries()
        return
      }
      // 9.6: ? anywhere opens the shortcuts document — the key lazygit,
      // OpenCode and Textual all use. It never fires while typing a URL, a
      // search query, or a range, because those own the character.
      if (
        _input === '?' &&
        !key.ctrl &&
        !key.meta &&
        screen !== 'help'
      ) {
        const paletteQuery = screen === 'input' && urlInput.startsWith('/')
        const typing = searchMode || (screen === 'input' && urlInput !== '' && !paletteQuery)
        if (!typing) {
          helpReturnRef.current = screen
          setHelpScroll(0)
          // the ? that opened this must not stay behind in the input: coming
          // back to a field holding '?' reads as a typed command nobody sent
          setUrlInput(prev => (prev.endsWith('?') ? prev.slice(0, -1) : prev))
          setScreen('help')
          return
        }
      }
      // one gesture, both directions: ^f sends the run behind the home screen
      // and opens it from there. ↵ on the progress screen does the same, but
      // this one works from home, where the run is otherwise unreachable.
      //
      // F, not B: ^b is tmux's default prefix, so anyone running the app inside
      // tmux never reaches the app with it — the mux eats it first. ^f is
      // nobody's prefix and no signal (^c, ^d, ^z, ^\\), no flow control
      // (^s, ^q), so it arrives intact everywhere. It also matches /fondo.
      if (key.ctrl && _input === 'f') {
        if (screen === 'downloads') detachRun()
        else if (screen === 'input' && trayEntries.length > 0 && !commandMenuOpen) openBackground()
        return
      }
      if (key.escape) {
        // arming a delete is a mode: Esc leaves that mode, not the screen
        if (screen === 'files' && armedDelete) {
          setArmedDelete(undefined)
          setDeleteNotice(undefined)
          return
        }
        if (screen === 'welcome') {
          markSeenAndGoHome()
          return
        }
        if (screen === 'help') {
          setScreen(helpReturnRef.current)
          return
        }
        if (
          screen === 'history' ||
          screen === 'files' ||
          screen === 'background' ||
          screen === 'about' ||
          screen === 'update'
        ) {
          if (screen === 'background') sweepBackground()
          setScreen('input')
          setRepoNotice(undefined)
          return
        }
        if (screen === 'picker') cancelPendingPick()
        else if (screen === 'downloads') cancelRun()
        // Home has nothing to escape from. Esc used to cancel the live run
        // here, which made the most common keypress on the most common screen
        // a way to destroy an hour of downloading by accident. Cancel lives on
        // the progress screen, where the job being killed is on screen.
        else if (screen === 'done') resetToInput()
        return
      }
      if (screen === 'downloads' && _input === 'p' && !key.ctrl && !key.meta) {
        togglePause()
        return
      }
      if (screen === 'done' && _input === 'r' && !key.ctrl && !key.meta) {
        void retryFailed()
        return
      }
      if (screen === 'done' && doneInfo) {
        // 7.2: the file list is a window, not a cut — arrows and page keys
        // move it, and the range line under the list says where it sits.
        // Only while files actually sit below the window; a short list
        // swallows the keys as no-ops rather than announcing a scroll.
        const win = filepathWindow(doneInfo.filepaths, termRows, doneScroll)
        if (win.total > win.visible) {
          if (key.upArrow || ((_input === 'k' || _input === 'K') && !key.ctrl && !key.meta)) {
            setDoneScroll(nextDoneScroll(doneScroll, -1, win.total, win.visible))
            return
          }
          if (key.downArrow || ((_input === 'j' || _input === 'J') && !key.ctrl && !key.meta)) {
            setDoneScroll(nextDoneScroll(doneScroll, 1, win.total, win.visible))
            return
          }
          if (key.pageUp) {
            setDoneScroll(nextDoneScroll(doneScroll, -win.visible, win.total, win.visible))
            return
          }
          if (key.pageDown) {
            setDoneScroll(nextDoneScroll(doneScroll, win.visible, win.total, win.visible))
            return
          }
          if (key.home) {
            setDoneScroll(0)
            return
          }
          if (key.end) {
            setDoneScroll(nextDoneScroll(0, win.total, win.total, win.visible))
            return
          }
        }
      }
      if (screen === 'about' && _input === 'o' && !key.ctrl && !key.meta) {
        openRepo()
        return
      }
      if (screen === 'update' && _input === 'r' && !key.ctrl && !key.meta) {
        runUpdateCheck()
        return
      }
      if (
        screen === 'update' &&
        updateState.kind === 'available' &&
        (_input === 's' || _input === 'y') &&
        !key.ctrl &&
        !key.meta
      ) {
        applyUpdateFromScreen()
        return
      }
      if (
        screen === 'update' &&
        updateState.kind === 'available' &&
        _input === 'o' &&
        !key.ctrl &&
        !key.meta
      ) {
        openRelease()
        return
      }
      if (screen === 'files' && _input === 'd' && !key.ctrl && !key.meta) {
        const selected = files[Math.min(listIndex, files.length - 1)]
        if (selected) {
          setArmedDelete(selected.path)
          setDeleteNotice(undefined)
        }
        return
      }
      if (screen === 'files' && _input === 'o' && !key.ctrl && !key.meta && !armedDelete) {
        openSelectedFile()
        return
      }
      if (screen === 'done' && _input === 'o' && !key.ctrl && !key.meta) {
        openDoneTarget()
        return
      }
      if (key.return) {
        if (screen === 'welcome') {
          markSeenAndGoHome()
          return
        }
        if (screen === 'files' && armedDelete) {
          removeFile(armedDelete)
          return
        }
        if (screen === 'done') resetToInput()
        // detaching is allowed even while items are still probing or queued —
        // that is exactly the case this exists for (queue five, keep working).
        // A picker that opens later still renders: it is a decision, not a
        // screen state.
        else if (screen === 'downloads') detachRun()
        return
      }
    },
    {isActive: Boolean(process.stdin.isTTY)},
  )

  // 5.5: check once, after mount. checkAppUpdate never throws and swallows its
  // own network failure, so the worst case is a notice that does not appear.
  useEffect(() => {
    if (!appVersion || noUpdate) return
    let active = true
    void checkAppUpdate({currentVersion: appVersion, noUpdate, wifiOnly}).then(result => {
      if (!active || result.kind !== 'available') return
      setUpdateRelease(result.release)
    })
    return () => {
      active = false
    }
  }, [appVersion, noUpdate, wifiOnly])

  const markSeenAndGoHome = () => {
    if (appVersion && seenVersion !== appVersion) {
      setSeenVersion(appVersion)
      void saveConfig({seenVersion: appVersion})
    }
    setScreen('input')
  }

  // one paste may carry several links (REQ-par-001); whitespace separates them
  const handleUrlSubmit = async (value: string) => {
    const urls = splitSubmittedUrls(value)
    const tokens = value.trim().split(/\s+/).filter(Boolean)
    const invalid = tokens.filter(t => !isProbablyUrl(t))
    if (urls.length === 0) {
      if (invalid.length > 0) setWarning(t('ui.invalidLinks', {count: invalid.length, list: invalid.join(', ')}))
      else setWarning(t('ui.notALink'))
      return
    }
    // clear immediately: a stale value can never ride along on the next paste
    // after a mid-run return (REQ-par-001). If the queue never accepts the
    // links (init failure) the field is restored for retry.
    setUrlInput('')
    const accepted = await startItems(urls)
    if (!accepted) setUrlInput(current => restoreAfterRejectedSubmit(current, value))
    // set AFTER startItems on purpose: startItems opens with setWarning(undefined),
    // so anything set before it is wiped. One call, at the end, is the only place
    // the "N invalid links were dropped" notice can survive (REQ-par-001).
    if (invalid.length > 0) setWarning(t('ui.invalidLinks', {count: invalid.length, list: invalid.join(', ')}))
  }

  const clipboardOffered = Boolean(clipboardUrl) && urlInput === ''
  const clipboardAccepted = Boolean(clipboardUrl) && urlInput === clipboardUrl
  // One non-intrusive line on the home screen. Deriving it from the check means
  // it can never get stuck there: a current copy simply has no notice.
  const updateLine = updateRelease
    ? t('update.notice', {version: updateRelease.version})
    : undefined

  // the visible picker's data — the FIFO head (REQ-par-005)
  const pickerInfo = pickerItemId ? pickInfosRef.current.get(pickerItemId) : undefined
  const pickerUrl = pickerItemId ? items.get(pickerItemId)?.url : undefined
  const pickerPlatform = pickerUrl ? detectPlatform(pickerUrl) : undefined
  const {
    choices: pickerChoices,
    playlists: pickerPlaylists,
    ffmpegBroken: pickerFfmpegBroken,
  } = pickerInfo ? pickerOptions(pickerInfo, ffmpegRef.current) : {choices: [], playlists: [], ffmpegBroken: false}

  // keep the click/↵-hint cursor (highlightRef) aligned with the controlled
  // index — the wheel and the keys both move the state, so the ref is derived
  const updatePickerIndex = useCallback((index: number) => {
    setPickerActiveIndex(index)
  }, [])
  useEffect(() => {
    highlightRef.current = pickerActiveIndex
  }, [pickerActiveIndex])

  const handlePick = (item: {value: number}) => {
    const itemId = pickerItemId
    if (!itemId) return
    // belt-and-suspenders: an out-of-range index must never reach the
    // item.value dereference below (onSelect is type-guarded in ScrollableList,
    // but the click clue/hint path also funnels here)
    if (!item) return
    const resolve = pickersRef.current.get(itemId)
    if (!resolve) return
    let choice: DownloadChoice | 'cancel'
    if (item.value < 0) {
      // playlist option at index -(value+1) (REQ-018)
      const playlistOpt = pickerPlaylists[-1 - item.value]
      if (!playlistOpt) return
      if (playlistOpt.pickEntries) {
        // 9.2: "Elegir cuáles bajar" never resolves directly — it opens the
        // entry picker; the strategy picked afterwards carries the marks.
        openEntries(itemId, pickerUrl)
        return
      }
      const marked = entriesSelectionRef.current.get(itemId)
      choice = marked ? {...playlistOpt, playlistItems: marked} : playlistOpt
      entriesSelectionRef.current.delete(itemId)
    } else {
      const picked = pickerChoices[item.value]
      if (!picked) return
      choice = picked
    }
    pickersRef.current.delete(itemId)
    pickInfosRef.current.delete(itemId)
    resolve(choice)
    setPickerItemId(pickersRef.current.keys().next().value as string | undefined)
    // no sibling pickers left → show the run so progress rows become visible
    setScreen(screenAfterPickerClose(pickersRef.current.size, screen, pickerOriginRef.current))
  }

  /** 9.2: flat-list the playlist so the user can mark which entries download. */
  const openEntries = (itemId: string, url: string | undefined) => {
    const load = ++entriesLoadRef.current
    setEntriesItemId(itemId)
    setEntriesState({phase: 'loading'})
    setScreen('entries')
    void (async () => {
      try {
        if (!url) throw new Error('no url')
        const init = await getInit().get()
        const listed = await probePlaylistEntries(init.ytdlp, url, {
          jsRuntime: init.jsRuntime,
          noUpdate: init.noUpdate,
        })
        if (entriesLoadRef.current !== load) return
        if (!listed || listed.entries.length === 0) {
          setEntriesState({phase: 'error'})
          return
        }
        setEntriesState({
          phase: 'ready',
          entries: listed.entries,
          marked: listed.entries.map((_, i) => i + 1),
          cursor: 0,
          scroll: 0,
          range: null,
          jump: '',
        })
      } catch {
        if (entriesLoadRef.current === load) setEntriesState({phase: 'error'})
      }
    })()
  }

  const moveEntriesCursor = (delta: number) => {
    setEntriesState(prev => {
      if (!prev || prev.phase !== 'ready') return prev
      let current = {marked: prev.marked, cursor: prev.cursor, scroll: prev.scroll, range: prev.range, jump: prev.jump}
      for (let i = 0; i < Math.abs(delta); i++) {
        current = reduceEntriesKey(current, {type: delta > 0 ? 'down' : 'up'}, prev.entries.length, entriesVisibleRows).state
      }
      return {...prev, ...current}
    })
  }

  const confirmEntries = () => {
    if (!entriesItemId || entriesState?.phase !== 'ready' || entriesState.marked.length === 0) return
    entriesSelectionRef.current.set(entriesItemId, [...entriesState.marked].sort((a, b) => a - b))
    // back at the strategies the cursor leads with MAX again: Enter means
    // "download my marks at best quality", not "reopen the picker"
    setPickerActiveIndex(0)
    setScreen('picker')
  }

  const cancelEntries = () => {
    entriesLoadRef.current++
    if (entriesItemId) entriesSelectionRef.current.delete(entriesItemId)
    setEntriesState(undefined)
    setEntriesItemId(undefined)
    setScreen('picker')
  }

  // The theme lives in the palette now (/tema); the footer no longer carries a
  // theme key, so the shortcut is gone rather than merely hidden.
  // The footer is derived from what the current state can actually do: a row
  // for an action that does nothing (or that promises "all" over one link) is
  // worse than no row. See lib/footer.ts for the rules.
  const listRows = listLimit(termRows, usesCompactHeader(screen, termRows))
  const entriesVisibleRows = Math.max(3, listLimit(termRows, usesCompactHeader('entries', termRows)))
  // 7.2: the done screen's file window — its size is what the footer compares
  // the file count against to decide whether ↑↓ exists on this screen
  const doneWin = doneInfo ? filepathWindow(doneInfo.filepaths, termRows, doneScroll) : undefined
  // the confirm replaces the footer whole: while a file is armed the only two
  // keys that matter are "delete it" and "forget it"
  const armedFile = armedDelete ? files.find(file => file.path === armedDelete) : undefined
  const hintRows: Array<[string, string]> = armedFile
    ? [
        ['↵', t('hint.delete', undefined, language)],
        ['esc', t('hint.cancel', undefined, language)],
      ]
    : footerHints({
        screen: searchMode ? 'search' : screen,
        locale: language,
        palette: screen === 'input' && commandMenuOpen ? (paletteMenu ? 'menu' : 'list') : 'closed',
        historyCount: history.length,
        // ^f exists only while /fondo has something in it: the row used to
        // promise "the run you left behind", and a run behind the home screen
        // is now the module's business, not the queue ref's.
        runActive: trayEntries.length > 0,
        runItems: runEntries.length,
        // "to the background" is only offered once a download exists: during
        // the probe the same key leaves the screen, and the label says that.
        downloading: runEntries.some(([, item]) => PROGRESS_STATUSES.includes(item.status)),
        paused: held || pausedIds.size > 0,
        // the about document scrolls by line; its window is rows, like a list
        listRows:
          screen === 'help'
            ? helpRows
            : screen === 'about'
            ? aboutRows
            : screen === 'update'
              ? updateRows
              : screen === 'done'
                ? (doneWin?.visible ?? Math.max(5, termRows - 34))
                : listRows,
        rowCount:
          screen === 'done'
            ? (doneInfo?.filepaths.length ?? 0)
            : screen === 'history'
            ? history.length
            : screen === 'files'
              ? files.length
              : screen === 'help'
                ? helpDoc.lines.length
                : screen === 'about'
                ? aboutDoc.lines.length
                : screen === 'update'
                  ? updateDocLines.length
                  : 0,
        retryable: screen === 'done' && Boolean(doneInfo && doneSummary(doneInfo).errors.length > 0),
        fileCount: screen === 'done' ? (doneInfo?.filepaths.length ?? 0) : 0,
        // `o` on the update screen exists only when there is a release to read
        updateAvailable: screen === 'update' && updateState.kind === 'available',
      })

  // Anything a mouse user would expect to press is clickable. Targets are
  // found by their text in the rendered frame (see lib/click-map.ts), so
  // there is no layout math to keep in sync.
  const openChosenFile = (filePath: string) => {
    const result = openFile(filePath, {termux: isTermux(), player})
    if (!result.ok) setOpenNotice(t('files.openFailed', undefined, language))
  }
  const openSelectedFile = () => {
    const selected = files[Math.min(listIndex, files.length - 1)]
    if (selected) openChosenFile(selected.path)
  }
  const openDoneTarget = () => {
    const target = doneInfo ? doneOpenTarget(doneInfo.filepaths) : undefined
    if (target) openChosenFile(target)
  }

  const hintAction = (key: string): (() => void) | undefined => {
    if (key === '?') {
      return () => {
        helpReturnRef.current = screen
        setHelpScroll(0)
        setUrlInput(prev => (prev.endsWith('?') ? prev.slice(0, -1) : prev))
        setScreen('help')
      }
    }
    if (key === '^c') return requestExit
    if (key === 'p' && screen === 'downloads') return togglePause
    if (key === 'r' && screen === 'done') return () => { void retryFailed() }
    if (key === 'o' && screen === 'files') return openSelectedFile
    if (key === 'o' && screen === 'done') return openDoneTarget
    if (key === 'return' && screen === 'welcome') return markSeenAndGoHome
    if (key === '^f') {
      if (screen === 'downloads') return detachRun
      if (screen === 'input' && trayEntries.length > 0) return openBackground
      return undefined
    }
    if (key === 'esc') {
      // a click on the confirm line must undo the arm, not the screen
      if (screen === 'files' && armedDelete) {
        return () => {
          setArmedDelete(undefined)
          setDeleteNotice(undefined)
        }
      }
      if (screen === 'welcome') return markSeenAndGoHome
      if (screen === 'help') return () => setScreen(helpReturnRef.current)
      if (screen === 'history' || screen === 'files' || screen === 'update')
        return () => setScreen('input')
      if (screen === 'background')
        return () => {
          sweepBackground()
          setScreen('input')
        }
      if (screen === 'picker') return cancelPendingPick
      if (screen === 'downloads') return cancelRun
      // the palette owns Esc while it is open: back one level, or close
      if (screen === 'input' && commandMenuOpen) {
        return paletteMenu
          ? () => {
              setPaletteMenu(undefined)
              setPaletteChoiceIndex(0)
            }
          : closePalette
      }
      if (screen === 'done') return resetToInput
      return undefined
    }
    if (key === 'o' && screen === 'about') return () => openRepo()
    if (key === 'r' && screen === 'update') return () => runUpdateCheck()
    if ((key === 's' || key === 'y') && screen === 'update' && updateState.kind === 'available')
      return applyUpdateFromScreen
    if (key === 'o' && screen === 'update' && updateState.kind === 'available')
      return () => openRelease()
    if (key === 'd' && screen === 'files') {
      return () => {
        const selected = files[Math.min(listIndex, files.length - 1)]
        if (selected) {
          setArmedDelete(selected.path)
          setDeleteNotice(undefined)
        }
      }
    }
    if (key === '↵') {
      if (screen === 'files' && armedDelete) return () => removeFile(armedDelete)
      if (screen === 'input') {
        // with the palette open, Enter opens the highlighted command instead
        // of submitting the query as a url
        if (commandMenuOpen) {
          if (paletteMenu) return () => applyPaletteChoice(activeChoiceIndex)
          return () => {
            const command = commandMatches[activeCommandIndex]
            if (command) runCommand(command)
          }
        }
        return () => handleUrlSubmit(urlInput)
      }
      if (screen === 'picker') return () => handlePick({value: highlightRef.current})
      if (screen === 'downloads') return detachRun
      if (screen === 'done') return resetToInput
    }
    // ↑↓ / ↑ / jk / 1-9 stay keyboard-only: a click already lands on the exact
    // choice row the user aimed at, so a second "choose the highlighted one"
    // affordance would only be a way to pick the wrong format by accident
    return undefined
  }
  const clickTargets: ClickTarget[] = []
  if (screen === 'input') {
    // the arrow glyph is the whole button: a single `➜` on the input row.
    // With the palette open it runs the highlighted command instead of
    // submitting the query as a URL.
    clickTargets.push({
      match: '➜',
      action: () => {
        if (commandMenuOpen) {
          if (paletteMenu) {
            applyPaletteChoice(activeChoiceIndex)
            return
          }
          const command = commandMatches[activeCommandIndex]
          if (command) runCommand(command)
          return
        }
        if (searchMode) {
          const result = searchResults[searchIndex]
          if (result) pickSearchResult(result)
          return
        }
        handleUrlSubmit(urlInput)
      },
    })
    if (commandMenuOpen) {
      if (paletteMenu) {
        for (const [index, choice] of paletteChoices.entries()) {
          clickTargets.push({match: choice.label, action: () => applyPaletteChoice(index)})
        }
      } else {
        for (const command of commandMatches) {
          clickTargets.push({match: command.name, action: () => runCommand(command)})
        }
      }
    }
    if (searchMode) {
      // Clicking a search row takes the same path as ↵ on the highlighted one.
      for (const result of searchResults) {
        clickTargets.push({
          match: formatSearchRow(result, boxWidth - 3),
          action: () => pickSearchResult(result),
        })
      }
    }
  }
  if (screen === 'picker') {
    for (const [index, choice] of pickerChoices.entries()) {
      clickTargets.push({match: choiceLabel(choice), action: () => handlePick({value: index})})
    }
    for (const [index, playlistOpt] of pickerPlaylists.entries()) {
      clickTargets.push({match: choiceLabel(playlistOpt), action: () => handlePick({value: choiceValueFor(index)})})
    }
  }
  // done screen: no visible action — Enter returns to the start (see HINTS + useInput)
  for (const [key, label] of hintRows) {
    const action = hintAction(key)
    if (action) clickTargets.push({match: `${key} ${label}`, action})
  }

  useMouseClick(
    event => {
      if (event.kind !== 'click') {
        // wheel: the picker cursor follows the scroll — Termux translates
        // touch drags and physical wheel rotation into SGR wheel events.
        // The about document uses the same gesture to move the page.
        if (screen === 'help') {
          const step = pickerWheelStep(event.kind) * 3
          if (step !== 0) {
            setHelpScroll(scroll => clampScroll(scroll + step, helpDoc.lines.length, helpRows))
          }
          return
        }
        if (screen === 'about' || screen === 'update') {
          const step = pickerWheelStep(event.kind) * 3
          if (step !== 0) {
            if (screen === 'about') {
              setAboutScroll(scroll => clampScroll(scroll + step, aboutDoc.lines.length, aboutRows))
            } else {
              setUpdateScroll(scroll =>
                clampScroll(scroll + step, updateDocLines.length, updateRows),
              )
            }
          }
          return
        }
        if (screen === 'done' && doneInfo) {
          const win = filepathWindow(doneInfo.filepaths, termRows, doneScroll)
          const step = pickerWheelStep(event.kind) * 3
          if (step !== 0 && win.total > win.visible) {
            setDoneScroll(scroll => nextDoneScroll(scroll, step, win.total, win.visible))
          }
          return
        }
        if (screen === 'entries') {
          const step = pickerWheelStep(event.kind)
          if (step !== 0) moveEntriesCursor(step)
          return
        }
        // Only the visible picker consumes it otherwise (wheel-up → choice 0 side)
        if (screen !== 'picker' || !pickerItemId) return
        const total = pickerChoices.length + pickerPlaylists.length
        if (total === 0) return
        setPickerActiveIndex(prev => Math.max(0, Math.min(prev + pickerWheelStep(event.kind), total - 1)))
        return
      }
      const {x, y} = event
      // the logo takes you home — anchored on the rose geometry because the
      // name line below it scrambles ("Herlink" is not stable text while the
      // effect runs, so findFrameRow('Herlink') can miss during a scramble)
      const roseTop = findFrameRow('⣠') // first rose row, -1 when compact
      const nameRow = roseTop !== -1 ? roseTop + ROSE_ROWS + 1 : findFrameRow('Herlink')
      const inLogo =
        nameRow !== -1 &&
        (roseTop !== -1 ? y - 1 >= roseTop && y - 1 <= nameRow : y - 1 === nameRow)
      if (inLogo) {
        const span = frameRowSpan(y - 1)
        if (span && x >= span[0] - 1 && x <= span[1] + 1) {
          if (screen === 'picker') cancelPendingPick()
          else if (screen === 'downloads') cancelRun()
          else if (screen === 'done') resetToInput()
          return
        }
      }
      clickTargetAt(x, y, clickTargets)?.action()
    },
    Boolean(process.stdin.isTTY),
  )


  const rowColor = (status: ItemStateStatus) => {
    switch (status) {
      case 'done':
        return theme.success
      case 'error':
        return theme.error
      case 'cancelled':
        return theme.warning
      case 'picking':
        return theme.accent
      case 'refreshing':
        return theme.warning
      case 'audio-fallback':
        return theme.warning
      case 'downloading':
        return theme.text
      default:
        return theme.muted
    }
  }

  // The keys are the frame's footer, not the page's body: on a screen whose
  // body changes height (a run that grows as items start) a centred footer
  // walks upward with it. Those screens hand the keys to FullScreen, which
  // pins them; the rest keep the keys inside the centred page.
  const keysBlock = (
    <>
      {exitArmed ? (
        <Text color={theme.warning}>{t('ui.exitBusy', {count: busyCount})}</Text>
      ) : null}
      {runNotice && !exitArmed ? <Text color={theme.success}>{runNotice}</Text> : null}
      <Shortcuts
        items={fitShortcuts(hintRows, columns, 0, searchMode ? ['↑↓'] : [])}
        leading={
          armedFile ? (
            <Text color={deleteNotice ? theme.error : theme.warning}>
              {deleteNotice ? `✗ ${deleteNotice}` : `⌫ ${truncate(armedFile.name, 24)}`}
            </Text>
          ) : openNotice ? (
            <Text color={theme.error}>{`✗ ${openNotice}`}</Text>
          ) : repoNotice ? (
            <Text color={theme.error}>{`✗ ${repoNotice}`}</Text>
          ) : undefined
        }
      />
    </>
  )
  return (
    <FullScreen>
      {columns < 40 ? (
        <Box flexDirection="column" alignItems="center">
          <Text color={theme.warning}>{t('ui.narrowTitle', {columns})}</Text>
          <Text color={theme.muted}>{t('ui.narrowBody')}</Text>
        </Box>
      ) : (
      <>
      {/* the air above the mark is a full-header luxury: on a compact screen
          those rows belong to the document */}
      {screen === 'about' && !aboutCompact ? <Gap lines={ABOUT_TOP_AIR} /> : null}
      {usesCompactHeader(screen, termRows) ? (
        <Text bold color={theme.accent}>{PRODUCT_NAME}</Text>
      ) : screen === 'about' ? (
        // the author's signature replaces the product logo here, and only here
        <Signature />
      ) : (
        <Logo updateAvailable={Boolean(updateRelease)} />
      )}
      {/* the signature is a letterhead, so the document starts below a real
          margin: one row while the header is the compact name, eight under the
          art. The gap is not decoration — it is what keeps the mark from
          reading as the first line of the text. */}
      <Gap lines={screen === 'about' && !aboutCompact ? ABOUT_SIGNATURE_GAP : 1} />
      {/* List screens go straight to their title. The tagline is welcome copy,
          and on a browse screen the rose needs those rows for entries. */}
      {!isListScreen(screen) && (
        <>
          <Box flexDirection="column" alignItems="center">
            <Text color={theme.muted}>{t('ui.tagline1')}</Text>
            <Text color={theme.muted}>{t('ui.tagline2')}</Text>
          </Box>
          {/* the tagline is a caption for the screen, not part of the control:
              four lines keep the input from sitting on the sentence (three read
              as "attached" once the palette needed its own air) */}
          <Gap lines={4} />
        </>
      )}

      {screen === 'input' && (
        <Box flexDirection="column" alignItems="center">
          <UnderlineInput width={boxWidth} button={t(searchMode ? 'hint.search' : 'hint.download')}>
            <TextInput
              value={urlInput}
              onChange={value => {
                // Typing means "new query", so the submenu gives way to the
                // filtered command list instead of swallowing the keystrokes.
                if (paletteMenu) setPaletteMenu(undefined)
                setUrlInput(value)
              }}
              onSubmit={searchMode ? () => {} : handleUrlSubmit}
              placeholder={t(searchMode ? 'search.placeholder' : 'input.placeholder')}
              width={boxWidth - underlineButtonWidth() - 3}
              history={history}
              submitOnPaste={searchMode ? undefined : isProbablyUrl}
              onTab={() => {
                if (commandMenuOpen) return commandMatches[activeCommandIndex]?.name
                return clipboardOffered ? clipboardUrl : undefined
              }}
              onKey={handleInputKey}
            />
          </UnderlineInput>
          {updateLine ? <Text color={theme.accent}>{updateLine}</Text> : null}
          {warning ? (
            <Text color={theme.warning}>✗ {warning}</Text>
          ) : clipboardOffered ? (
            <Text color={theme.muted}>{t('ui.clipboardOffered')}</Text>
          ) : clipboardAccepted ? (
            <Text color={theme.muted}>{t('ui.clipboardAccepted')}</Text>
          ) : null}
          {/* REQ-par-025 asked for a summary line here because a run that
              finished while the user was home had no signal at all. The tray
              below the footer answers that better: it shows the ✓ per file and
              stays put, instead of a sentence that looks like part of the
              input. */}
        </Box>
      )}

      {screen === 'done' && doneInfo ? (
        <DoneBlock doneInfo={doneInfo} termRows={termRows} termCols={columns} scrollOffset={doneWin?.start ?? 0} />
      ) : null}

      {screen === 'picker' && pickerItemId && pickerInfo && (
        <Box
          width={contentWidth}
          flexDirection={pickerStacked ? 'column' : 'row'}
          alignItems={pickerStacked ? 'center' : undefined}
        >
          <Box
            flexDirection="column"
            flexGrow={pickerStacked ? undefined : 1}
            flexBasis={pickerStacked ? undefined : 0}
            width={pickerStacked ? contentWidth : undefined}
            alignItems={pickerStacked ? 'flex-start' : 'center'}
            justifyContent="center"
            paddingRight={pickerStacked ? 0 : 3}
            marginBottom={pickerStacked ? 1 : 0}
          >
            {pickerStacked ? (
              <Text bold color={theme.emphasized} wrap="truncate">
                {sanitizeAnsi(pickerInfo.title ?? '')}
              </Text>
            ) : (
              // wrapped by hand so continuation lines stay flush left —
              // ink's wrapping keeps the break's space as a 1-cell indent
              wrapText(sanitizeAnsi(pickerInfo.title ?? ''), Math.max(10, contentWidth - 41)).map((line, index) => (
                <Text key={index} bold color={theme.emphasized}>
                  {line}
                </Text>
              ))
            )}
            {pickerStacked ? null : <Gap />}
            <Text color={theme.muted} wrap={pickerStacked ? 'truncate' : undefined}>
              ▸ {pickerPlatform?.label ?? t('ui.link')}
              {pickerInfo.duration ? ` · ${formatDuration(pickerInfo.duration)}` : ''}
              {pickerInfo.uploader ? ` · ${pickerInfo.uploader}` : ''}
            </Text>
          </Box>
          <Panel title={t('ui.format')} width={pickerStacked ? Math.min(44, contentWidth) : pickerPanelWidth}>
            {/* the format list scrolls linearly past this many rows (wheel + j/k) —
                ScrollableList is controlled; the wheel bumps pickerActiveIndex */}
            <ScrollableList
              indicatorComponent={ChoiceIndicator}
              itemComponent={ChoiceItem}
              items={[
                ...pickerChoices.map((choice, index) => ({
                  key: String(index),
                  label: choiceLabel(choice),
                  value: index,
                })),
                // REQ-018: playlist options alongside the format choices
                ...pickerPlaylists.map((opt, index) => ({
                  key: 'playlist-' + index,
                  label: choiceLabel(opt),
                  value: choiceValueFor(index),
                })),
              ]}
              limit={pickerListLimit}
              selectedIndex={pickerActiveIndex}
              onActiveIndexChange={updatePickerIndex}
              onSelect={handlePick}
            />
            {/* without ffmpeg a merge is impossible (yt-dlp aborts), so the
                picker says what is missing BEFORE the download fails with a
                selector error nobody can act on */}
            {pickerFfmpegBroken ? (
              <Text color={theme.muted}>{t('picker.ffmpegBroken', undefined, language)}</Text>
            ) : null}
          </Panel>
        </Box>
      )}

      {screen === 'entries' && (
        <Box flexDirection="column" alignItems="center" width={contentWidth}>
          <Box flexDirection="column" width={boxWidth}>
          <Text bold color={theme.accent}>
            {t('entries.title')}
          </Text>
          {entriesState?.phase === 'ready' ? (
            <>
              <Text color={theme.muted}>
                {t('entries.markedCount', {
                  marked: entriesState.marked.length,
                  total: entriesState.entries.length,
                })}
                {entriesState.range !== null
                  ? ` · r: ${entriesState.range}`
                  : entriesState.jump !== ''
                    ? ` · ${entriesState.jump}`
                    : ''}
              </Text>
              {entriesState.entries
                .slice(entriesState.scroll, entriesState.scroll + entriesVisibleRows)
                .map((entry, offset) => {
                  const index = entriesState.scroll + offset
                  const marked = entriesState.marked.includes(index + 1)
                  const isCursor = index === entriesState.cursor
                  return (
                    <Text
                      key={`${entry.id}-${index}`}
                      bold={isCursor}
                      color={isCursor ? theme.text : theme.muted}
                      backgroundColor={isCursor ? theme.selection : undefined}
                    >
                      {truncate(`${marked ? '▣' : '▢'} ${index + 1}. ${entry.title ?? entry.id}`, boxWidth)}
                    </Text>
                  )
                })}
            </>
          ) : entriesState?.phase === 'error' ? (
            <Text color={theme.warning}>{t('entries.error')}</Text>
          ) : (
            <Text color={theme.muted}>{t('entries.loading')}</Text>
          )}
          </Box>
        </Box>
      )}

      {screen === 'downloads' && (
        <Box flexDirection="column" alignItems="center" width={contentWidth}>
          {/* a save failure during a run has no input screen to land on: it
              goes above the rows, where the work it belongs to is visible */}
          {warning ? <Text color={theme.warning}>✗ {warning}</Text> : null}
          {runEntries.length === 0 ? (
            /* The gap between submit and the queue's first row: init, ffmpeg
               detection and the probe start. Same three rows, same box width,
               same pulse component as the probing row that replaces it — the
               hand-off has to be invisible, not a second loader. */
            <Box flexDirection="column" width={boxWidth} height={ITEM_ROWS}>
              <ProbingRow width={boxWidth} />
            </Box>
          ) : (
            <>
              {runEntries.map(([itemId, item], itemIndex) => (
                <Box key={itemId} flexDirection="column" width={boxWidth}>
                  {/* one blank line between jobs: a probing row's pulse sits
                      one line under the previous job's numbers and the two
                      read as a single block without it */}
                  {itemIndex > 0 ? <Gap /> : null}
                  {/* Every item is the same three rows whether it is fetching
                      info, downloading, ffmpeg-merging or already done. The
                      page is centred, so an item that grows from one row to
                      three lifts the whole screen and lets it fall back when
                      the download ends: the dots cost two rows and the numbers
                      buy them back. Reserving the rows here keeps the page
                      still — the content of the slot changes, its height does
                      not. */}
                  <Box flexDirection="column" width={boxWidth} height={ITEM_ROWS}>
                  {item.status === 'downloading' && item.title ? (
                    /* downloading: title + bar on the SAME line; the compact
                       progress labels sit centered one row below (C9/C10/C11) —
                       every downloading row is exactly two rows, so the list
                       never jumps as values tick */
                    <Box flexDirection="column" width={boxWidth}>
                      {/* Cinematography (maintainer rule, 2026-12-25): title,
                          pulse and gauge are one phrase. REQ-055 glued the
                          pulse to the title because at the far edge it read as
                          an unrelated element; the gauge did the same under
                          space-between, leaving a void between a short title
                          and its own progress. Glued to the title, the row
                          reads whole at any title length. */}
                      <Box>
                        <Text color={theme.emphasized}>
                          {truncate(item.title.replace(/_/g, ' '), downloadTitleMax)}
                        </Text>
                        {/* REQ-055: before the first byte the pulse is the
                            row's only activity marker, so it sits one space
                            after the title. */}
                        {item.progress?.playlist || item.progress?.totalBytes ? null : (
                          <>
                            <Text>{PULSE_TEXT_GAP}</Text>
                            <PulseDots color={rowColor(item.status)} />
                          </>
                        )}
                        {item.progress?.playlist ? (
                          <>
                            <Text>{'  '}</Text>
                            {/* REQ-033: a playlist bar tracks the whole run, not
                               the entry that happens to be in flight — otherwise
                               a 300-video playlist showed 3% for 297 of its
                               videos. The byte text below still reports the real
                               current entry. */}
                            <ProgressBar
                              percent={(item.progress.playlist.done + item.progress.playlist.fraction) / item.progress.playlist.total}
                              width={progressBarWidth}
                            />
                          </>
                        ) : item.progress?.totalBytes ? (
                          <>
                            <Text>{'  '}</Text>
                            <ProgressBar percent={item.progress.downloadedBytes / item.progress.totalBytes} width={progressBarWidth} />
                          </>
                        ) : null}
                      </Box>
                      {/* REQ-051: a real blank line between the title row and the
                          numbers under it. They belong to different things — one
                          is which file this is, the other is how far along it is
                          — and run together they read as a single caption. The
                          row is three lines now instead of two, which is the
                          cost of the separation and is uniform across every
                          downloading item, so the list still does not jump. */}
                      {item.progress ? <Gap /> : null}
                      {item.progress ? (
                        <Box justifyContent="center">
                          <Text color={theme.muted}>{downloadMeta(item.progress)}</Text>
                        </Box>
                      ) : null}
                    </Box>
                  ) : item.status === 'probing' ? (
                    /* probing: the same element the placeholder used, so the
                       pulse continues instead of restarting (no url, no text). */
                    <ProbingRow width={boxWidth} />
                  ) : item.status === 'processing' ? (
                    /* REQ-054: the ffmpeg merge is the tail of the same download,
                       not a second stage. Keep the downloading geometry — title
                       line, blank, centred caption — and only swap the gauge for
                       the pulse, glued to the title (REQ-055) instead of pinned
                       to the far edge. Same three rows, same column, so the
                       phase never reads as a separate module or makes the list
                       jump when the download hits 100%. */
                    <Box flexDirection="column" width={boxWidth}>
                      <Box>
                        <Text color={theme.emphasized}>
                          {truncate((item.title ?? item.url).replace(/_/g, ' '), downloadTitleMax)}
                        </Text>
                        <Text>{PULSE_TEXT_GAP}</Text>
                        <PulseDots color={rowColor(item.status)} />
                      </Box>
                      <Gap />
                      <Box justifyContent="center">
                        <Text color={theme.muted}>
                          {item.stage ? stageLabel(item.stage) : statusLabel(item.status)}
                        </Text>
                      </Box>
                    </Box>
                  ) : PROGRESS_STATUSES.includes(item.status) ? (
                    /* REQ-055: refreshing / audio-fallback — the pulse is this
                       row's status, so it follows the url with a single space.
                       Right-aligning a 9-column loader against a 64-column box
                       made it look like a separate column. */
                    <Box>
                      <Text color={theme.muted}>{truncate(item.url, downloadTitleMax)}</Text>
                      <Text>{PULSE_TEXT_GAP}</Text>
                      <PulseDots color={rowColor(item.status)} />
                    </Box>
                  ) : (
                    /* quiet/terminal states keep the word, aligned to the same
                       right edge the gauge uses during a download */
                    <Box justifyContent="space-between">
                      <Text color={theme.muted}>{truncate(item.url, downloadTitleMax)}</Text>
                      <Text bold color={rowColor(item.status)}>
                        {statusLabel(item.status)}
                      </Text>
                    </Box>
                  )}
                  </Box>
                </Box>
              ))}
              {/* No queue summary line: every queued job already says
                  "En cola" in its own row, and a summary that appears and
                  disappears costs the centred page two rows of drift. */}
            </>
          )}
        </Box>
      )}

      {screen === 'background' && (
        <BackgroundScreen
          entries={trayEntries}
          width={contentWidth}
          limit={backgroundLimit(termRows)}
          columns={columns}
          title={t('ui.backgroundTitle', undefined, language)}
          subtitle={t('ui.backgroundSubtitle', undefined, language)}
          empty={t('ui.backgroundEmpty', undefined, language)}
        />
      )}

      {screen === 'welcome' && (
        <Box flexDirection="column" alignItems="center">
          <Text bold color={theme.accent}>
            {t(seenVersion ? 'welcome.titleUpgrade' : 'welcome.title')}
          </Text>
          {appVersion ? <Text color={theme.muted}>{t('welcome.version', {version: appVersion})}</Text> : null}
          {logoIsCompact(termRows) ? null : <Gap lines={1} />}
          <Box width={boxWidth} flexDirection="column">
            <Text wrap="wrap">{t('welcome.body1')}</Text>
          </Box>
        </Box>
      )}

      {screen === 'history' && (
        <ListScreen
          title={t('ui.historyTitle')}
          subtitle={t('ui.historySubtitle')}
          items={history.map((url, index) => ({key: url, value: index, label: truncate(url, listWidth - 2)}))}
          selectedIndex={listIndex}
          onActiveIndexChange={setListIndex}
          onSelect={item => {
            setUrlInput(history[item.value] ?? '')
            setScreen('input')
          }}
          emptyText={t('ui.historyEmpty')}
          termRows={termRows}
          width={listWidth}
          compactHeader={usesCompactHeader(screen, termRows)}
        />
      )}

      {screen === 'files' && (
        <ListScreen
          title={t('ui.filesTitle')}
          subtitle={shortenPath(filesDir, os.homedir(), listWidth - 2)}
          items={files.map((file, index) => ({
            key: file.path,
            value: index,
            label: formatDownloadRow(file, listWidth - 2),
          }))}
          selectedIndex={listIndex}
          onActiveIndexChange={setListIndex}
          emptyText={t('ui.filesEmpty')}
          termRows={termRows}
          width={listWidth}
          compactHeader={usesCompactHeader(screen, termRows)}
        />
      )}

      {screen === 'about' && (
        <AboutScreen
          doc={aboutDoc}
          scroll={aboutScroll}
          limit={aboutRows}
          width={columns}
          docWidth={aboutDocWidth(columns)}
          onScroll={delta =>
            setAboutScroll(scroll => clampScroll(scroll + delta, aboutDoc.lines.length, aboutRows))
          }
          isActive={screen === 'about'}
        />
      )}

      {screen === 'help' && (
        <AboutScreen
          doc={helpDoc}
          scroll={helpScroll}
          limit={helpRows}
          width={columns}
          docWidth={aboutDocWidth(columns)}
          onScroll={delta =>
            setHelpScroll(scroll => clampScroll(scroll + delta, helpDoc.lines.length, helpRows))
          }
          isActive={screen === 'help'}
        />
      )}

      {screen === 'update' && (
        <UpdateScreen
          lines={updateDocLines}
          scroll={updateScroll}
          limit={updateRows}
          width={columns}
          docWidth={aboutDocWidth(columns)}
          onScroll={delta =>
            setUpdateScroll(scroll =>
              clampScroll(scroll + delta, updateDocLines.length, updateRows),
            )
          }
          isActive={screen === 'update'}
        />
      )}

      {hintRows.length > 0 ? (
        <>
          {/* REQ-par-029 put this at 0 on done, reasoning that the block already
              grows into the air. It does not: flexGrow only hands a child what
              is left over, so with the content filling the terminal both
              spacers collapse and the path sat flush against the footer keys —
              the same collapse REQ-044 fixed above the filepath. One real line
              is enough; the other screens keep the four. */}
          {/* The menu deploys into the blank lines the input already keeps
              before the footer, with one line of air above and below: rows
              touching the input read as part of the URL, rows touching the
              footer read as shortcuts. */}
          {screen === 'input' && (commandMenuOpen || searchMode) ? (
            <Box flexDirection="column" height={COMMAND_SLOT_ROWS} width={columns} alignItems="center" flexShrink={0}>
              <Gap lines={1} />
              {commandMenuOpen ? (
                paletteMenu ? (
                  <ChoiceMenu choices={paletteChoices} selectedIndex={activeChoiceIndex} width={boxWidth} />
                ) : (
                  <CommandMenu
                    commands={commandMatches}
                    selectedIndex={activeCommandIndex}
                    width={boxWidth}
                    updateAvailable={Boolean(updateRelease)}
                  />
                )
              ) : (
                <Box flexDirection="column" width={boxWidth} alignItems="center">
                  {searchLoading && searchResults.length === 0 ? (
                    <Text color={theme.muted}>{t('search.loading', {query: urlInput.trim()})}</Text>
                  ) : searchError ? (
                    <Text color={theme.warning}>{searchError}</Text>
                  ) : searchResults.length > 0 ? (
                    // The key hints live once, in the footer (the same rows the
                    // ? help documents); a second hint line here repeated them.
                    (() => {
                      const {start, rows} = searchWindow(searchResults, searchCursor)
                      return rows.map((result, offset) => {
                        const index = start + offset
                        const active = index === searchIndex
                        return (
                          // Full-width row, not a centred bare Text: result
                          // titles have different lengths, and centring each
                          // one moved the marker column with the title. The
                          // marker stays on the box's left edge, aligned with
                          // the input prompt, at every title length.
                          <Box key={result.id} width={boxWidth} height={1} overflow="hidden">
                            <Text color={active ? theme.accent : theme.muted}>{active ? '▸ ' : '  '}</Text>
                            <Text color={active ? theme.accent : theme.muted} dimColor={!active}>
                              {formatSearchRow(result, boxWidth - 3)}
                            </Text>
                          </Box>
                        )
                      })
                    })()
                  ) : (
                    <Text color={theme.muted}>
                      {searchQueryReady(urlInput)
                        ? t('search.noResults', {query: urlInput.trim()})
                        : t('search.typeMore')}
                    </Text>
                  )}
                </Box>
              )}
              <Gap lines={1} />
            </Box>
          ) : (
            <Gap lines={footerGapLines(screen)} />
          )}
        </>
      ) : null}
      {keysBlock}
      </>
      )}
    </FullScreen>
  )
}
