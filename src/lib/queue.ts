import fs from 'node:fs/promises'
import {t} from './i18n.js'
import {prepareStorageDir} from './storage.js'
import {isNetworkDownError} from './network.js'
import {parsePlaylistItems, playlistItemsSpec} from './playlist-selection.js'
import {
  audioChoice,
  audioFallbackChoice,
  bestChoice,
  coercedPlaylistCount,
  download,
  ffmpegPreflightWarning,
  findFfmpeg,
  isPlaylistInfo,
  playlistOptions,
  probe,
  type Access,
  type Aria2cStatus,
  type DownloadChoice,
  type DownloadHandlers,
  type DownloadProgress,
  type FfmpegStatus,
  type PostprocessStage,
  type VideoInfo,
} from './ytdlp.js'
import type {FailedItem, FailurePersistence} from './failed.js'
import {
  DEFAULT_MAX_RETRY_ATTEMPTS,
  DEFAULT_RETRY_BACKOFF_MS,
} from './constants.js'

/** The options that travelled with a queued item, not the current run's. */
export type QueueItemOptions = Partial<
  Pick<QueueRunOptions, 'outDir' | 'filenameTemplate' | 'extraArgs' | 'sections' | 'preciseCut'>
>

export type QueueItem = {
  url: string
  playlistIndex?: number
  /**
   * Stable id for a resumed item. A new item omits it and the queue assigns
   * `item-N`; a persisted item carries the id its row was saved under, so a
   * patch after the restart reaches the same row.
   */
  id?: string
  /** A format chosen before the restart: replay it instead of opening a picker. */
  choice?: DownloadChoice
  /** Options in force when the item was queued (D-queue-store). */
  options?: QueueItemOptions
  /** Persisted pause state. A paused item is skipped by pump, never dropped. */
  paused?: boolean
}
export type QueueOutcome = {filepaths: string[]; errors: string[]; cancelled: boolean; networkHold?: boolean}
export type Outcome = {
  filepaths?: string[]
  errors?: string[]
  cancelled?: boolean
  networkHold?: boolean
  /** The user confirmed an in-app update (9.1); run.tsx applies it after the TUI exits. */
  applyUpdate?: {
    method: 'git' | 'npm-global' | 'portable'
    version: string
    root?: string
    portable?: {url: string; sha256: string}
  }
}

// DRM-style failures (permanent 403 on the video stream) fall back to
// audio-only once — a fresh extraction cannot fix them (D-DRM)
const AUDIO_FALLBACK_RE = /403|DRM|unable to download video data|protected/i

// B3: above this per-entry window a playlist download falls back to the single
// whole-playlist yt-dlp pass (D13) — 500 fresh extractions would take hours
// and hammer the extractor
const PLAYLIST_ENTRY_WINDOW_LIMIT = 500

/** Real timeout-based backoff wait; tests inject a no-op via QueueDeps.sleep. */
function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve()
  return new Promise(resolve => {
    const onAbort = () => {
      clearTimeout(id)
      resolve()
    }
    const id = setTimeout(() => {
      // LOW-3: natural resolve must release the abort listener — leaving it
      // {once:true} leaks one listener per sleep call until the signal aborts
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, {once: true})
  })
}

/** Expand a playlist url into per-entry queue items, 1-based (D8). */
export function playlistItems(url: string, count: number): QueueItem[] {
  return Array.from({length: count}, (_, i) => ({url, playlistIndex: i + 1}))
}

// DI seam — node:test fakes replace the real spawn-based functions (D9)
export type QueueDeps = {
  probe?: typeof probe
  download?: typeof download
  findFfmpeg?: typeof findFfmpeg
  /** Backoff wait between retries; tests inject a no-op to keep suites fast. */
  sleep?: (ms?: number, signal?: AbortSignal) => Promise<void>
}

export type QueueRunOptions = {
  ytdlp: string
  outDir: string
  ffmpeg: FfmpegStatus
  resume?: boolean
  /** Jar, browser cookies and their user agent, shared by probe and download. */
  access?: Access
  embedMetadata?: boolean
  subs?: string
  /** --no-update into probe/download argv: suppress yt-dlp's stale warning (REQ-022). */
  noUpdate?: boolean
  retries?: number
  fragmentRetries?: number
  retrySleep?: string
  socketTimeout?: number
  downloadArchive?: string
  breakOnExisting?: boolean
  /** REQ-029: SponsorBlock categories, expanded by parseSponsorBlockCategories. */
  sponsorblockRemove?: string
  sponsorblockMark?: string
  /** REQ-031 */
  embedThumbnail?: boolean
  embedSubs?: boolean
  aria2c?: Aria2cStatus
  aria2cShimDir?: string
  /** --js-runtimes value (see resolveJsRuntime); undefined lets yt-dlp default. */
  jsRuntime?: string
  limitRate?: string
  concurrentFragments?: number
  impersonate?: string
  /** 9.2: headless --playlist-items spec. The TUI carries its marks on the
   * choice instead; either way only the selected entries download. */
  playlistItems?: string
  filenameTemplate?: string
  /** REQ-030: raw yt-dlp args from --arg/--template. */
  extraArgs?: string[]
  /** 3.4: per-download cut specs; they survive a retry of this item. */
  sections?: string[]
  /** 3.4: re-encode so the cut lands on the requested time. */
  preciseCut?: boolean
  /** Base wait (ms) before each fresh-extraction retry, doubled per attempt (aria2 retry-wait). */
  retryBackoffMs?: number
  /** Max fresh-extraction retries after the first download attempt fails. */
  maxRetryAttempts?: number
  // TTY defers to the picker (async promise resolved on select), scriptable
  // resolves immediately; 'cancel' aborts the queue. 'playlist' is now a real
  // DownloadChoice (flagged playlist:true) returned by playlistOptions.
  choiceFor: (
    info: VideoInfo,
  ) => DownloadChoice | 'pick' | 'cancel' | Promise<DownloadChoice | 'pick' | 'cancel'>
  signal?: AbortSignal
  onItem?: (index: number) => void // per-item hook for UI state (url, "video i/N")
  onRetry?: () => void // fired before the fresh-extraction retry
  onAudioFallback?: () => void // fired before the audio-only fallback download (video stream DRM-blocked)
  onProgress?: (progress: DownloadProgress) => void
  onProcessing?: (stage?: PostprocessStage) => void
  onStatus?: (message: string) => void
  /**
   * Fired once per item at its terminal state — never for a network hold,
   * which is unfinished work, not a result. Headless runners report and
   * persist per item from here; the TUI leaves it unset.
   */
  onItemSettled?: (
    item: QueueItem,
    result: {status: 'done' | 'error' | 'cancelled'; filepaths: string[]; errors: string[]},
  ) => void
}

export type ItemResult = {filepaths: string[]; errors: string[]; cancelled: boolean; networkHold?: boolean}

/** Per-item callbacks threaded through runItem (D2): drivers bind their own
 * progress/processing/retry handlers — runQueue from opts, parallelQueue per
 * itemId. */
export type ItemHooks = {
  onRetry?: () => void // fired before the fresh-extraction retry
  onAudioFallback?: () => void // fired before the audio-only fallback download (video stream DRM-blocked)
  onProgress?: (progress: DownloadProgress) => void
  onProcessing?: (stage?: PostprocessStage) => void
}

/**
 * Shared per-item pipeline (D2): probe → choiceFor → playlist-expand →
 * per-entry download → fresh-extraction retry, with per-entry isolation.
 * `signal` is the abort source for THIS item — runQueue passes opts.signal,
 * parallelQueue passes the item's controller.signal. Drivers interpret the
 * result: runQueue maps an item cancel to `cancelled=true, break`
 * (byte-identical legacy behavior); parallelQueue maps it to an item-only
 * cancel. Downloads always re-extract — never reuse the probe's cached info.
 */
export async function runItem(
  item: QueueItem,
  opts: QueueRunOptions,
  signal: AbortSignal | undefined,
  hooks: ItemHooks,
  deps: QueueDeps = {},
): Promise<ItemResult> {
  const doProbe = deps.probe ?? probe
  const doDownload = deps.download ?? download
  const filepaths: string[] = []
  const errors: string[] = []
  let cancelled = false
  // Set only for a reusable read-cache entry. A one-shot temp file is deleted
  // immediately, because the download cannot use it after it is gone.
  let reusableInfo: string | undefined

  if (signal?.aborted) {
    cancelled = true
    return {filepaths, errors, cancelled}
  }
  let info: VideoInfo
  try {
    const result = await doProbe(
      opts.ytdlp,
      item.url,
      signal,
      opts.access,
      opts.noUpdate,
      {
        retries: opts.retries,
        fragmentRetries: opts.fragmentRetries,
        retrySleep: opts.retrySleep,
        socketTimeout: opts.socketTimeout,
        downloadArchive: opts.downloadArchive,
        breakOnExisting: opts.breakOnExisting,
        extraArgs: opts.extraArgs,
        ...(opts.jsRuntime === undefined ? {} : {jsRuntime: opts.jsRuntime}),
        ...(opts.impersonate === undefined ? {} : {impersonate: opts.impersonate}),
      },
    )
    info = result.info
    // B1: a one-shot temp file cannot be replayed later; clean it up. A read
    // cache entry is persistent and is handed to download() instead.
    reusableInfo = result.cached === true ? result.infoJsonPath : undefined
    if (!reusableInfo) void fs.rm(result.infoJsonPath, {force: true}).catch(() => {})
  } catch (error) {
    if (signal?.aborted) {
      cancelled = true
      return {filepaths, errors, cancelled}
    }
    const message = error instanceof Error ? error.message : String(error)
    // 2.6: the first probe of an item after the connection drops is exactly
    // this error. Nothing was recorded as failed — it is unfinished work.
    if (isNetworkDownError(message)) return {filepaths, errors, cancelled, networkHold: true}
    errors.push(message)
    return {filepaths, errors, cancelled}
  }
  if (signal?.aborted) {
    cancelled = true
    return {filepaths, errors, cancelled}
  }
  const choice = await opts.choiceFor(info)
  if (choice === 'cancel' || signal?.aborted) {
    cancelled = true
    return {filepaths, errors, cancelled}
  }
  if (choice === 'pick') {
    // TTY-deferred — the app resolves the pick before calling runQueue (T5)
    errors.push(t('queue.pickUnavailable', {url: item.url}))
    return {filepaths, errors, cancelled}
  }
  // Remember the answer on the item: a headless retry records it back into
  // the failed history so the next attempt replays this format (7.3).
  item.choice = choice
  const handlers: DownloadHandlers = {
    onProgress: hooks.onProgress ?? (() => {}),
    onProcessing: hooks.onProcessing ?? (() => {}),
  }
  if (choice.playlist) {
    // Playlist expansion (REQ-018): iterate every entry with a fresh
    // extraction per entry. The option carries its own args — a per-entry
    // selector (360p or capped MAX) that yt-dlp re-evaluates for each video.
    if (!isPlaylistInfo(info)) {
      errors.push(t('queue.playlistMissing', {url: item.url}))
      return {filepaths, errors, cancelled}
    }
    const count = coercedPlaylistCount(info)
    if (count === 0) {
      errors.push(t('queue.playlistEmpty', {url: item.url}))
      return {filepaths, errors, cancelled}
    }
    // 9.2: an entry selection narrows the run. The picker's marks ride on the
    // choice; the headless flag arrives as a spec on the run options. The
    // per-entry window iterates only what was asked for; the single-pass
    // branch hands yt-dlp the same set as --playlist-items.
    const requested =
      choice.playlistItems ??
      (opts.playlistItems ? parsePlaylistItems(opts.playlistItems) : undefined)
    const selection =
      requested === undefined
        ? undefined
        : [...new Set(requested)]
            .sort((a, b) => a - b)
            .filter(i => typeof count !== 'number' || (i >= 1 && i <= count))
    if (selection !== undefined && selection.length === 0) {
      errors.push(t('queue.playlistSelectionEmpty'))
      return {filepaths, errors, cancelled}
    }
    // Per-entry quality: the option's own args carry a per-entry selector that
    // yt-dlp re-evaluates for each video. If a playlist option ever lacks args,
    // fall back to a capped MAX selector — NEVER the probe's first-video choice,
    // which would clamp every entry to the first video's resolution.
    const entryChoice: DownloadChoice =
      choice.args.length > 0
        ? choice
        : {
            kind: 'video',
            label: t('queue.maxPerEntry'),
            args: ['-f', 'bv*[height<=1080]+ba/b[height<=1080]/b', '--merge-output-format', 'mp4'],
            playlist: true,
          }
    const entryBase = {
      ytdlp: opts.ytdlp,
      choice: entryChoice,
      outDir: opts.outDir,
      ffmpeg: opts.ffmpeg,
      resume: opts.resume,
      access: opts.access,
      embedMetadata: opts.embedMetadata,
      subs: opts.subs,
      noUpdate: opts.noUpdate,
      retries: opts.retries,
      fragmentRetries: opts.fragmentRetries,
      retrySleep: opts.retrySleep,
      socketTimeout: opts.socketTimeout,
      downloadArchive: opts.downloadArchive,
      breakOnExisting: opts.breakOnExisting,
      sponsorblockRemove: opts.sponsorblockRemove,
      sponsorblockMark: opts.sponsorblockMark,
      embedThumbnail: opts.embedThumbnail,
      embedSubs: opts.embedSubs,
      aria2c: opts.aria2c,
      aria2cShimDir: opts.aria2cShimDir,
      jsRuntime: opts.jsRuntime,
      limitRate: opts.limitRate,
      concurrentFragments: opts.concurrentFragments,
      impersonate: opts.impersonate,
      filenameTemplate: opts.filenameTemplate,
      extraArgs: opts.extraArgs,
      sections: opts.sections,
      preciseCut: opts.preciseCut,
      ...(selection ? {playlistItems: playlistItemsSpec(selection)} : {}),
    }
    if (typeof count === 'number' && count > 0 && count <= PLAYLIST_ENTRY_WINDOW_LIMIT) {
      // REQ-033: a playlist is ONE download unit. Every per-entry merge happens
      // inside that entry's own yt-dlp run, so those [Merger] lines are part of
      // the download, not a separate phase. Letting them reach onProcessing put
      // the row into 'processing' after the FIRST entry and left it there for
      // the rest of the playlist — which is why "procesando" used to sit there
      // for minutes while it was plainly still downloading.
      let done = 0
      const total = selection?.length ?? count
      const aggregateHandlers: DownloadHandlers = {
        ...handlers,
        onProcessing: () => {},
        onProgress: p => {
          const fraction = p.totalBytes ? Math.min(1, p.downloadedBytes / p.totalBytes) : 0
          handlers.onProgress({
            ...p,
            // reuse the existing part/totalParts path so the row's existing
            // "parte X/Y" label reads "3/300" with no UI change
            part: done,
            totalParts: total,
            playlist: {done, total, fraction},
          })
        },
      }
      const indexes =
        selection ?? Array.from({length: count as number}, (_, k) => k + 1)
      for (const i of indexes) {
        if (signal?.aborted) {
          cancelled = true
          break
        }
        try {
          const filepath = await doDownload({...entryBase, url: item.url, playlist: true, playlistItems: undefined, playlistIndex: i}, aggregateHandlers, signal)
          if (filepath) filepaths.push(filepath)
          done++
        } catch (error) {
          if (signal?.aborted) {
            cancelled = true
            break
          }
          const message = error instanceof Error ? error.message : String(error)
          // 2.6: a cut is not a per-entry failure. What already landed is kept;
          // the rest of the playlist stays in the queue for the next attempt.
          if (isNetworkDownError(message)) return {filepaths, errors, cancelled, networkHold: true}
          // per-entry error isolation — remaining entries continue (REQ-019)
          errors.push(message)
          done++
        }
      }
    } else {
      // D13: playlist_count unknown — single yt-dlp run with --no-abort-on-error
      // (buildDownloadArgs), so one removed/unavailable entry is skipped instead
      // of aborting the whole playlist. Collect every printed filepath and each
      // skipped-entry ERROR so valid entries count and skips surface as errors.
      const allFiles: string[] = []
      const skipped: string[] = []
      const playlistHandlers: DownloadHandlers = {
        ...handlers,
        onFile: filepathLine => allFiles.push(filepathLine),
        onSkip: message => skipped.push(message),
        // REQ-033: same rule as the per-entry branch — yt-dlp merges each entry
        // inline while it downloads it, so none of those lines is the end of the
        // playlist
        onProcessing: () => {},
      }
      try {
        await doDownload({...entryBase, url: item.url, playlist: true}, playlistHandlers, signal)
      } catch (error) {
        if (signal?.aborted) {
          cancelled = true
          // preserve any files already collected via onFile before abort
          filepaths.push(...allFiles)
          for (const message of skipped) {
            if (!errors.includes(message)) errors.push(message)
          }
          return {filepaths, errors, cancelled}
        }
        const message = error instanceof Error ? error.message : String(error)
        if (isNetworkDownError(message)) {
          // the run was cut mid-playlist: keep every file already collected and
          // let the driver requeue the item instead of recording a failure
          filepaths.push(...allFiles)
          for (const skippedMessage of skipped) {
            if (!errors.includes(skippedMessage)) errors.push(skippedMessage)
          }
          return {filepaths, errors, cancelled, networkHold: true}
        }
        errors.push(message)
      }
      // preserve files even when the whole-playlist run rejects (e.g. last entry deleted
      // with no final filepath) — without this, a single removed video makes the run report 0 files
      filepaths.push(...allFiles)
      for (const message of skipped) {
        if (!errors.includes(message)) errors.push(message)
      }
    }
    // REQ-033: the ONE processing tick for the whole playlist, after every entry
    // has finished downloading. Both strategies converge here, so the short
    // final phase — collecting N results, any trailing embed, the done screen —
    // is all that is left under that label. The per-entry merges above are part
    // of the download, because that is when those bytes actually arrive.
    handlers.onProcessing('finalizing')
    return {filepaths, errors, cancelled}
  }
  const base = {
    ytdlp: opts.ytdlp,
    choice,
    outDir: opts.outDir,
    ffmpeg: opts.ffmpeg,
    ...(reusableInfo ? {infoJsonPath: reusableInfo} : {}),
    resume: opts.resume,
    // A2: auth was silently dropped on retries and the DRM fallback (it lived
    // only on the first attempt) — the whole access object is part of the
    // effective auth surface, keep it on every extraction
    access: opts.access,
    embedMetadata: opts.embedMetadata,
    subs: opts.subs,
    noUpdate: opts.noUpdate,
    retries: opts.retries,
    fragmentRetries: opts.fragmentRetries,
    retrySleep: opts.retrySleep,
    socketTimeout: opts.socketTimeout,
    downloadArchive: opts.downloadArchive,
    breakOnExisting: opts.breakOnExisting,
    sponsorblockRemove: opts.sponsorblockRemove,
    sponsorblockMark: opts.sponsorblockMark,
    embedThumbnail: opts.embedThumbnail,
    embedSubs: opts.embedSubs,
    aria2c: opts.aria2c,
    aria2cShimDir: opts.aria2cShimDir,
    jsRuntime: opts.jsRuntime,
    limitRate: opts.limitRate,
    concurrentFragments: opts.concurrentFragments,
    impersonate: opts.impersonate,
    playlistItems: opts.playlistItems,
    filenameTemplate: opts.filenameTemplate,
    extraArgs: opts.extraArgs,
    sections: opts.sections,
    preciseCut: opts.preciseCut,
  }
  try {
    // always re-extract — probe's infoJsonPath URLs expire before download starts
    const filepath = await doDownload(
        {...base, url: item.url, ...(item.playlistIndex ? {playlistIndex: item.playlistIndex} : {})},
        handlers,
        signal,
      )
      if (filepath) filepaths.push(filepath)
  } catch (error) {
    if (signal?.aborted) {
      cancelled = true
      return {filepaths, errors, cancelled}
    }
    const firstMessage = error instanceof Error ? error.message : String(error)
    // 2.6: a transport error often reads "unable to download video data", which
    // AUDIO_FALLBACK_RE also matches (it was written for 403/DRM). A dropped
    // connection is NOT a permanent stream failure — never divert it into the
    // audio fallback, or a recoverable cut gets recorded as two item failures.
    // Let it reach the retry loop, where an exhausted transport error holds (2.6).
    if (!isNetworkDownError(firstMessage) && choice.kind === 'video' && AUDIO_FALLBACK_RE.test(firstMessage)) {
      // MED-3: DRM is permanent on the FIRST failure too — a fresh extraction
      // cannot fix it, so skip the backoff/retry loop entirely and fall back
      // to audio-only right away (the retry-loop check below stays for the
      // later-failure case)
      hooks.onAudioFallback?.()
      try {
        const drmPath = await doDownload(
          {
            ...base,
            url: item.url,
            choice: audioFallbackChoice(info, opts.ffmpeg),
            ...(item.playlistIndex ? {playlistIndex: item.playlistIndex} : {}),
          },
          handlers,
          signal,
        )
        if (drmPath) filepaths.push(drmPath)
      } catch (audioError) {
        if (signal?.aborted) {
          cancelled = true
          return {filepaths, errors, cancelled}
        }
        const message = audioError instanceof Error ? audioError.message : String(audioError)
        return {filepaths, errors: [...errors, ...(firstMessage ? [firstMessage] : []), message], cancelled}
      }
      return {filepaths, errors, cancelled}
    }
    // transient network/server error — retry with a fresh extraction and
    // exponential backoff (aria2 retry-wait pattern, P0): yt-dlp's own burst
    // retries give up within seconds on a real cut, so a brief outage gets a
    // real wait (1s * 2^attempt) before re-extracting so it can recover
    const baseWait = opts.retryBackoffMs ?? DEFAULT_RETRY_BACKOFF_MS
    const maxAttempts = opts.maxRetryAttempts ?? DEFAULT_MAX_RETRY_ATTEMPTS
    const doSleep = deps.sleep ?? sleepMs
    let lastError: unknown = error
    let drmMessage: string | undefined
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (signal?.aborted) {
        cancelled = true
        return {filepaths, errors, cancelled}
      }
      hooks.onRetry?.()
      // exponential backoff BEFORE this fresh extraction — let a short cut recover
      await doSleep(baseWait * 2 ** attempt, signal)
      if (signal?.aborted) {
        cancelled = true
        return {filepaths, errors, cancelled}
      }
      try {
        const retryPath = await doDownload(
          {
            ...base,
            url: item.url,
            // A retry is the moment to re-extract: the cached signed URLs have
            // already failed once, so replaying them would only fail again.
            infoJsonPath: undefined,
            ...(item.playlistIndex ? {playlistIndex: item.playlistIndex} : {}),
          },
          handlers,
          signal,
        )
        if (retryPath) filepaths.push(retryPath)
        return {filepaths, errors, cancelled}
      } catch (retryError) {
        if (signal?.aborted) {
          cancelled = true
          return {filepaths, errors, cancelled}
        }
        const message = retryError instanceof Error ? retryError.message : String(retryError)
        // same priority on retries: keep a transport cut in the retry loop so it
        // can hold the run, rather than turning it into an audio-fallback failure
        if (!isNetworkDownError(message) && choice.kind === 'video' && AUDIO_FALLBACK_RE.test(message)) {
          // DRM is permanent — a fresh extraction cannot fix it, so stop
          // retrying and fall back to audio-only (D-DRM)
          drmMessage = message
          break
        }
        lastError = retryError
      }
    }
    if (drmMessage !== undefined) {
      hooks.onAudioFallback?.()
      try {
        const drmPath = await doDownload(
            {
              ...base,
              url: item.url,
              choice: audioFallbackChoice(info, opts.ffmpeg),
              ...(item.playlistIndex ? {playlistIndex: item.playlistIndex} : {}),
            },
            handlers,
            signal,
          )
          if (drmPath) filepaths.push(drmPath)
      } catch (error3) {
        if (signal?.aborted) {
          cancelled = true
          return {filepaths, errors, cancelled}
        }
        errors.push(error3 instanceof Error ? error3.message : String(error3))
      }
      return {filepaths, errors, cancelled}
    }
    const lastMessage = lastError instanceof Error ? lastError.message : String(lastError)
    // 2.6: after the retries, a transport error means the connection is gone —
    // hold the item, do not write a failure the user did not cause. Proxy
    // failures are excluded inside isNetworkDownError (fail-closed).
    if (isNetworkDownError(lastMessage)) return {filepaths, errors, cancelled, networkHold: true}
    errors.push(lastMessage)
  }
  return {filepaths, errors, cancelled}
}

/**
 * Sequential download driver shared by the TTY app, batch and scriptable
 * paths (D9). Probes each item, asks the caller for a choice, downloads with
 * a fresh extraction each time. Each item runs through the shared runItem
 * pipeline (D2); an item cancel aborts the whole queue.
 */
export async function runQueue(
  items: QueueItem[],
  opts: QueueRunOptions,
  deps: QueueDeps = {},
): Promise<QueueOutcome> {
  const filepaths: string[] = []
  const errors: string[] = []
  let cancelled = false
  let networkHold = false

  const hooks: ItemHooks = {
    onRetry: opts.onRetry,
    onAudioFallback: opts.onAudioFallback,
    onProgress: opts.onProgress,
    onProcessing: opts.onProcessing,
  }

  for (const [index, item] of items.entries()) {
    if (opts.signal?.aborted) {
      cancelled = true
      break
    }
    opts.onItem?.(index)
    // a saved format replays instead of asking choiceFor again — the same
    // short-circuit the parallel driver applies for a resumed item (7.3)
    const itemOpts: QueueRunOptions = item.choice
      ? {...opts, choiceFor: () => item.choice as DownloadChoice}
      : opts
    const result = await runItem(item, itemOpts, opts.signal, hooks, deps)
    filepaths.push(...result.filepaths)
    errors.push(...result.errors)
    if (!result.networkHold) {
      opts.onItemSettled?.(item, {
        status: result.cancelled ? 'cancelled' : result.errors.length > 0 ? 'error' : 'done',
        filepaths: result.filepaths,
        errors: result.errors,
      })
    }
    if (result.cancelled) {
      cancelled = true
      break
    }
    if (result.networkHold) {
      // the remaining items are untouched work, not failures (2.6)
      networkHold = true
      break
    }
  }

  return {filepaths, errors, cancelled, ...(networkHold ? {networkHold: true} : {})}
}

// ── parallelQueue driver (D1/D3/D11) ────────────────────────────────────────

export type ItemStateStatus =
  | 'probing'
  | 'queued'
  | 'picking'
  | 'downloading'
  | 'processing'
  | 'refreshing'
  | 'audio-fallback'
  | 'done'
  | 'error'
  | 'cancelled'

export type DoneInfo = {filepaths: string[]; errors: string[]; cancelled: boolean; aborted?: boolean}

export type ParallelQueueOptions = {
  ytdlp: string
  outDir: string
  ffmpeg: FfmpegStatus
  resume?: boolean
  /** Jar, browser cookies and their user agent, shared by probe and download. */
  access?: Access
  embedMetadata?: boolean
  subs?: string
  noUpdate?: boolean
  retries?: number
  fragmentRetries?: number
  retrySleep?: string
  socketTimeout?: number
  downloadArchive?: string
  breakOnExisting?: boolean
  /** REQ-029: SponsorBlock categories, expanded by parseSponsorBlockCategories. */
  sponsorblockRemove?: string
  sponsorblockMark?: string
  /** REQ-031 */
  embedThumbnail?: boolean
  embedSubs?: boolean
  aria2c?: Aria2cStatus
  aria2cShimDir?: string
  /** --js-runtimes value (see resolveJsRuntime); undefined lets yt-dlp default. */
  jsRuntime?: string
  limitRate?: string
  concurrentFragments?: number
  impersonate?: string
  /** 9.2: headless --playlist-items spec. The TUI carries its marks on the
   * choice instead; either way only the selected entries download. */
  playlistItems?: string
  filenameTemplate?: string
  /** REQ-030: raw yt-dlp args from --arg/--template. */
  extraArgs?: string[]
  /** 3.4: per-download cut specs; persisted per item and replayed on retry. */
  sections?: string[]
  /** 3.4: re-encode so the cut lands on the requested time. */
  preciseCut?: boolean
  /** Base wait (ms) before each fresh-extraction retry, doubled per attempt (aria2 retry-wait). */
  retryBackoffMs?: number
  /** Max fresh-extraction retries after the first download attempt fails. */
  maxRetryAttempts?: number
  /** Max concurrent tasks, default 3 (REQ-par-002, D-P1). */
  cap?: number
  /** Start held: queued items wait until release(). The state survives a restart. */
  held?: boolean
  /** Persisted choice for this item was replayed instead of opening a picker. */
  onItemChoice?: (itemId: string, choice: DownloadChoice) => void
  /** 'cancel' cancels only this item — siblings' signals stay untouched (REQ-par-003). 'playlist' is a real DownloadChoice (flagged playlist:true). */
  choiceFor: (
    info: VideoInfo,
  ) => DownloadChoice | 'cancel' | Promise<DownloadChoice | 'cancel'>
  onItemState: (itemId: string, status: ItemStateStatus, stage?: PostprocessStage) => void
  /**
   * Why an item failed, per item. The done screen aggregates every error at the
   * end of the run; the background tray needs the reason WHILE the job sits
   * there as a ✗, because there is no done screen to open.
   */
  onItemError?: (itemId: string, message: string) => void
  onTitle: (itemId: string, title: string) => void
  onProgress: (itemId: string, progress: DownloadProgress) => void
  /** Fires once when the pool drains — aggregation lands with T3b (REQ-par-004). */
  onAllDone: (done: DoneInfo) => void
  /** 2.6: the connection dropped — the pool holds and the item goes back to queued. */
  onNetworkHold?: () => void
  deps?: QueueDeps
}

export type ParallelQueue = {
  /** Enqueue an item; returns its itemId. Never awaits the pool (REQ-par-001). */
  start: (item: QueueItem) => string
  /** Abort every running item; queued items never start; outcome marked cancelled (REQ-par-010/011). */
  cancelAll: () => void
  /** Partial aggregation of settled items, for early-exit reporting (REQ-par-019). */
  currentOutcome: () => DoneInfo
  /** True while any item is running or queued. */
  hasActive: () => boolean
  /** Number of items whose picker is open — the onAllDone deferral guard (REQ-par-017). */
  pendingPicks: () => number
  /** Pause one queued item: pump skips it but it keeps its place and its row. */
  pause: (itemId: string) => boolean
  /** Resume one paused item and let pump reconsider the head. */
  resume: (itemId: string) => boolean
  /** Drop a queued item (or abort a running one). Not a failure: no outcome entry. */
  remove: (itemId: string) => boolean
  /** Stop starting queued work. Running items are not interrupted. */
  hold: () => void
  /** Allow pump to start queued work again. */
  release: () => void
  isHeld: () => boolean
}

type ParallelQueueEntry = {item: QueueItem; itemId: string; controller: AbortController}

/**
 * Stateful closure factory (D1, D9 pattern — DI'd like runQueue): owns a FIFO
 * pool capped at `cap` (default 3) concurrent tasks with one AbortController
 * per item. pump() starts the queue head whenever a slot frees (REQ-par-002);
 * cancelAll() aborts every running controller and drops queued items so they
 * never start (REQ-par-010). Each task runs the shared runItem pipeline with
 * the item's own signal (D2) — a per-item abort or failure never touches a
 * sibling's signal (REQ-par-003). All state is closure-local: a parallel run
 * leaves nothing behind for a later runQueue run (REQ-par-022 s2).
 */
export function createParallelQueue(opts: ParallelQueueOptions): ParallelQueue {
  const cap = Math.max(1, opts.cap ?? 3)
  const active = new Set<string>()
  const queue: ParallelQueueEntry[] = []
  // every live item (queued or running) so cancelAll can abort all of them
  const controllers = new Map<string, AbortController>()
  const outcome: DoneInfo = {filepaths: [], errors: [], cancelled: false, aborted: false}
  let nextId = 0
  // open pickers — onAllDone defers while > 0 (REQ-par-017, D10)
  let pendingPicks = 0
  // one-shot guard — fires onAllDone at most once per queue instance (REQ-par-004)
  let drained = false
  // the queue is paused: queued work waits, running work is not interrupted
  let held = opts.held ?? false

  const baseRunOpts: Omit<QueueRunOptions, 'choiceFor'> = {
    ytdlp: opts.ytdlp,
    outDir: opts.outDir,
    ffmpeg: opts.ffmpeg,
    resume: opts.resume,
    access: opts.access,
    embedMetadata: opts.embedMetadata,
    subs: opts.subs,
    noUpdate: opts.noUpdate,
    retries: opts.retries,
    fragmentRetries: opts.fragmentRetries,
    retrySleep: opts.retrySleep,
    socketTimeout: opts.socketTimeout,
    downloadArchive: opts.downloadArchive,
    breakOnExisting: opts.breakOnExisting,
    sponsorblockRemove: opts.sponsorblockRemove,
    sponsorblockMark: opts.sponsorblockMark,
    embedThumbnail: opts.embedThumbnail,
    embedSubs: opts.embedSubs,
    aria2c: opts.aria2c,
    aria2cShimDir: opts.aria2cShimDir,
    jsRuntime: opts.jsRuntime,
    limitRate: opts.limitRate,
    concurrentFragments: opts.concurrentFragments,
    impersonate: opts.impersonate,
    playlistItems: opts.playlistItems,
    filenameTemplate: opts.filenameTemplate,
    extraArgs: opts.extraArgs,
    sections: opts.sections,
    preciseCut: opts.preciseCut,
    retryBackoffMs: opts.retryBackoffMs,
    maxRetryAttempts: opts.maxRetryAttempts,
  }

  function itemHooks(itemId: string): ItemHooks {
    return {
      onRetry: () => opts.onItemState(itemId, 'refreshing'),
      onAudioFallback: () => opts.onItemState(itemId, 'audio-fallback'),
      onProgress: progress => opts.onProgress(itemId, progress),
      onProcessing: stage => opts.onItemState(itemId, 'processing', stage),
    }
  }

  function runTask(entry: ParallelQueueEntry): void {
    active.add(entry.itemId)
    opts.onItemState(entry.itemId, 'probing')
    const itemOptions = entry.item.options
    const runOpts: QueueRunOptions = {
      ...baseRunOpts,
      // an item saved before the restart outranks the options the new process
      // happens to have: it was queued for THAT directory and THAT template
      ...(itemOptions?.outDir === undefined ? {} : {outDir: itemOptions.outDir}),
      ...(itemOptions?.filenameTemplate === undefined
        ? {}
        : {filenameTemplate: itemOptions.filenameTemplate}),
      ...(itemOptions?.extraArgs === undefined ? {} : {extraArgs: itemOptions.extraArgs}),
      ...(itemOptions?.sections === undefined ? {} : {sections: itemOptions.sections}),
      ...(itemOptions?.preciseCut === undefined ? {} : {preciseCut: itemOptions.preciseCut}),
      choiceFor: async info => {
        opts.onTitle(entry.itemId, info.title)
        if (entry.item.choice) {
          // a resumed item reproduces its decision instead of asking again
          opts.onItemChoice?.(entry.itemId, entry.item.choice)
          opts.onItemState(entry.itemId, 'downloading')
          return entry.item.choice
        }
        opts.onItemState(entry.itemId, 'picking')
        // the picker is open — onAllDone must wait for this item (REQ-par-017)
        pendingPicks++
        try {
          const result = await opts.choiceFor(info)
          if (result !== 'cancel') {
            opts.onItemState(entry.itemId, 'downloading')
            // 2.6: keep the answer on the item too, so a network hold can
            // requeue it without asking the same question again on release
            entry.item.choice = result
            // the app persists the answer so a restart does not ask again
            opts.onItemChoice?.(entry.itemId, result)
          }
          return result
        } finally {
          pendingPicks--
        }
      },
    }
    void (async () => {
      let requeued = false
      try {
        const result = await runItem(entry.item, runOpts, entry.controller.signal, itemHooks(entry.itemId), opts.deps)
        outcome.filepaths.push(...result.filepaths)
        outcome.errors.push(...result.errors)
        if (result.networkHold) {
          // 2.6: a dropped connection is not an item failure. The work goes back
          // to the head of the queue with a fresh signal, and the pool holds so
          // no sibling starts while the link is down. Nothing reaches errors,
          // so no failure is recorded and no ✗ is painted.
          requeued = true
          const controller = new AbortController()
          queue.unshift({item: entry.item, itemId: entry.itemId, controller})
          controllers.set(entry.itemId, controller)
          held = true
          opts.onItemState(entry.itemId, 'queued')
          opts.onNetworkHold?.()
        } else {
          // a cancelled item (picker-ESC or abort) must NOT render as a successful
          // 'done' ✓ — it produced nothing — nor as an 'error' ✗: it renders as a
          // distinct terminal 'cancelled'. Only a clean download is 'done'.
          const status: ItemStateStatus = result.cancelled
            ? 'cancelled'
            : result.errors.length > 0
              ? 'error'
              : 'done'
          if (status === 'error') opts.onItemError?.(entry.itemId, result.errors[0] ?? '')
          opts.onItemState(entry.itemId, status)
        }
      } catch (error) {
        // runItem catches its own failures; this guards a rejecting choiceFor
        const message = error instanceof Error ? error.message : String(error)
        outcome.errors.push(message)
        opts.onItemError?.(entry.itemId, message)
        opts.onItemState(entry.itemId, 'error')
      } finally {
        active.delete(entry.itemId)
        // a requeued item keeps its fresh controller — deleting it here would
        // leave a queued row whose cancel button points at a dead signal
        if (!requeued) controllers.delete(entry.itemId)
        pump()
      }
    })().catch(error => {
        // last-resort: pump() in finally threw or the catch block itself threw
        active.delete(entry.itemId)
        controllers.delete(entry.itemId)
        const message = error instanceof Error ? error.message : String(error)
        if (!outcome.errors.includes(message)) outcome.errors.push(message)
      })
  }

  // start the queue head while slots are free — the slot-freeing trigger after
  // every task settle (D3)
  function pump(): void {
    try {
      // held stops starting, never settling: a run whose last item lands while
      // the queue is held must still report that it drained
      if (!held) {
        while (active.size < cap && queue.length > 0) {
          // paused items keep their place but not their turn
          const index = queue.findIndex(entry => !entry.item.paused)
          if (index === -1) break
          const [entry] = queue.splice(index, 1)
          try {
            runTask(entry)
          } catch (error) {
            outcome.errors.push(error instanceof Error ? error.message : String(error))
            active.delete(entry.itemId)
            controllers.delete(entry.itemId)
          }
        }
      }
    } catch (error) {
      // the drain loop itself broke, not a single item — record it so the done
      // screen shows the run was cut short (REQ-par-016) instead of the failure
      // vanishing into an empty catch
      outcome.errors.push(error instanceof Error ? error.message : String(error))
    }
    try {
      checkDrained()
    } catch {
      // a throwing onAllDone is a UI-callback bug, deliberately swallowed: the
      // items already settled and the outcome was already delivered, so pushing
      // it onto errors would render a successful run as a failure (C2)
    }
  }

  // onAllDone fires exactly once when nothing runs, no picker is open and no
  // paused/held item still owns a row — active===0 no longer implies an empty
  // queue now that pump can skip (REQ-par-004/014, D10)
  function checkDrained(): void {
    if (drained) return
    if (active.size === 0 && pendingPicks === 0 && queue.length === 0) {
      drained = true
      opts.onAllDone(currentOutcome())
    }
  }

  function start(item: QueueItem): string {
    const itemId = item.id ?? nextItemId()
    // an explicit id that collides would make two rows unreachable; a
    // generated one is already unique by construction
    if (controllers.has(itemId)) throw new Error(`duplicate queue item id: ${itemId}`)
    const controller = new AbortController()
    queue.push({item, itemId, controller})
    controllers.set(itemId, controller)
    opts.onItemState(itemId, 'queued')
    pump()
    return itemId
  }

  function nextItemId(): string {
    let itemId: string
    do {
      itemId = `item-${nextId++}`
    } while (controllers.has(itemId))
    return itemId
  }

  function pause(itemId: string): boolean {
    const entry = queue.find(candidate => candidate.itemId === itemId)
    if (!entry || entry.item.paused) return false
    entry.item.paused = true
    // a paused head used to hold the slot; let the next item take it
    pump()
    return true
  }

  function resume(itemId: string): boolean {
    const entry = queue.find(candidate => candidate.itemId === itemId)
    if (!entry || !entry.item.paused) return false
    entry.item.paused = false
    pump()
    return true
  }

  function remove(itemId: string): boolean {
    const index = queue.findIndex(candidate => candidate.itemId === itemId)
    if (index >= 0) {
      const [entry] = queue.splice(index, 1)
      entry.controller.abort()
      controllers.delete(itemId)
      opts.onItemState(itemId, 'cancelled')
      pump()
      return true
    }
    const controller = controllers.get(itemId)
    if (!controller) return false
    controller.abort()
    return true
  }

  function hold(): void {
    held = true
  }

  function release(): void {
    if (!held) return
    held = false
    pump()
  }

  function isHeld(): boolean {
    return held
  }

  function cancelAll(): void {
    if (outcome.cancelled) return
    outcome.cancelled = true
    outcome.aborted = true
    // queued items never start (REQ-par-010) — mark them cancelled for the UI
    // and abort their controllers too, so nothing can begin after this point
    for (const {itemId, controller} of queue) {
      opts.onItemState(itemId, 'cancelled')
      controller.abort()
    }
    queue.splice(0)
    for (const controller of controllers.values()) controller.abort()
  }

  // partial aggregation for early exit — copies so callers can't corrupt the
  // driver's own state (REQ-par-019)
  function currentOutcome(): DoneInfo {
    return {...outcome, filepaths: [...outcome.filepaths], errors: [...outcome.errors]}
  }

  function hasActive(): boolean {
    return active.size > 0 || queue.length > 0
  }

  function pendingPicksCount(): number {
    return pendingPicks
  }

  return {
    start,
    cancelAll,
    currentOutcome,
    hasActive,
    pendingPicks: pendingPicksCount,
    pause,
    resume,
    remove,
    hold,
    release,
    isHeld,
  }
}

export type ScriptableOptions = {
  outDir: string
  scriptable: 'best' | 'mp3'
  resume?: boolean
  /** Jar, browser cookies and their user agent, shared by probe and download. */
  access?: Access
  embedMetadata?: boolean
  subs?: string
  /** --no-update into probe/download argv (REQ-022). */
  noUpdate?: boolean
  retries?: number
  fragmentRetries?: number
  retrySleep?: string
  socketTimeout?: number
  downloadArchive?: string
  breakOnExisting?: boolean
  sponsorblockRemove?: string
  sponsorblockMark?: string
  /** REQ-031 */
  embedThumbnail?: boolean
  embedSubs?: boolean
  aria2c?: Aria2cStatus
  aria2cShimDir?: string
  /** --js-runtimes value (see resolveJsRuntime); undefined lets yt-dlp default. */
  jsRuntime?: string
  limitRate?: string
  concurrentFragments?: number
  impersonate?: string
  /** 9.2: headless --playlist-items spec. The TUI carries its marks on the
   * choice instead; either way only the selected entries download. */
  playlistItems?: string
  filenameTemplate?: string
  /** REQ-030: raw yt-dlp args from --arg/--template. */
  extraArgs?: string[]
  /** 3.4: per-download cut specs. */
  sections?: string[]
  /** 3.4: re-encode so the cut lands on the requested time. */
  preciseCut?: boolean
  retryBackoffMs?: number
  maxRetryAttempts?: number
  signal?: AbortSignal
  /** Per-item terminal callback, forwarded to the queue (7.3). */
  onItemSettled?: QueueRunOptions['onItemSettled']
  /** Print the aggregate filepath/error summary at the end (default true). */
  reportOutcome?: boolean
}

/**
 * Non-TTY scriptable path (D10): creates/checks the outDir (REQ-004, no
 * silent fallback), synthesizes the fixed choice and prints results on plain
 * stdout — never renders Ink.
 */
export async function runScriptable(
  ytdlp: string,
  items: QueueItem[],
  opts: ScriptableOptions,
  deps: QueueDeps = {},
): Promise<QueueOutcome> {
  // Same probe as the TUI: a real write, not W_OK (root bypasses mode bits).
  // An explicit -o never falls back (REQ-004) — report the problem instead.
  const storage = await prepareStorageDir(opts.outDir, {allowFallback: false})
  if (storage.issue === 'notWritable') {
    throw new Error(t('storage.notWritable', {dir: storage.realPath}))
  }
  if (storage.issue === 'lowSpace') {
    const sizeMb = Math.floor(storage.availableBytes / (1024 * 1024))
    process.stderr.write(`${t('storage.lowSpace', {size: sizeMb, dir: storage.realPath})}\n`)
  }
  const doFindFfmpeg = deps.findFfmpeg ?? findFfmpeg
  const ffmpeg = await doFindFfmpeg()
  // No picker here, so this is the last chance to say it before the download:
  // merging or MP3 extraction will fail if ffmpeg is actually needed.
  const ffmpegWarning = ffmpegPreflightWarning(ffmpeg)
  if (ffmpegWarning) process.stderr.write(`${ffmpegWarning}\n`)
  const outcome = await runQueue(
    items,
    {
      ytdlp,
      outDir: opts.outDir,
      ffmpeg,
      resume: opts.resume,
      access: opts.access,
      embedMetadata: opts.embedMetadata,
      subs: opts.subs,
      noUpdate: opts.noUpdate,
      retries: opts.retries,
      fragmentRetries: opts.fragmentRetries,
      retrySleep: opts.retrySleep,
      socketTimeout: opts.socketTimeout,
      downloadArchive: opts.downloadArchive,
      breakOnExisting: opts.breakOnExisting,
      sponsorblockRemove: opts.sponsorblockRemove,
      sponsorblockMark: opts.sponsorblockMark,
      embedThumbnail: opts.embedThumbnail,
      embedSubs: opts.embedSubs,
      aria2c: opts.aria2c,
      aria2cShimDir: opts.aria2cShimDir,
      playlistItems: opts.playlistItems,
      filenameTemplate: opts.filenameTemplate,
      extraArgs: opts.extraArgs,
      sections: opts.sections,
      preciseCut: opts.preciseCut,
      retryBackoffMs: opts.retryBackoffMs,
      maxRetryAttempts: opts.maxRetryAttempts,
      signal: opts.signal,
      choiceFor: info => {
        if (opts.scriptable === 'mp3') return audioChoice(info)
        // 9.2: a headless selection on a playlist resolves to the playlist
        // MAX choice carrying the marks (bestChoice would download one video)
        const parsed = opts.playlistItems ? parsePlaylistItems(opts.playlistItems) : undefined
        if (parsed && isPlaylistInfo(info)) {
          const max = playlistOptions(info)[0]
          if (max) return {...max, playlistItems: parsed}
        }
        return bestChoice(info)
      },
      jsRuntime: opts.jsRuntime,
      limitRate: opts.limitRate,
      concurrentFragments: opts.concurrentFragments,
      impersonate: opts.impersonate,
      onItemSettled: opts.onItemSettled,
      onStatus: message => process.stderr.write(message + '\n'),
    },
    deps,
  )
  if (opts.reportOutcome !== false) {
    for (const filepath of outcome.filepaths) console.log(filepath)
    for (const error of outcome.errors) console.error(`herlink: ${error}`)
  }
  // a dropped connection is not a silent success: scriptable mode has no hold
  // control to resume, so say why the run stopped and let the exit code tell
  // the caller to retry (2.6)
  if (outcome.networkHold) console.error(`herlink: ${t('cli.networkHold')}`)
  return outcome
}

export type RetryAllOptions = Omit<ScriptableOptions, 'scriptable' | 'onItemSettled' | 'reportOutcome'> & {
  /** Where outcomes are written back: a success clears the row, a failure re-records it. */
  failures: FailurePersistence
  /** The rows being retried, by url: attempts, title and log tail survive a re-record. */
  history: FailedItem[]
}

/**
 * `herlink retry --all` (7.3): replay every saved failure through the same
 * queue the picker uses. A failure saved with a format replays it (the queue
 * short-circuits its choiceFor); one saved before a choice gets a fresh probe
 * and the best format, because there is no terminal to ask. One line per item
 * — ✓ with the path on stdout, ✗ with the reason on stderr — and the history
 * is maintained as the TUI maintains it: successes leave, failures go back
 * with attempts + 1 and the format this attempt resolved.
 */
export async function runRetryAll(
  ytdlp: string,
  items: FailedItem[],
  opts: RetryAllOptions,
  deps: QueueDeps = {},
): Promise<QueueOutcome> {
  const prior = new Map(opts.history.map(item => [item.url, item]))
  const writes: Array<Promise<void>> = []
  const queueItems: QueueItem[] = items.map(item => ({
    url: item.url,
    ...(item.choice === undefined ? {} : {choice: item.choice}),
    ...(item.options === undefined ? {} : {options: item.options}),
  }))
  const outcome = await runScriptable(
    ytdlp,
    queueItems,
    {
      ...opts,
      scriptable: 'best',
      reportOutcome: false,
      onItemSettled: (item, result) => {
        if (result.status === 'done') {
          const [first, ...rest] = result.filepaths
          const more = rest.length > 0 ? t('cli.retryOkMore', {count: rest.length}) : ''
          console.log(`${t('cli.retryOk', {url: item.url, path: first ?? ''})}${more}`)
          writes.push(opts.failures.clear(item.url))
          return
        }
        const reason = result.errors[0] ?? t('failed.unknownReason')
        console.error(t('cli.retryFail', {url: item.url, reason}))
        const before = prior.get(item.url)
        writes.push(
          opts.failures.record({
            url: item.url,
            title: before?.title,
            reason,
            attempts: (before?.attempts ?? 0) + 1,
            // the item carries the format this attempt resolved (runItem), so
            // a choiceless failure is not choiceless the second time around
            ...(item.choice === undefined ? {} : {choice: item.choice}),
            ...(item.options === undefined ? {} : {options: item.options}),
            logTail: before?.logTail,
          }),
        )
      },
    },
    deps,
  )
  await Promise.all(writes)
  return outcome
}
