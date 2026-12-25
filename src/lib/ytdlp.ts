import {spawn, type ChildProcess} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {constants, existsSync, realpathSync, rmSync} from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  engineBinaryPath,
  engineVersion,
  isBundledEngine,
  updateEngine,
  type UpdateEngineOptions,
} from './engine.js'
import {formatBytes} from './format.js'
import {
  type CobaltConfig,
  facebookLoginMessage,
  isFacebookLoginRedirect,
  isFacebookUrl,
  resolveFacebookFallback,
} from './facebook.js'
import {sanitizeAnsi} from './sanitize.js'
import {readCache, readCacheKey, writeCache} from './read-cache.js'
import {buildOutputPath} from './filename-template.js'
import {isSharedStorageDir, isTermux, releaseWakeLock, termuxFfmpegHint, termuxYtDlpError} from './termux.js'
import {t, type MessageKey} from './i18n.js'

// async on purpose: a spawnSync here blocks the event loop, which freezes
// ink mid-frame — the user hits enter and sees nothing until it returns
function commandWorks(cmd: string, args: string[]): Promise<boolean> {
  return new Promise(resolve => {
    let child: ChildProcess | undefined
    try {
      child = spawn(cmd, args, {stdio: 'ignore', windowsHide: true})
    } catch {
      resolve(false)
      return
    }
    // Kill-cap timer must be unref'd: with the spawn {timeout} option, an
    // ENOENT spawn inside node's test-runner child leaves the internal cap
    // timer ref'd, stalling the runner until it fires (~10s/30s suite delay
    // on Termux). A manual unref'd timer preserves the kill semantics with
    // no event-loop retention.
    const killTimer = setTimeout(() => child?.kill(), 10_000)
    killTimer.unref()
    child.on('error', () => resolve(false))
    child.on('close', code => {
      clearTimeout(killTimer)
      resolve(code === 0)
    })
  })
}

/**
 * Resolve a usable yt-dlp binary: system install first, then a previously
 * downloaded copy, then download the standalone binary from GitHub releases.
 */
export async function ensureYtDlp(
  onStatus: (message: string) => void,
  signal?: AbortSignal,
  options: UpdateEngineOptions = {},
): Promise<string> {
  if (await commandWorks('yt-dlp', ['--version'])) return 'yt-dlp'
  if (process.platform === 'win32' && (await commandWorks('yt-dlp.exe', ['--version']))) return 'yt-dlp.exe'

  // the standalone build is glibc and cannot exec on Termux's bionic libc —
  // PATH-only there, so fail with the install command instead of downloading
  if (isTermux()) throw new Error(termuxYtDlpError())

  const local = engineBinaryPath()
  if (await engineVersion(local)) return local

  onStatus(t('ytdlp.firstRun'))
  const result = await updateEngine({...options, signal, onStatus: message => onStatus(message)})
  if (result.kind === 'updated' || result.kind === 'current') return result.binary
  if (result.kind === 'skipped' && result.reason === 'termux') throw new Error(termuxYtDlpError())
  if (result.kind === 'skipped' && result.reason === 'unsupported') {
    throw new Error(t('engine.skippedUnsupported'))
  }
  const reason =
    result.kind === 'rejected'
      ? result.reason
      : result.kind === 'failed'
        ? t(`engine.reason.${result.reason}` as MessageKey)
        : t('engine.skippedLocked')
  throw new Error(t('ytdlp.engineFailed', {reason}))
}

export type SelfUpdateResult = {
  /** true when the -U check ran and the binary state is known (current or updated). */
  checked: boolean
  /** New version when the self-update actually replaced the bundled binary. */
  updated?: string
  /** Why there is no definitive answer: not the bundled copy, Termux pkg, or the -U run failed. */
  reason?: 'not-bundled' | 'termux' | 'failed'
}

/** True only for the bundled standalone copy under ~/.herlink/bin (D11, REQ-020). */
export function isBundledBinary(binary: string): boolean {
  return isBundledEngine(binary)
}

/**
 * REQ-022: --no-update in probe/download args whenever the bundled binary is
 * in use (herlink manages freshness) or the user passed the flag. Pure so the
 * call sites (cli/app) and the golden tests share one rule.
 */
export function effectiveNoUpdate(userNoUpdate: boolean, binary: string): boolean {
  return userNoUpdate || isBundledBinary(binary)
}

/**
 * Silent startup self-update (D11): runs the verified engine update ONLY for the
 * bundled ~/.herlink/bin copy — never for a PATH `yt-dlp` or a Termux pkg install
 * (REQ-020). Never throws and never blocks startup: every failure path falls
 * back to {checked: false, reason: 'failed'}. The updater only emits progress
 * while a download is actually in flight; an up-to-date check stays silent.
 */
export async function maybeSelfUpdate(
  binary: string,
  onStatus?: (message: string) => void,
  options: UpdateEngineOptions = {},
): Promise<SelfUpdateResult> {
  if (isTermux()) return {checked: false, reason: 'termux'}
  if (!isBundledBinary(binary)) return {checked: false, reason: 'not-bundled'}

  const result = await updateEngine({...options, onStatus})
  if (result.kind === 'updated') return {checked: true, updated: result.version}
  if (result.kind === 'current') return {checked: true}
  return {checked: false, reason: 'failed'}
}

/**
 * Tri-state ffmpeg status (D4): available with no location = on PATH (yt-dlp
 * finds it itself), available with location = ffmpeg-static fallback, absent =
 * embed/merge features must warn-skip instead of failing (REQ-011/013).
 */
export type FfmpegStatus = {available: boolean; location?: string}

/** REQ-032: aria2c, the optional external downloader. */
export type Aria2cStatus = {available: boolean}

/**
 * Is aria2c usable? (REQ-032)
 *
 * `-v` is the probe yt-dlp itself uses — Aria2cFD.AVAILABLE_OPT is '-v' — so
 * this answers exactly the question yt-dlp will ask, no more.
 */
export async function findAria2c(): Promise<Aria2cStatus> {
  if (await commandWorks('aria2c', ['-v'])) return {available: true}
  if (process.platform === 'win32' && (await commandWorks('aria2c.exe', ['-v']))) return {available: true}
  return {available: false}
}

async function executableInPath(name: string): Promise<string | undefined> {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue
    const candidate = path.join(dir, name)
    try {
      await fs.access(candidate, constants.X_OK)
      return candidate
    } catch {
      // not here — keep walking
    }
  }
  return undefined
}

/**
 * I put a two-line aria2c shim in front of the real binary so its progress
 * readout streams live instead of sitting in a fully-buffered pipe until
 * the download ends (measured: every tick arriving in one burst at exit).
 * `stdbuf -oL` line-buffers it; verified at one tick per second. Unix only:
 * Windows has no stdbuf, and there the ticks arrive buffered at the end,
 * which the notice says out loud. Returns undefined when the shim cannot
 * be built, and the download simply runs without live ticks.
 */
export async function prepareAria2cShim(): Promise<string | undefined> {
  if (process.platform === 'win32') return undefined
  if (!(await commandWorks('stdbuf', ['--version']))) return undefined
  const real = await executableInPath('aria2c')
  if (!real) return undefined
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'herlink-aria2c-'))
  const quoted = `'${real.replace(/'/g, `'\\''`)}'`
  await fs.writeFile(path.join(dir, 'aria2c'), `#!/bin/sh\nexec stdbuf -oL ${quoted} "$@"\n`, {mode: 0o755})
  process.once('exit', () => {
    try {
      rmSync(dir, {recursive: true, force: true})
    } catch {
      // already gone — nothing to clean
    }
  })
  return dir
}

export type JsRuntime = {
  kind: 'deno' | 'node' | 'none'
  /** the --js-runtimes value to pass, when herlink must supply one */
  arg?: string
}

/**
 * Does this yt-dlp build know --js-runtimes? I ask its own --help instead of
 * trusting a version floor: an old binary dies on the unknown flag, and the
 * help text never lies about what this build accepts.
 */
async function ytdlpSupportsJsRuntimes(ytdlp: string): Promise<boolean> {
  return new Promise(resolve => {
    let child: ChildProcess | undefined
    try {
      child = spawn(ytdlp, ['--help'], {windowsHide: true})
    } catch {
      resolve(false)
      return
    }
    let out = ''
    const timer = setTimeout(() => {
      child?.kill('SIGTERM')
      resolve(false)
    }, 5000)
    timer.unref()
    child.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString()
    })
    child.on('error', () => {
      clearTimeout(timer)
      resolve(false)
    })
    child.on('close', () => {
      clearTimeout(timer)
      resolve(out.includes('--js-runtimes'))
    })
  })
}

/**
 * Which JS runtime yt-dlp will solve YouTube challenges with. I prefer a
 * deno already on PATH (yt-dlp enables it by default and recommends it);
 * otherwise I lend it my own node — herlink only runs on node >= 22, which
 * yt-dlp accepts when told explicitly — but only when this yt-dlp build
 * knows the flag. The user can always override through --arg.
 */
export async function resolveJsRuntime(
  ytdlp: string,
  deps: {
    denoWorks?: () => Promise<boolean>
    supportsFlag?: (binary: string) => Promise<boolean>
    nodeVersion?: string
    nodePath?: string
  } = {},
): Promise<JsRuntime> {
  const hasDeno = deps.denoWorks ? await deps.denoWorks() : await commandWorks('deno', ['--version'])
  if (hasDeno) return {kind: 'deno'}
  const nodeVersion = deps.nodeVersion ?? process.versions.node
  const major = Number.parseInt(nodeVersion.split('.')[0]!, 10)
  if (!Number.isFinite(major) || major < 22) return {kind: 'none'}
  const supports = deps.supportsFlag
    ? await deps.supportsFlag(ytdlp)
    : await ytdlpSupportsJsRuntimes(ytdlp)
  if (!supports) return {kind: 'none'}
  return {kind: 'node', arg: `node:${deps.nodePath ?? process.execPath}`}
}

export function parseImpersonateTargets(stdout: string): string[] {
  const lines = stdout.split('\n')
  const separator = lines.findIndex(line => /^[-\s]+$/.test(line) && line.includes('-'))
  if (separator === -1) return []
  const targets: string[] = []
  for (const line of lines.slice(separator + 1)) {
    // a binary without curl_cffi still prints rows, marked unavailable —
    // counting those would report targets that cannot be used
    if (line.includes('(unavailable)')) continue
    const first = line.trim().split(/\s+/)[0]
    if (first) targets.push(first)
  }
  return targets
}

/** What this yt-dlp can impersonate, or [] when it bundles no curl_cffi. */
export async function listImpersonateTargets(ytdlp: string): Promise<string[]> {
  return new Promise(resolve => {
    let child: ChildProcess | undefined
    try {
      child = spawn(ytdlp, ['--list-impersonate-targets'], {windowsHide: true})
    } catch {
      resolve([])
      return
    }
    let out = ''
    const timer = setTimeout(() => {
      child?.kill('SIGTERM')
      resolve(parseImpersonateTargets(out))
    }, 5000)
    timer.unref()
    child.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString()
    })
    child.on('error', () => {
      clearTimeout(timer)
      resolve([])
    })
    child.on('close', () => {
      clearTimeout(timer)
      resolve(parseImpersonateTargets(out))
    })
  })
}

/** Did the user already choose a runtime through --arg? Their word wins. */
function userSetJsRuntime(extraArgs?: string[]): boolean {
  return !!extraArgs?.some(arg => arg === '--js-runtimes' || arg.startsWith('--js-runtimes='))
}

/**
 * Find ffmpeg for stream merging / mp3 extraction: system install first,
 * ffmpeg-static as fallback. yt-dlp still works for single-file formats
 * without it.
 */
export async function findFfmpeg(): Promise<FfmpegStatus> {
  if (await commandWorks('ffmpeg', ['-version'])) return {available: true} // on PATH, yt-dlp finds it itself
  if (process.platform === 'win32' && (await commandWorks('ffmpeg.exe', ['-version']))) return {available: true}
  // no ffmpeg-static fallback on Termux — hint instead of silently failing the
  // merge/extract step later
  if (isTermux()) {
    // never write to stderr here: findFfmpeg runs while the TUI owns the
    // terminal, and a warning printed mid-frame corrupts it. The picker
    // surfaces the same hint inline instead.
    return {available: false}
  }
  try {
    const mod = await import('ffmpeg-static')
    const ffmpegPath = (mod.default ?? mod) as unknown as string | null
    if (ffmpegPath && (await commandWorks(ffmpegPath, ['-version']))) return {available: true, location: ffmpegPath}
  } catch {
    // ffmpeg-static not installed or unsupported platform
  }
  return {available: false}
}

// warn-skip, never fail (REQ-011): the Termux hint tells the user how to get
// ffmpeg, the desktop message explains why their flags were dropped.
// P3: this may only be called when ffmpeg is ACTUALLY missing — reaching it with
// ffmpeg present is what produced a message claiming "ffmpeg no encontrado" for
// a download that had it.
function warnFfmpegMissing(feature = 'las opciones de incrustado'): void {
  process.stderr.write(
    (isTermux() ? termuxFfmpegHint() : t('ytdlp.ffmpegMissing', {feature})) + '\n',
  )
}

/**
 * Scriptable mode has no picker, so the ffmpeg requirement must be stated
 * before the first download starts. Missing ffmpeg does not always doom a
 * download, but merging or extracting will fail when it is needed — say
 * "may fail", not "failed".
 */
export function ffmpegPreflightWarning(ffmpeg: FfmpegStatus): string | undefined {
  if (ffmpeg.available) return undefined
  const feature = t('ytdlp.ffmpegMergeFeature')
  return isTermux() ? termuxFfmpegHint() : t('ytdlp.ffmpegMergeMayFail', {feature})
}

/** SponsorBlock is dropped for a reason; name which one, never assume ffmpeg. */
function warnSponsorBlockDropped(opts: DownloadArgs): void {
  const feature = opts.sponsorblockRemove ? t('ytdlp.sponsorblockFeature') : t('ytdlp.sponsorblockMarkFeature')
  if (opts.choice.kind !== 'video') {
    // the honest case: ffmpeg is fine, the download just is not a video
    process.stderr.write(`${t('ytdlp.sponsorblockAudioOnly', {feature})}\n`)
    return
  }
  warnFfmpegMissing(feature)
}

/**
 * REQ-029: SponsorBlock only reaches yt-dlp for a video when ffmpeg is present.
 * The postprocessor has to cut the file (remove) or rewrite its chapters (mark),
 * so without ffmpeg the flags are dropped with a warning rather than failing —
 * the link is fine, the tool is not, and the user should keep the download.
 */
function sponsorblockActive(opts: DownloadArgs): boolean {
  return Boolean(opts.sponsorblockRemove || opts.sponsorblockMark) && opts.choice.kind === 'video' && opts.ffmpeg.available
}

export type VideoInfo = {
  title: string
  uploader?: string
  duration?: number
  webpage_url?: string
  extractor_key?: string
  formats?: RawFormat[]
  // playlist context — present on first-entry JSON even with --no-playlist (D7)
  _type?: string
  playlist_id?: string
  playlist_count?: number | string | null
}

/**
 * Coerced playlist count (D13): yt-dlp may return playlist_count as string "26"
 * or null. Coerce with Number() and only accept positive integers. Invalid or
 * missing values return undefined and emit a warning so the caller can fallback
 * to a single-run playlist download instead of a per-entry loop.
 */
export function coercedPlaylistCount(info: VideoInfo): number | undefined {
  const raw = info.playlist_count
  if (raw == null || raw === '') return undefined
  const n = Number(raw)
  if (Number.isInteger(n) && n > 0) return n
  if (Number.isInteger(n) && n === 0) return 0
  // invalid (NaN, non-integer, negative) — warn and fallback to single-run
  process.stderr.write(`${t('ytdlp.playlistCount', {raw: String(raw)})}\n`)
  return undefined
}

/**
 * Playlist detection (D7): a probe of a playlist URL returns the first video's
 * JSON, where extractor_key stays "Youtube" — the playlist_id is the reliable
 * signal. _type === 'playlist' and the ':playlist' extractor suffix are the
 * spec-listed signals for other extractors (X/Instagram threads).
 */
export function isPlaylistInfo(info: VideoInfo): boolean {
  return info._type === 'playlist' || info.extractor_key?.endsWith(':playlist') || Boolean(info.playlist_id)
}

/**
 * Playlist picker options (REQ-018): expanded when the probed URL is a
 * playlist. Returns three choices — one at max quality (per-entry capped-1080p
 * format selector that yt-dlp re-evaluates for each video), one at standard
 * 360p (SD to save data), and one audio-only for the whole playlist.
 * count is unknown when
 * yt-dlp did not report playlist_count (D13 fallback label "(todos)").
 * String counts like "26" are coerced via Number(); only positive integers
 * produce a concrete label, otherwise "(todos)" with a warning.
 */
export function playlistOptions(info: VideoInfo, ffmpeg?: FfmpegStatus): DownloadChoice[] {
  if (!isPlaylistInfo(info)) return []
  const coerced = coercedPlaylistCount(info)
  const countShort =
    coerced !== undefined && coerced > 0 ? `(${coerced})` : coerced === 0 ? '(0)' : t('ytdlp.countAll')
  void ffmpeg // the picker never hides a choice because of ffmpeg — see buildChoices
  const audioArgs = ['-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0']
  return [
    {
      kind: 'video',
      label: t('ytdlp.playlistMax', {count: countShort}),
      // Per-entry max: yt-dlp evaluates this selector for EACH entry at
      // download time, so every video gets its own best quality — 1080p when
      // the video has it, otherwise its top height (720/480/...). NEVER
      // bestChoice(playlistInfo): the probe's formats are the FIRST video's,
      // which would clamp every entry to that one video's resolution.
      // BUG-3: bv*+ba is a merge, and yt-dlp aborts the whole entry when
      // ffmpeg is missing (YoutubeDL.py: "You have requested merging of
      // multiple formats but ffmpeg is not installed. Aborting due to
      // --abort-on-error"). Without ffmpeg only a pre-muxed stream can be
      // downloaded, so ask for one and let the entry fail loudly if the site
      // does not offer it.
      args: [
        '-f',
        'bv*[height<=1080]+ba/b[height<=1080]/b',
        '-S',
        'vcodec:avc',
        '--merge-output-format',
        'mp4',
        '--user-agent',
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0',
      ],
      playlist: true,
    },
    {
      kind: 'video',
      label: t('ytdlp.playlistSd', {count: countShort}),
      args: ['-f', 'bv*[height<=360]+ba/b[height<=360]', '--merge-output-format', 'mp4'],
      playlist: true,
    },
    {
      kind: 'audio',
      label: t('ytdlp.playlistAudio', {count: countShort}),
      args: audioArgs,
      playlist: true,
    },
    {
      // 9.2: not a download choice — the app intercepts it and opens the
      // entry picker; the strategy picked there resolves with the selection.
      kind: 'video',
      label: t('ytdlp.playlistPick', {count: countShort}),
      args: [],
      playlist: true,
      pickEntries: true,
    },
  ]
}

type RawFormat = {
  format_id: string
  ext?: string
  vcodec?: string
  acodec?: string
  height?: number
  width?: number
  abr?: number
  tbr?: number
  filesize?: number
  filesize_approx?: number
  /** REQ-034: present on fragmented formats (HLS/m3u8, DASH). yt-dlp notes
   *  "For fragmented formats, tbr is often max bitrate and not average"
   *  (YoutubeDL.py:2978), so a tbr-derived size here over-estimates. */
  manifest_url?: string
  fragment_base_url?: string
}

import {
  DEFAULT_FRAGMENT_RETRIES,
  DEFAULT_RETRIES,
  DEFAULT_RETRY_SLEEP,
  DEFAULT_SOCKET_TIMEOUT,
} from './constants.js'

export type ProbeExtra = {
  retries?: number
  fragmentRetries?: number
  retrySleep?: string
  socketTimeout?: number
  downloadArchive?: string
  breakOnExisting?: boolean
  /** Raw --arg/--template args. They can carry proxy, impersonation or
   *  extractor settings, so probe must honour them and the cache key must
   *  include them. */
  extraArgs?: string[]
  /** --js-runtimes value (see resolveJsRuntime); extraction solves challenges too. */
  jsRuntime?: string
  /** --impersonate value; extraction requests are where bot checks bite first. */
  impersonate?: string
}

export type ProbeResult = {
  info: VideoInfo
  /** Raw -J output. A cache entry can be replayed with --load-info-json;
   *  a one-shot temp fallback cannot (and is deleted by queue.ts). */
  infoJsonPath: string
  /** true only when infoJsonPath is the reusable read-cache entry. */
  cached?: boolean
}

/**
 * A cookie jar and the user agent it was exported with are one identity: a jar
 * from Chrome only authenticates when Chrome's User-Agent goes with it. Probe
 * and download consume the same object so the two calls cannot diverge.
 */
export type Access = {
  cookies?: string
  cookiesFromBrowser?: string
  userAgent?: string
}

/** --user-agent is a legacy alias of --add-headers "User-Agent:UA" in yt-dlp. */
function accessArgs(access?: Access): string[] {
  return [
    ...(access?.cookies ? ['--cookies', access.cookies] : []),
    ...(access?.cookiesFromBrowser ? ['--cookies-from-browser', access.cookiesFromBrowser] : []),
    ...(access?.userAgent ? ['--add-headers', `User-Agent:${access.userAgent}`] : []),
  ]
}

export async function probe(
  ytdlp: string,
  url: string,
  signal?: AbortSignal,
  access?: Access,
  noUpdate?: boolean,
  extra?: ProbeExtra,
): Promise<ProbeResult> {
  const cacheKey = await readCacheKey({
    url,
    ytdlp,
    cookies: access?.cookies,
    cookiesFromBrowser: access?.cookiesFromBrowser,
    userAgent: access?.userAgent,
    extraArgs: extra?.extraArgs,
    noUpdate,
    jsRuntime: extra?.jsRuntime,
    impersonate: extra?.impersonate,
  })
  const cached = await readCache(cacheKey)
  if (cached) {
    try {
      const info = JSON.parse(cached.raw) as VideoInfo
      if (info !== null && typeof info === 'object' && !Array.isArray(info)) {
        return {info, infoJsonPath: cached.path, cached: true}
      }
    } catch {
      // A corrupt entry must not poison every subsequent probe.
      await fs.rm(cached.path, {force: true}).catch(() => {})
    }
  }

  const argv = ['-J', '--no-playlist', '--no-warnings', '--compat-options', 'manifest-filesize-approx']
  argv.push(...accessArgs(access))
  if (extra?.jsRuntime && !userSetJsRuntime(extra.extraArgs)) {
    argv.push('--js-runtimes', extra.jsRuntime)
  }
  if (extra?.impersonate !== undefined) argv.push('--impersonate', extra.impersonate)
  if (noUpdate) argv.push('--no-update')
  // P0-1: robust retries for probe as well (403/transient network) — mirrors download hardening
  argv.push('--retries', String(extra?.retries ?? DEFAULT_RETRIES))
  argv.push('--fragment-retries', String(extra?.fragmentRetries ?? DEFAULT_FRAGMENT_RETRIES))
  argv.push('--retry-sleep', extra?.retrySleep ?? DEFAULT_RETRY_SLEEP)
  argv.push('--socket-timeout', String(extra?.socketTimeout ?? DEFAULT_SOCKET_TIMEOUT))
  if (extra?.downloadArchive) argv.push('--download-archive', extra.downloadArchive)
  if (extra?.breakOnExisting && extra?.downloadArchive) argv.push('--break-on-existing')
  // Extra args can carry proxy/impersonation/extractor settings. They must
  // affect the extraction AND the cache key, or a proxy run could reuse a
  // direct run's metadata.
  if (extra?.extraArgs?.length) argv.push(...extra.extraArgs)
  argv.push(url)
  const stdout = await new Promise<string>((resolve, reject) => {
    const child = spawn(ytdlp, argv, {signal})
    activeChildren.add(child)
    let out = ''
    let stderr = ''
    child.stdout.on('data', chunk => (out += chunk))
    child.stderr.on('data', chunk => (stderr += chunk))
    child.on('error', error => {
      activeChildren.delete(child)
      reject(error)
    })
    child.on('close', code => {
      activeChildren.delete(child)
      if (code !== 0) {
        // When a playlist contains a removed/unavailable entry, yt-dlp exits
        // non-zero (known issue #9614) but still writes valid JSON metadata to
        // stdout. Accept that output so callers can process the remaining entries.
        try {
          const parsed = JSON.parse(out)
          if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
            resolve(out)
            return
          }
        } catch {
          // stdout is not usable JSON — fall through to reject
        }
        // F6: a lone download gets the same human treatment playlist skips
        // already get (C10) — no bare extractor id, and the url named so a
        // ten-link queue says WHICH link died
        reject(
          new Error(
            describeFailure(code, stderr, url, `yt-dlp terminó con el código ${code}`, access?.cookiesFromBrowser !== undefined || access?.cookies !== undefined),
          ),
        )
      } else {
        resolve(out)
      }
    })
  })

  let info: VideoInfo
  try {
    info = JSON.parse(stdout) as VideoInfo
  } catch {
    throw new Error(t('ytdlp.infoUnreadable'))
  }

  try {
    const infoJsonPath = await writeCache(cacheKey, stdout)
    return {info, infoJsonPath, cached: true}
  } catch {
    // Cache is an optimisation, never a failure mode. Fall through to a
    // one-shot temp file so the probe still works on a read-only cache dir.
  }

  // nonce beyond pid+Date.now: two probes in the same millisecond write
  // distinct tmpfiles, neither overwrites the other (REQ-par-002 s2)
  let infoJsonPath = path.join(
    os.tmpdir(),
    `herlink-info-${process.pid}-${Date.now()}-${randomBytes(4).toString('hex')}.json`,
  )
  try {
    await fs.writeFile(infoJsonPath, stdout)
  } catch {
    // B1: unwritable tmpdir (weird Android/perms state) must not kill the
    // probe — fall back to a per-user cache dir and keep the same nonce name
    const fallbackDir = process.platform === 'win32'
      ? path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'herlink', 'cache')
      : path.join(os.homedir(), '.cache', 'herlink')
    await fs.mkdir(fallbackDir, {recursive: true})
    infoJsonPath = path.join(fallbackDir, path.basename(infoJsonPath))
    await fs.writeFile(infoJsonPath, stdout)
  }
  return {info, infoJsonPath, cached: false}
}

/** 3.1: one search hit, already turned into a URL the normal pipeline accepts. */
export type SearchResult = {
  id: string
  title: string
  url: string
  duration?: number
  uploader?: string
}

export const DEFAULT_SEARCH_LIMIT = 10
const MAX_SEARCH_LIMIT = 50

export type PlaylistEntryInfo = {id: string; title?: string; url: string}

/**
 * The download address of one flat-playlist entry. I prefer webpage_url
 * (the full watch address); a bare id only becomes one for YouTube, whose
 * flat entries carry the id in `url` — other extractors hand back a real
 * address or nothing I should guess at.
 */
export function playlistEntryUrl(entry: {
  url?: unknown
  webpage_url?: unknown
  id?: unknown
  extractor_key?: unknown
}): string | undefined {
  if (typeof entry.webpage_url === 'string' && entry.webpage_url.length > 0) return entry.webpage_url
  if (typeof entry.url !== 'string' || entry.url.length === 0) return undefined
  if (/^https?:\/\//.test(entry.url)) return entry.url
  if (entry.extractor_key === 'Youtube' && typeof entry.id === 'string' && entry.id.length > 0) {
    return `https://www.youtube.com/watch?v=${entry.id}`
  }
  return entry.url
}

/**
 * List a channel or playlist without extracting every entry. I cap the
 * listing at 1000: a channel with decades of uploads would otherwise make
 * the whole document a memory problem for a check that only asks what is
 * new — and new uploads are at the front of every listing I have seen.
 * Returns undefined when the URL is not a list at all (a single video).
 */
export async function probePlaylistEntries(
  ytdlp: string,
  url: string,
  extra: {jsRuntime?: string; noUpdate?: boolean; signal?: AbortSignal} = {},
): Promise<{title?: string; entries: PlaylistEntryInfo[]} | undefined> {
  const argv = ['-J', '--flat-playlist', '--no-warnings', '--playlist-end', '1000']
  if (extra.jsRuntime) argv.push('--js-runtimes', extra.jsRuntime)
  if (extra.noUpdate) argv.push('--no-update')
  argv.push(url)
  const stdout = await new Promise<string>((resolve, reject) => {
    const child = spawn(ytdlp, argv, {signal: extra.signal})
    activeChildren.add(child)
    let out = ''
    let err = ''
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString()
    })
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString()
    })
    child.on('error', error => {
      activeChildren.delete(child)
      reject(error)
    })
    child.on('close', code => {
      activeChildren.delete(child)
      if (code !== 0) {
        const firstLine = err.trim().split('\n')[0]?.trim()
        reject(new Error(firstLine && firstLine.length > 0 ? firstLine : `yt-dlp exited with code ${String(code)}`))
        return
      }
      resolve(out)
    })
  })
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || !Array.isArray((parsed as {entries?: unknown}).entries)) {
    return undefined
  }
  const info = parsed as {title?: unknown; entries: Array<Record<string, unknown>>}
  const entries: PlaylistEntryInfo[] = []
  for (const entry of info.entries) {
    const id = typeof entry.id === 'string' && entry.id.length > 0 ? entry.id : undefined
    const entryUrl = playlistEntryUrl(entry)
    if (id === undefined || entryUrl === undefined) continue
    entries.push({
      id,
      ...(typeof entry.title === 'string' && entry.title.length > 0 ? {title: entry.title} : {}),
      url: entryUrl,
    })
  }
  return {
    ...(typeof info.title === 'string' && info.title.length > 0 ? {title: info.title} : {}),
    entries,
  }
}

export type SearchExtra = {
  limit?: number
  signal?: AbortSignal
  noUpdate?: boolean
  extraArgs?: string[]
  jsRuntime?: string
  impersonate?: string
}

/** 3.1: build the flat-search argv. Pure so it can be tested without a spawn. */
export function searchArgs(
  query: string,
  extra: {limit?: number; noUpdate?: boolean; extraArgs?: string[]; jsRuntime?: string; impersonate?: string} = {},
): {argv: string[]; pseudoUrl: string; term: string} {
  const term = query.trim()
  if (!term) throw new Error(t('search.emptyQuery'))

  const requested = extra.limit ?? DEFAULT_SEARCH_LIMIT
  const limit = Number.isFinite(requested)
    ? Math.max(1, Math.min(MAX_SEARCH_LIMIT, Math.trunc(requested)))
    : DEFAULT_SEARCH_LIMIT
  const pseudoUrl = `ytsearch${limit}:${term}`
  const argv = ['-J', '--flat-playlist', '--no-warnings', '--playlist-end', String(limit)]
  if (extra.jsRuntime && !userSetJsRuntime(extra.extraArgs)) {
    argv.push('--js-runtimes', extra.jsRuntime)
  }
  if (extra.impersonate !== undefined) argv.push('--impersonate', extra.impersonate)
  if (extra.noUpdate) argv.push('--no-update')
  if (extra.extraArgs?.length) argv.push(...extra.extraArgs)
  argv.push(pseudoUrl)
  return {argv, pseudoUrl, term}
}

/** 3.1: turn yt-dlp's flat-playlist JSON into candidate rows. Pure. */
export function parseSearchEntries(stdout: string): SearchResult[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    throw new Error(t('search.unreadable'))
  }

  const entries = Array.isArray(parsed)
    ? parsed
    : parsed !== null &&
        typeof parsed === 'object' &&
        Array.isArray((parsed as {entries?: unknown}).entries)
      ? (parsed as {entries: unknown[]}).entries
      : [parsed]

  const results: SearchResult[] = []
  for (const raw of entries) {
    if (raw === null || typeof raw !== 'object') continue
    const entry = raw as Record<string, unknown>
    const id = typeof entry.id === 'string' && entry.id ? entry.id : undefined
    const url =
      typeof entry.url === 'string' && entry.url
        ? entry.url
        : typeof entry.webpage_url === 'string' && entry.webpage_url
          ? entry.webpage_url
          : id
            ? `https://www.youtube.com/watch?v=${id}`
            : undefined
    if (!id || !url) continue
    const result: SearchResult = {
      id,
      title: typeof entry.title === 'string' && entry.title ? entry.title : id,
      url,
    }
    if (typeof entry.duration === 'number' && Number.isFinite(entry.duration)) {
      result.duration = entry.duration
    }
    const uploader =
      typeof entry.uploader === 'string'
        ? entry.uploader
        : typeof entry.channel === 'string'
          ? entry.channel
          : undefined
    if (uploader) result.uploader = uploader
    results.push(result)
  }
  return results
}

/**
 * 3.1: enumerate a YouTube search with yt-dlp's `ytsearchN:` pseudo-URL and
 * --flat-playlist. The result is a list of lightweight entries, NOT a video:
 * the caller shows them as candidates and hands the chosen URL to the same
 * probe, format picker and queue used by a pasted link. No cache is written —
 * a search is a fresh query, so replaying stale metadata would be a bug.
 */
export async function searchVideos(
  ytdlp: string,
  query: string,
  extra: SearchExtra = {},
): Promise<SearchResult[]> {
  const {argv, pseudoUrl, term} = searchArgs(query, extra)

  const stdout = await new Promise<string>((resolve, reject) => {
    const child = spawn(ytdlp, argv, {signal: extra.signal})
    activeChildren.add(child)
    let out = ''
    let stderr = ''
    child.stdout.on('data', chunk => (out += chunk))
    child.stderr.on('data', chunk => (stderr += chunk))
    child.on('error', error => {
      activeChildren.delete(child)
      reject(error)
    })
    child.on('close', code => {
      activeChildren.delete(child)
      if (code !== 0) {
        reject(new Error(describeFailure(code, stderr, pseudoUrl, t('search.failed', {query: term}))))
      } else {
        resolve(out)
      }
    })
  })

  return parseSearchEntries(stdout)
}

export type DownloadChoice = {
  label: string
  kind: 'video' | 'audio'
  args: string[]
  /** Marks a choice that expands the whole playlist (REQ-018). */
  playlist?: boolean
  /** 9.2: 1-based entry indexes to download instead of the whole list. */
  playlistItems?: number[]
  /** 9.2: picker-only lead-in. The app intercepts this choice and opens the
   * entry picker; the queue never downloads it directly. */
  pickEntries?: boolean
}

const MAX_VIDEO_CHOICES = 8

/**
 * A size plus whether it is trustworthy.
 *
 * REQ-034. `exact` is true ONLY for a value the server stated (yt-dlp maps the
 * extractor's `contentLength` onto `filesize`). Everything derived from a bitrate
 * is a guess, because the bitrate is an average of a stream nobody measured.
 */
type SizeEstimate = {bytes: number; exact: boolean}

/**
 * Format size, following yt-dlp's own precedence and formula rather than a
 * home-grown one:
 *
 *   1. `filesize`        — exact. The extractor's contentLength.
 *   2. `filesize_approx` — approximate. yt-dlp already derives it for us, because
 *                          herlink passes --compat-options manifest-filesize-approx.
 *   3. duration × tbr × 1000/8 — the formula yt-dlp uses verbatim
 *                          (filesize_from_tbr, yt_dlp/utils/_utils.py:5662).
 *
 * tbr is in kbps (1000 bits/sec), which is why the factor is 1000/8 and not
 * 1024/8 — copying that detail is the difference between a close estimate and
 * a 2.4% one, and it is why this reads tbr and not tbr/1000 first.
 *
 * UPSTREAM LIMITATION — steps 2 and 3 can be badly inflated, and it is not ours
 * to fix. Measured on https://youtu.be/nUiWXGA8pAI (721 s, 2026-09-28):
 *
 *   itag 603  144p  protocol m3u8_native  filesize_approx 61.6 MB  tbr 716 kbps
 *   itag 160  144p  protocol https         filesize        5.4 MB  tbr  63 kbps
 *
 * Same height, same video, one 11.4x apart. Downloading 603 produced 7.9 MB of
 * real bytes (92 kbps actual), so the picker overstated it by 7.8x. The cause
 * is in yt-dlp, not here — extractor/youtube/_video.py:3430 reads
 *
 *     tbr = float_or_none(fmt_stream.get('averageBitrate') or fmt_stream.get('bitrate'), 1000)
 *
 * and when YouTube omits `averageBitrate` the fallback `bitrate` is the HLS
 * variant's BANDWIDTH, which RFC 8216 §4.3.4.2 defines as the PEAK segment bit
 * rate. The manifest proves it: it declares BANDWIDTH=388880 for 240p and
 * BANDWIDTH=707016 for 360p, and yt-dlp reports tbr=388.88 and tbr=707.016
 * respectively — the same digits. _video.py:3470 then multiplies that peak by
 * the duration.
 *
 * Why step 1 is the trustworthy one: _video.py:3423 sets filesize from the
 * stream's contentLength, which only progressive `https` deliveries carry. A
 * manifest has no per-file length, so it falls through to the peak-derived
 * estimate. That is the split this video shows — all 38 exact-filesize formats
 * are protocol https, all 21 m3u8_native ones lack filesize.
 *
 * The peak/average gap is content-dependent, not a fixed factor: this is a
 * static lecture, so its quiet passages run far below peak. A 13x overestimate
 * is the same defect on a flatter video. Do NOT "correct" the formula here —
 * there is no better field to read, and scaling by a fudge factor would just
 * move the error somewhere less visible.
 */
function estimateSize(f: RawFormat, duration?: number): SizeEstimate {
  if (f.filesize !== undefined && f.filesize > 0) return {bytes: f.filesize, exact: true}
  if (f.filesize_approx !== undefined && f.filesize_approx > 0) {
    return {bytes: f.filesize_approx, exact: false}
  }
  // the extractor's own tbr: averageBitrate or bitrate, in kbps
  const bitrate = f.tbr ?? f.abr
  if (!bitrate || !duration) return {bytes: 0, exact: false}
  return {bytes: Math.round(duration * bitrate * (1000 / 8)), exact: false}
}

/**
 * Size label for a choice.
 *
 * REQ-040: a size is shown ONLY when it is exact, and otherwise not at all.
 *
 * There was a middle option here — yt-dlp marks its own estimates with a leading
 * `≈` (YoutubeDL.py:4022) — and it did not survive contact with the picker. The
 * marker is legible in isolation and illegible in a one-line list: a column of
 * numbers, most of them wrong, is a ranking the eye reads before the resolution
 * and codec are parsed. Measured on https://youtu.be/nUiWXGA8pAI, a 144p row
 * advertised ≈61.6 MB and delivered 7.9 MB — a 7.8x overstatement that the ≈
 * did not soften in practice. Omitting the number removes the claim instead of
 * qualifying it, and a row without a size still carries everything needed to
 * choose on: resolution and container.
 *
 * REQ-038 stands: only the VIDEO stream is counted, never the video+audio sum.
 * FFmpegMergerPP runs ffmpeg with args = ['-c', 'copy']
 * (yt_dlp/postprocessor/ffmpeg.py:829), so a merge really is a stream copy and
 * the true total is near the sum — but the video half is the unreliable one, and
 * that is now moot, because a combined format is only ever labelled from the
 * video's own exact filesize. See the UPSTREAM LIMITATION note on estimateSize
 * for the measurements and the exact line in yt-dlp responsible.
 *
 * The gate is `exact`, not `protocol: https`. Those coincide today — the
 * extractor fills `filesize` from the stream's contentLength
 * (extractor/youtube/_video.py:3423), which only a progressive https delivery
 * carries — but keying on the protocol would print a number for an https format
 * that happens to lack a contentLength. `exact` is the property the label is
 * actually asserting, so it is the one to test.
 */
function sizeLabel(video: SizeEstimate): string {
  if (!video.exact || video.bytes <= 0) return ''
  return ` · ${formatBytes(video.bytes)}`
}

/**
 * Chrome 127 and later encrypt cookie databases with a key bound to the running
 * browser, so a hand-copied file decrypts to nothing; Firefox is the browser
 * that still works without a fight. Also the UA that makes Facebook serve H.264
 * instead of VP9-in-MP4 (yt-dlp issue #11326) — safe on every site.
 */
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0'

export function buildChoices(info: VideoInfo, ffmpeg?: FfmpegStatus): DownloadChoice[] {
  const formats = info.formats ?? []
  const choices: DownloadChoice[] = []

  // Every height yt-dlp reported is offered. Filtering by ffmpeg availability was
  // a mistake: a broken ffmpeg (exit != 0, e.g. Termux's half-upgraded libx265)
  // emptied the picker down to audio-only for EVERY video, which is exactly the
  // choice the user lost. Availability is reported as a warning and never
  // subtracts options — the picker's job is to show what the site offers.
  void ffmpeg
  const videos = formats.filter(f => f.vcodec && f.vcodec !== 'none' && f.height)
  const heights = [...new Set(videos.map(f => f.height as number))].sort((a, b) => b - a)

  for (const height of heights.slice(0, MAX_VIDEO_CHOICES)) {
    const candidates = videos.filter(f => f.height === height)
    const best = [...candidates].sort((a, b) => scoreVideo(b) - scoreVideo(a))[0]
    // REQ-038: video only — the audio stream is deliberately not added, see
    // sizeLabel. A muxed format carries its own audio already, so this is its
    // own filesize either way
    const size = sizeLabel(estimateSize(best, info.duration))
    // BUG-1: MP4 only supports H.264/AV1 video. VP9/AV1-in-WebM cannot be
    // merged into MP4 (`[mov] vp9 only supported in MP4` — yt-dlp #10500).
    // On YouTube there is NO H.264 above 1080p (#8880), so a 1440p/2160p
    // "· mp4" label always resolves to VP9 and the merge fails. Detect the
    // best candidate's video codec: if it is not MP4-compatible, offer the
    // height as MKV instead so the merge actually succeeds.
    const vcodec = best.vcodec ?? ''
    const mp4Compatible = /avc1?\b|h264|av01/i.test(vcodec)
    const mergeFormat = mp4Compatible ? 'mp4' : 'mkv'
    const extLabel = mergeFormat === 'mp4' ? 'mp4' : 'mkv'
    const formatSpec = `bv*[height=${height}]+ba/b[height=${height}]/bv*[height<=${height}]+ba/b`
    choices.push({
      kind: 'video',
      label: `${height}p · ${extLabel}${size}`,
      args: [
            '-f',
            formatSpec,
            '-S',
            // REQ-037: yt-dlp's own `mp4` preset pairs --merge-output-format mp4
            // with acodec:aac (yt_dlp/options.py:156), because Opus inside an MP4
            // container is a compatibility trap: plenty of players, phones,
            // browsers and editors will not decode it, and the file is then
            // reported as broken rather than as exotic. herlink merged to mp4
            // without that preference, so a 1080p download came out as
            // H.264 + Opus in MP4 — verified on a real download. mkv carries Opus
            // fine, so the preference is only added when the target is mp4, and the
            // bitrate is identical either way: no re-encode, just a codec the
            // container and the player can both handle.
            mergeFormat === 'mp4' ? 'vcodec:avc,acodec:aac' : 'vcodec:avc',
            '--merge-output-format',
            mergeFormat,
            // Facebook serves VP9 in MP4 which breaks playback — a Firefox UA
            // makes it serve H.264 instead (yt-dlp issue #11326). Safe for all sites.
            '--user-agent',
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0',
          ],
    })
  }

  // nothing to pick per height (no video stream at all, e.g. audio-only upload):
  // fall back to whatever yt-dlp considers best
  if (choices.length === 0) {
    choices.push({
      kind: 'video',
      label: t('ytdlp.currentChoice'),
      args: [
        '-f',
        'bv*+ba/b',
        '-S',
        'vcodec:avc',
        '--merge-output-format',
        'mp4',
        '--user-agent',
        BROWSER_USER_AGENT,
      ],
    })
  }
  // mp3 needs ffmpeg to transcode; when it is missing the download fails with a
  // message that names the package, which beats silently changing the format
  choices.push({
    kind: 'audio',
    label: t('ytdlp.audioMp3'),
    args: ['-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0'],
  })

  return choices
}

/**
 * Rank the candidates for one height. Higher is better. (REQ-035)
 *
 * Bitrate is the ONLY thing that decides quality here, and it has to dominate by
 * a wide margin. The container and codec bonuses are tie-breakers for playback
 * convenience, not quality signals: scoring them in the thousands while tbr lives
 * in the low thousands let a 2500 kbps H.264 stream outrank a 6000 kbps VP9 one
 * — 2.4x less data chosen because of the file extension. Multiplying tbr by 1000
 * keeps a realistic codec preference (~3 kbps) from ever outweighing a real
 * bitrate difference, while still preferring H.264 when the two are equal.
 */
export function scoreVideo(f: RawFormat): number {
  // tbr * 1000 so the bonuses below can only break ties
  let score = (f.tbr ?? 0) * 1000
  // mp4/avc first: same data, plays everywhere
  if (f.ext === 'mp4') score += 2_000
  if (f.vcodec?.startsWith('avc')) score += 1_000
  return score
}

/** The top video choice (or the "mejor disponible" fallback) — what --best downloads. */
export function bestChoice(info: VideoInfo, ffmpeg?: FfmpegStatus): DownloadChoice {
  return buildChoices(info, ffmpeg)[0]!
}

/** The audio-only mp3 choice — what --mp3 downloads. */
export function audioChoice(info: VideoInfo, ffmpeg?: FfmpegStatus): DownloadChoice {
  return buildChoices(info, ffmpeg).at(-1)!
}

/**
 * Audio-only fallback when the video stream is DRM-blocked (mp3 when ffmpeg
 * is available, best native audio format otherwise).
 */
export function audioFallbackChoice(info: VideoInfo, ffmpeg: FfmpegStatus): DownloadChoice {
  if (ffmpeg.available) return audioChoice(info)
  return {kind: 'audio', label: t('ytdlp.audioOnly'), args: ['-f', 'ba/b']}
}

export type DownloadProgress = {
  downloadedBytes: number
  totalBytes?: number
  speed?: number
  eta?: number
  part: number
  /** How many files this download resolves to (video+audio merges are 2). */
  totalParts: number
  /**
   * REQ-033: overall playlist position, set only while a playlist downloads.
   *
   * The byte counters stay the current entry's so the "x of y" text remains
   * truthful; this is what lets the bar show the advance across all N entries
   * instead of the one happening to be in flight.
   */
  playlist?: {done: number; total: number; fraction: number}
}

export type DownloadHandlers = {
  onProgress: (progress: DownloadProgress) => void
  onProcessing: (stage?: PostprocessStage) => void
  /** Every absolute filepath printed by --print after_move:filepath (one per downloaded file). */
  onFile?: (filepath: string) => void
  /** Each cleaned ERROR: stderr line from a run that ended successfully (skipped playlist entries). */
  onSkip?: (message: string) => void
}

/** Named post-processing phases yt-dlp prints while it finishes a file. */
export type PostprocessStage =
  | 'merge'
  | 'audio'
  | 'metadata'
  | 'thumbnail'
  | 'subtitles'
  | 'fixup'
  | 'move'
  | 'other'
  | 'finalizing'

/**
 * Which stage a post-processing line belongs to. Ordered most specific first:
 * `[Merger]` and friends identify the phase, while yt-dlp's own
 * `[download] Destination:` line belongs to the download, not a stage.
 */
export function postprocessStage(line: string): PostprocessStage | undefined {
  // Post-processing lines always start with their own marker. Anchoring the
  // match keeps a filename that happens to contain `[Merger]` from turning a
  // `[Metadata]` line (or a destination line) into the wrong stage.
  if (line.startsWith('[Merger]')) return 'merge'
  if (line.startsWith('[ExtractAudio]')) return 'audio'
  if (line.startsWith('[Metadata]')) return 'metadata'
  if (line.startsWith('[EmbedThumbnail]')) return 'thumbnail'
  if (line.startsWith('[EmbedSubtitle]')) return 'subtitles'
  if (line.startsWith('[Fixup')) return 'fixup'
  if (line.startsWith('[MoveFiles]')) return 'move'
  if (
    line.startsWith('[SponsorBlock]') ||
    line.startsWith('[ModifyChapters]') ||
    line.startsWith('[VideoConvertor]') ||
    line.startsWith('[ThumbnailsConvertor]') ||
    line.startsWith('[SubtitlesConvertor]') ||
    line.startsWith('[SplitChapters]')
  ) {
    return 'other'
  }
  return undefined
}

const PROGRESS_PREFIX = 'HERLINK|'
// format_id leads so a part rollover (a new format) is distinguishable from a
// retry of the same format, which restarts the byte count from zero.
const PROGRESS_TEMPLATE = `${PROGRESS_PREFIX}%(info.format_id)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s`

/**
 * Parser state for the stdout progress stream.
 *
 * `completedBytes` accumulates finished parts, `partDownloaded`/`partTotal`
 * describe the part in flight, and `formatId` identifies that part. Keeping
 * the three apart is what lets the aggregate survive a part rollover without
 * ever going backwards.
 */
export type ProgressParserState = DownloadProgress & {
  completedBytes: number
  partDownloaded: number
  partTotal: number
  formatId?: string
}

export function createProgressState(totalParts = 1): ProgressParserState {
  return {
    downloadedBytes: 0,
    part: 0,
    totalParts,
    completedBytes: 0,
    partDownloaded: 0,
    partTotal: 0,
  }
}

/**
 * Fold one `HERLINK|` tick into the parser state.
 *
 * A different format id means a new part: the previous part's LAST REPORTED
 * bytes move to `completedBytes` (never its advertised total, which can be a
 * guess) and the new part starts at its own reported count. A lower count
 * under the same format is a retry/restart of the current part, so the part
 * number does not advance. When the template has no format id, the old
 * byte-drop heuristic stands, still carrying the reported bytes forward.
 */
export function parseProgressLine(
  line: string,
  state: ProgressParserState,
): ProgressParserState | undefined {
  if (!line.startsWith(PROGRESS_PREFIX)) return undefined
  const [rawFormat, rawDownloaded, rawTotal, rawEstimate, rawSpeed, rawEta] = line
    .slice(PROGRESS_PREFIX.length)
    .split('|')
  const downloaded = toNumber(rawDownloaded)
  if (downloaded === undefined) return undefined
  const formatId = rawFormat && rawFormat !== 'NA' && rawFormat !== 'None' ? rawFormat : undefined
  const reportedTotal = toNumber(rawTotal) ?? toNumber(rawEstimate)
  const speed = toNumber(rawSpeed) ?? state.speed
  const eta = toNumber(rawEta) ?? state.eta

  const formatChanged =
    state.formatId !== undefined && formatId !== undefined && state.formatId !== formatId
  const byteDrop = downloaded < state.partDownloaded
  // Without a format id on one side, a byte drop is the only rollover signal
  // left (the pre-format_id behaviour). With the same format it is a retry.
  const rollover = formatChanged || ((state.formatId === undefined || formatId === undefined) && byteDrop)

  if (rollover) {
    const part = Math.min(state.part + 1, Math.max(0, state.totalParts - 1))
    const completedBytes = state.completedBytes + state.partDownloaded
    return {
      downloadedBytes: completedBytes + downloaded,
      totalBytes: reportedTotal !== undefined && reportedTotal > 0 ? completedBytes + reportedTotal : undefined,
      speed,
      eta,
      part,
      totalParts: state.totalParts,
      completedBytes,
      partDownloaded: downloaded,
      partTotal: reportedTotal ?? 0,
      formatId: formatId ?? state.formatId,
    }
  }

  const partTotal = reportedTotal ?? state.partTotal
  return {
    downloadedBytes: state.completedBytes + downloaded,
    totalBytes: partTotal > 0 ? state.completedBytes + partTotal : undefined,
    speed,
    eta,
    part: state.part,
    totalParts: state.totalParts,
    completedBytes: state.completedBytes,
    partDownloaded: downloaded,
    partTotal,
    formatId: formatId ?? state.formatId,
  }
}

/**
 * aria2c's own console readout reaches herlink untouched: yt-dlp's
 * ExternalFD inherits the downloader's stdout (only stderr is captured),
 * and aria2c prints `[#gid done/total(pct%) CN:n DL:speed ETA:...]` about
 * once a second even under yt-dlp's `--console-log-level=warn`. The
 * progress template fires once at the end for an external downloader, so
 * this readout is the only live signal (7.4). Sizes are aria2c's rounded
 * binary units; a token that does not parse rejects the whole line, so a
 * future format change degrades to the old static bar instead of breaking.
 */
export type Aria2cProgress = {
  gid: string
  downloadedBytes: number
  totalBytes: number
  speed?: number
  eta?: number
}

const ARIA2C_SIZE_UNITS: Record<string, number> = {B: 0, KiB: 1, MiB: 2, GiB: 3, TiB: 4, PiB: 5, EiB: 6}

/** `35MiB`, `512B`, `1.5GiB/s` — aria2c's human sizes, back to bytes. */
function aria2SizeToBytes(token: string): number | undefined {
  const match = /^([\d.]+)([KMGTPE]?iB|B)(?:\/s)?$/.exec(token)
  if (!match) return undefined
  const value = Number.parseFloat(match[1]!)
  const unit = ARIA2C_SIZE_UNITS[match[2]!]
  if (!Number.isFinite(value) || unit === undefined) return undefined
  return Math.round(value * 1024 ** unit)
}

/** `7s`, `1m18s`, `2h3m4s` — aria2c's ETA token, back to seconds. */
function aria2EtaToSeconds(token: string | undefined): number | undefined {
  if (!token) return undefined
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(token)
  if (!match || match.slice(1).every(part => part === undefined)) return undefined
  const seconds = (part: string | undefined): number => (part === undefined ? 0 : Number.parseInt(part, 10))
  return seconds(match[1]) * 3600 + seconds(match[2]) * 60 + seconds(match[3])
}

export function parseAria2cProgressLine(line: string): Aria2cProgress | undefined {
  const match = /^\[#([0-9a-f]+) (\S+)\/(\S+)\((\d+(?:\.\d+)?)%\) CN:\d+ DL:(\S+?)(?: ETA:(\S+))?\]$/.exec(line)
  if (!match) return undefined
  const downloadedBytes = aria2SizeToBytes(match[2]!)
  const totalBytes = aria2SizeToBytes(match[3]!)
  if (downloadedBytes === undefined || totalBytes === undefined) return undefined
  const speed = aria2SizeToBytes(match[5]!)
  const eta = aria2EtaToSeconds(match[6])
  return {
    gid: match[1]!,
    downloadedBytes,
    totalBytes,
    ...(speed === undefined ? {} : {speed}),
    ...(eta === undefined ? {} : {eta}),
  }
}

// every probe/download child tracked so process exit can kill ALL of them,
// not just the last one (REQ-par-018) — closed children are removed from the
// Set so a dead pid is never SIGTERM'd again (REQ-par-018 s2)
const activeChildren = new Set<ChildProcess>()

function killAllChildren(): void {
  for (const child of activeChildren) child.kill('SIGTERM')
}

process.on('exit', killAllChildren)

// M4: release the Termux wakelock on ANY process exit, not just the UI's
// onAllDone/cancel paths. A mid-run ^c (useApp().exit()) unmounts the app and
// skips app.tsx's cleanup effect, so the detached termux-wake-lock child would
// otherwise leak. releaseWakeLock is a no-op when none was held (desktop, or
// acquireWakeLock returned false), so this is safe on every platform.
process.on('exit', releaseWakeLock)

export type DownloadArgs = {
  url: string
  choice: DownloadChoice
  outDir: string
  ffmpeg: FfmpegStatus
  /** Cached probe JSON. When present, yt-dlp replays it with --load-info-json
   *  instead of extracting again. Callers must omit it on a fresh retry. */
  infoJsonPath?: string
  /** --continue: resume a partial download instead of restarting (REQ-005). Default ON like yt-dlp man; --no-continue disables. */
  resume?: boolean
  /** Netscape jar, browser cookies and their user agent, shared with probe. */
  access?: Access
  /** --embed-metadata --embed-thumbnail, ffmpeg-gated (REQ-009/011); resolved off-switch wins at parse (D3). */
  embedMetadata?: boolean
  /** REQ-031: undefined = follow embedMetadata, so the pre-flag default is unchanged. */
  embedThumbnail?: boolean
  /** REQ-031: undefined = embed when subs were requested. */
  embedSubs?: boolean
  /** REQ-031: validated filename pattern; the extension and outDir stay hers. */
  filenameTemplate?: string
  /** REQ-041: Cobalt instance + token for the Facebook extraction fallback. */
  cobalt?: CobaltConfig
  /** REQ-041: internal — this run is already the Cobalt retry, so do not retry again. */
  viaFallback?: boolean
  /** Subtitle langs, '' = all; video kind only (REQ-012/014). */
  subs?: string
  /** Playlist mode: playlist:true omits --no-playlist; with playlistIndex the
   * entry window --playlist-start/end N scopes the run to one entry (D8). */
  playlist?: boolean
  playlistIndex?: number
  /** 9.2: --playlist-items spec for the single-pass whole-list run (unknown
   * or oversized counts); the per-entry window uses playlistIndex instead. */
  playlistItems?: string
  /** --no-update: suppress yt-dlp's 90-day stale warning when herlink manages
   * freshness or the user asked for it (REQ-022). */
  noUpdate?: boolean
  /** P0-1: hardened retries — defaults 10/10/1/30 mitigate YouTube 403 transient failures */
  retries?: number
  fragmentRetries?: number
  retrySleep?: string
  socketTimeout?: number
  /** P0-2: yt-dlp archive — prevents re-downloading playlist entries already fetched */
  downloadArchive?: string
  breakOnExisting?: boolean
  /** REQ-029: SponsorBlock category lists, already expanded and validated by
   * parseSponsorBlockCategories. Both are YouTube-only and ffmpeg-gated. */
  sponsorblockRemove?: string
  sponsorblockMark?: string
  /** REQ-030: raw yt-dlp arguments from --arg / --template. Validated at parse;
   * appended last so a template or --arg can override an earlier value without
   * ever displacing herlink's own flags. */
  extraArgs?: string[]
  /** REQ-032: --aria2c requested; `available` says whether it can be honoured. */
  aria2c?: Aria2cStatus
  /** --js-runtimes value (see resolveJsRuntime); undefined lets yt-dlp default. */
  jsRuntime?: string
  /** --rate-limit value in yt-dlp's grammar; a --rate-limit in extraArgs wins (it lands later). */
  limitRate?: string
  /** --concurrent-fragments (8.11): parallel HLS/DASH fragment downloads. */
  concurrentFragments?: number
  /** --impersonate value; '' impersonates any available target (see --impersonate docs). */
  impersonate?: string
  /** shim dir that line-buffers aria2c (see prepareAria2cShim); prepended to PATH. */
  aria2cShimDir?: string
  /** 3.4: chapter regex or *time-range specs, already validated at parse. */
  sections?: string[]
  /** 3.4: opt-in --force-keyframes-at-cuts; re-encodes for exact cuts. */
  preciseCut?: boolean
}

// pure aside from a call-time env read, so the Termux/desktop argument sets
// are testable without spawning yt-dlp
export function buildDownloadArgs(opts: DownloadArgs): string[] {
  const wantsSubs = opts.subs !== undefined
  const wantsSections = (opts.sections?.length ?? 0) > 0
  const embedsSubs =
    (opts.embedSubs ?? wantsSubs) && opts.choice.kind === 'video' && opts.ffmpeg.available
  // --load-info-json ignores any URL passed with it, so replaying a single
  // video is a source swap, not an extra flag. Playlists keep the URL path:
  // the cached JSON is one video, not the whole list.
  const source = opts.infoJsonPath && !opts.playlist
    ? ['--load-info-json', opts.infoJsonPath]
    : [opts.url]
  const args = [
    ...source,
    // 3.4: yt-dlp takes one --download-sections per range. It needs its own
    // ffmpeg downloader, so aria2c is deliberately dropped below.
    ...(opts.sections ?? []).flatMap(section => ['--download-sections', section]),
    // Only meaningful together with a cut, and re-encodes the result.
    ...(wantsSections && opts.preciseCut ? ['--force-keyframes-at-cuts'] : []),
    ...accessArgs(opts.access),
    ...opts.choice.args,
    ...(opts.resume === false ? [] : ['--continue']),
    // Single-file guarantee: these are yt-dlp defaults, but a user config can
    // flip them. Stating them here makes the guarantee ours, not the config's:
    // no intermediate video/audio and no thumbnail beside the result.
    '--no-keep-video',
    '--no-write-thumbnail',
    // REQ-032: external downloader. Deliberately JUST --downloader aria2c and
    // nothing else: yt-dlp's own Aria2cFD already builds a tuned command line
    // (yt_dlp/downloader/external.py) — "-x16 -j16 -s16 --min-split-size 1M
    // --file-allocation=none --no-conf --console-log-level=warn
    // --summary-interval=0 --download-result=hide --http-accept-gzip=true
    // --auto-save-interval=10". Repeating those here would only let them drift
    // from the version of yt-dlp the user actually runs, and the user can still
    // override any of them through --arg.
    // I lend yt-dlp my own node when no deno is around (see resolveJsRuntime);
    // a runtime the user picked through --arg always wins over mine
    ...(opts.jsRuntime && !userSetJsRuntime(opts.extraArgs)
      ? ['--js-runtimes', opts.jsRuntime]
      : []),
    ...(opts.limitRate ? ['--rate-limit', opts.limitRate] : []),
    ...(opts.concurrentFragments !== undefined
      ? ['--concurrent-fragments', String(opts.concurrentFragments)]
      : []),
    ...(opts.impersonate !== undefined ? ['--impersonate', opts.impersonate] : []),
    ...(opts.aria2c?.available && !wantsSections ? ['--downloader', 'aria2c'] : []),
    // subs block (REQ-014, REQ-031)
    //
    // The rule this block implements, for both formats:
    //
    //   metadata  → always inside the file (--embed-metadata), video AND audio
    //   thumbnail → ALWAYS inside the file (--embed-thumbnail), never a loose
    //                .jpg next to it. For mp3 yt-dlp's EmbedThumbnailPP has an
    //                explicit branch that writes an ID3v2 APIC frame via
    //                ffmpeg, and for mp4 it writes a cover atom. yt-dlp
    //                (init.py, SponsorBlockPP's sibling) sets
    //                already_have_thumbnail = opts.writethumbnail and then
    //                forces writethumbnail = True, so the intermediate file is
    //                downloaded and then DELETED after embedding unless the
    //                USER also passed --write-thumbnail. herlink passes the
    //                explicit --no-write-thumbnail above, so a user config
    //                cannot leave that .jpg behind either.
    //   subs      → inside the file for video only. yt-dlp documents
    //                --embed-subs as "only for mp4, webm and mkv videos"; an
    //                mp3 has nowhere to put a subtitle track, so an audio
    //                download writes them as separate files and says so.
    ...(wantsSubs ? ['--write-subs', ...(opts.subs ? ['--sub-langs', opts.subs] : [])] : []),
    // embed block — three independent switches (REQ-031), each ffmpeg-gated and
    // each warned about on its own. undefined = follow the parent feature.
    ...(opts.embedMetadata && opts.ffmpeg.available ? ['--embed-metadata'] : []),
    ...((opts.embedThumbnail ?? Boolean(opts.embedMetadata)) && opts.ffmpeg.available
      ? ['--embed-thumbnail']
      : []),
    // When --write-subs and --embed-subs meet, yt-dlp keeps the sidecar by
    // default. no-keep-subs is the documented compat switch that deletes it
    // after embedding, so the result stays one file. It is only needed when a
    // sidecar was actually requested; --embed-subs alone already deletes it.
    ...(embedsSubs
      ? ['--embed-subs', ...(wantsSubs ? ['--compat-options', 'no-keep-subs'] : [])]
      : []),
    // --no-update: suppress the stale-binary warning (REQ-022)
    ...(opts.noUpdate ? ['--no-update'] : []),
    // Rate limiting: 1s between requests to avoid throttling
    '--sleep-requests',
    '1',
    // Retry up to 3 times on extractor failures (transient errors, rate limits)
    '--extractor-retries',
    '3',
    // P0-1: hardened download retries — 403 mitigation (YouTube #14087 etc)
    '--retries',
    String(opts.retries ?? DEFAULT_RETRIES),
    '--fragment-retries',
    String(opts.fragmentRetries ?? DEFAULT_FRAGMENT_RETRIES),
    '--retry-sleep',
    opts.retrySleep ?? DEFAULT_RETRY_SLEEP,
    '--socket-timeout',
    String(opts.socketTimeout ?? DEFAULT_SOCKET_TIMEOUT),
    // P0-2: archive — skip already-downloaded entries; break-on-existing fast-path
    ...(opts.downloadArchive ? ['--download-archive', opts.downloadArchive] : []),
    ...(opts.breakOnExisting && opts.downloadArchive ? ['--break-on-existing'] : []),
    // REQ-029: SponsorBlock. Only meaningful for a YouTube video, and the
    // postprocessor needs ffmpeg to cut the file or write the chapters.
    // yt-dlp: "If a category is present in both mark and remove, remove takes
    // precedence", so both may be sent and yt-dlp resolves the overlap.
    ...(sponsorblockActive(opts)
      ? [
          ...(opts.sponsorblockRemove ? ['--sponsorblock-remove', opts.sponsorblockRemove] : []),
          ...(opts.sponsorblockMark ? ['--sponsorblock-mark', opts.sponsorblockMark] : []),
        ]
      : []),
    // playlist: per-entry window replaces --no-playlist (D8); the unknown-count
    // single run drops --no-playlist so one removed entry never aborts the
    // whole playlist (D13, yt-dlp #9614).
    //
    // --no-abort-on-error is the flag that actually implements "skip
    // unavailable videos in a playlist": it sets ignoreerrors='only_download'
    // and is yt-dlp's documented default (options.py). Passing it explicitly
    // documents the intent and overrides a user yt-dlp config that sets
    // abort_on_error. report_error only sets _download_retcode = 1 under it, so
    // an unavailable entry is skipped, the rest still download, and the run
    // exits 1 — which is the partial-success case the close handler detects.
    //
    // NOT -i/--ignore-errors (ignoreerrors=True): that value makes
    // YoutubeDL.run_pp catch PostProcessingError and return normally, marking
    // the entry done after a failed ffmpeg merge. The run still exits 1, but
    // the entry itself is reported as successful, so herlink would announce a
    // file that is really unmerged. 'only_download' lets that failure
    // propagate so the entry is genuinely marked failed. (yt-dlp #4914)
    //
    // Never combine the two: they share one dest and the LAST one parsed wins,
    // so an -i placed after this flag would silently re-enable the swallowing
    // behaviour above.
    //
    // NOT --ignore-no-formats-error: it is experimental and aimed at "extracting
    // metadata even if the video is not actually available". When it applies,
    // yt-dlp downgrades the error to a warning and continues with
    // `formats_to_download = [{}]`, writing an empty file that herlink would
    // then report as a successful download.
    //
    // Known upstream caveat (#4914, still open): under 'only_download' a failed
    // subtitle download re-raises instead of warning, so a missing subtitle
    // fails that playlist entry. Accepted: a broken merge must never be
    // reported as a successful download, and --sub-langs is user-supplied.
    //
    ...(opts.playlistIndex
      ? [
          '--no-abort-on-error',
          '--playlist-start',
          String(opts.playlistIndex),
          '--playlist-end',
          String(opts.playlistIndex),
        ]
      : opts.playlist
        ? ['--no-abort-on-error']
        : ['--no-playlist']),
    ...(opts.playlistItems ? ['--playlist-items', opts.playlistItems] : []),
    '--no-warnings',
    '--newline',
    // --print implies --quiet, which suppresses progress bars and the
    // [Merger]/[ExtractAudio] lines we detect the processing phase from
    '--no-quiet',
    '--progress',
    '--progress-template',
    `download:${PROGRESS_TEMPLATE}`,
    '--print',
    'after_move:filepath',
    '--no-simulate',
    '-o',
  // video kinds tag the resolution in the filename ([1080p]) so the same
  // video can be downloaded at multiple resolutions without yt-dlp treating
  // the existing file as a collision and refusing to proceed; audio (mp3) is
  // a single option so it keeps the plain title (no resolution makes sense)
  // REQ-031: a user template replaces the pattern only — outDir and the
  // extension stay hers, so a pattern can never re-point the destination.
  buildOutputPath(opts.outDir, opts.choice.kind === 'audio' ? 'audio' : 'video', opts.filenameTemplate),
  ]
  // Embed flags are simply not passed when ffmpeg is absent (REQ-011), and
  // nothing is written to stderr: a write during a render lands ON TOP of the
  // Ink frame — verified, the logo came out as "He>==nk" — and the picker
  // already names the missing piece before the run starts. Metadata and cover
  // art are a default, not a request, so there is nothing to apologise for on
  // every single download.
  // REQ-031: an mp3 carries no subtitle track, so the files ARE written — just
  // not inside the audio. Saying so beats a flag the user passed appearing to do
  // nothing, and beats silently dropping what they asked for.
  if (opts.subs !== undefined && opts.choice.kind === 'audio' && opts.embedSubs !== false) {
    process.stderr.write(
      `${t('ytdlp.mp3Subs')}\n`,
    )
  }
  // 3.4: a section download cannot use aria2c — yt_dlp/YoutubeDL.py aborts a
  // partial download unless FFmpegFD is the downloader. Say so explicitly
  // instead of leaving the user wondering where the acceleration went.
  if (wantsSections) {
    if (!opts.ffmpeg.available) process.stderr.write(`${t('ytdlp.sectionsNeedFfmpeg')}\n`)
    if (opts.aria2c?.available) process.stderr.write(`${t('ytdlp.sectionsAria2cOff')}\n`)
    if (opts.preciseCut) process.stderr.write(`${t('ytdlp.preciseCutReencode')}\n`)
  } else if (opts.aria2c && !opts.aria2c.available) {
    // REQ-032: missing binary → nothing is used, say what to install and how
    process.stderr.write(
      t(isTermux() ? 'ytdlp.aria2cMissingTermux' : 'ytdlp.aria2cMissing') +
        (isTermux() ? '' : t('ytdlp.aria2cInstall')) +
        '\n',
    )
  } else if (opts.aria2c?.available) {
    // REQ-032 cost, restated by 7.4: ExternalFD calls _hook_progress ONCE, at
    // the end (yt_dlp/downloader/external.py, status 'finished'), so the
    // template ticks once; the live bar is fed by aria2c's own console
    // readout, which download() parses from the inherited stdout. It updates
    // about once a second — coarser than the native template, but honest.
    // Saying so up front is the difference between a known trade and a
    // broken-looking UI.
    process.stderr.write(`${t('ytdlp.aria2cProgress')}\n`)
  }
  // REQ-029: asked for, but dropped — name the real reason (P3)
  if ((opts.sponsorblockRemove || opts.sponsorblockMark) && !sponsorblockActive(opts)) {
    warnSponsorBlockDropped(opts)
  }
  // FAT-forbidden chars in titles (": ? * " < > |") break downloads into
  // shared storage — restrict-filenames makes yt-dlp sanitize them away
  if (isTermux() && isSharedStorageDir(opts.outDir)) args.push('--restrict-filenames')
  if (opts.ffmpeg.location) args.push('--ffmpeg-location', opts.ffmpeg.location)
  // REQ-030: user args go LAST, after every flag herlink owns. yt-dlp lets a
  // later occurrence win for store-style options, so this is what lets
  // "--template x --arg --user-agent Y" override the template — and it is also
  // why args.ts refuses the handful of options that would break the resume,
  // retry, playlist or progress parsing this app depends on. Appending here
  // rather than inline keeps that ordering guarantee structural instead of
  // something a future edit could quietly undo.
  if (opts.extraArgs?.length) args.push(...opts.extraArgs)
  return args
}

export function download(
  opts: DownloadArgs & {ytdlp: string},
  handlers: DownloadHandlers,
  signal?: AbortSignal,
): Promise<string> {
  const args = buildDownloadArgs(opts)
  // yt-dlp cannot partially download without FFmpegFD, so starting the process
  // would only produce a Python error after the user has already seen a spinner.
  if (opts.sections?.length && !opts.ffmpeg.available) {
    return Promise.reject(new Error(t('ytdlp.sectionsNeedFfmpeg')))
  }

  return new Promise((resolve, reject) => {
    const child = spawn(opts.ytdlp, args, {
      signal,
      // the shim dir goes first so yt-dlp's own lookup finds my aria2c wrapper
      ...(opts.aria2cShimDir
        ? {env: {...process.env, PATH: opts.aria2cShimDir + path.delimiter + (process.env.PATH ?? '')}}
        : {}),
    })
    activeChildren.add(child)

    let stderr = ''
    let filepath = ''
    // REQ-053: yt-dlp reports `%(progress.speed)s` and `%(progress.eta)s` as
    // NA on the ticks where it cannot compute them — the first ones, and again
    // whenever the estimate is recomputed. parseProgressLine latches the last
    // reported value so a segment disappearing for one tick cannot change the
    // width of the centred row and make it jump sideways.
    //
    // The byte accounting lives in the same parser: a part rollover must carry
    // the finished part's reported bytes forward instead of restarting the
    // aggregate at zero.
    let progressState = createProgressState()
    // 7.4: once a template tick arrives, yt-dlp is driving progress itself
    // (native or fragment downloads) and aria2c readout must not fight it
    let sawTemplateProgress = false
    let buffer = ''
    // C1: set on spawn 'error' so 'close' never masks the real cause (an aborted
    // signal or null exit code must not overwrite a genuine spawn failure)
    let childError: Error | undefined
    // Throttle progress events to max 1 per 100ms — prevents Ink render
    // batching from making the UI feel laggy when yt-dlp emits fast
    let lastProgressTime = 0
    let pendingProgress: DownloadProgress | null = null
    let progressFlushTimer: ReturnType<typeof setTimeout> | null = null
    // every file yt-dlp writes this run, so a cancel can clean up after itself
    const destinations: string[] = []

    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString()
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const rawLine of lines) {
        const line = rawLine.trim()
        if (!line) continue
        const stage = postprocessStage(line)
        let next: ProgressParserState | undefined
        if (line.startsWith(PROGRESS_PREFIX)) {
          next = parseProgressLine(line, progressState)
          if (!next) continue
          sawTemplateProgress = true
        } else if (!sawTemplateProgress) {
          // 7.4: fold an aria2c readout tick through the same state machine,
          // gid standing in for the format id so a second format rolls over
          // exactly like a template part change
          const aria = parseAria2cProgressLine(line)
          if (aria) {
            next = parseProgressLine(
              `${PROGRESS_PREFIX}${aria.gid}|${aria.downloadedBytes}|${aria.totalBytes}|NA|${aria.speed ?? 'NA'}|${aria.eta ?? 'NA'}`,
              progressState,
            )
          }
        }
        if (next) {
          progressState = next
          const prog: DownloadProgress = {
            downloadedBytes: next.downloadedBytes,
            totalBytes: next.totalBytes,
            speed: next.speed,
            eta: next.eta,
            part: next.part,
            totalParts: next.totalParts,
          }
          const now = Date.now()
          if (now - lastProgressTime >= 100) {
            lastProgressTime = now
            handlers.onProgress(prog)
          } else {
            // buffer latest progress and flush after throttle window
            pendingProgress = prog
            if (!progressFlushTimer) {
              progressFlushTimer = setTimeout(() => {
                progressFlushTimer = null
                if (pendingProgress) {
                  lastProgressTime = Date.now()
                  handlers.onProgress(pendingProgress)
                  pendingProgress = null
                }
              }, 100 - (now - lastProgressTime))
            }
          }
        } else if (line.includes('Downloading ') && line.includes(' format(s):')) {
          // BUG-4: yt-dlp prints "[info] xxx: Downloading 2 format(s): 137+251"
          // for a video+audio merge — the old hardcoded 'Downloading 1 format(s):'
          // never matched "2+", so totalParts stayed 1 and the UI showed
          // "parte n/1" during merges. Count the ids ("137+251" → 2).
          const ids = (line.split('format(s):')[1] ?? '').trim()
          const count = ids.split('+').filter(Boolean).length
          // Immutable update: the parser owns the counters, so the new total
          // has to travel inside its state or a later tick would overwrite it.
          if (count > 0) progressState = {...progressState, totalParts: count}
        } else if (stage !== undefined) {
          const merging = /^\[Merger\] Merging formats into "(.+)"$/.exec(line)?.[1]
          const extracting = /^\[ExtractAudio\] Destination: (.+)$/.exec(line)?.[1]
          const target = merging ?? extracting
          if (target) destinations.push(target)
          handlers.onProcessing(stage)
        } else if (line.startsWith('[download] Destination: ')) {
          destinations.push(line.slice('[download] Destination: '.length))
        } else if (line.startsWith('[download] ')) {
          // MED-1: an archive hit prints "[download] <path> has already been
          // downloaded" — that file exists, report it instead of dropping the
          // line (a relative -o template also prints a relative path here)
          const archived = /^\[download\] (.+) has already been downloaded$/.exec(line)?.[1]
          if (archived) {
            filepath = archived.trim()
            handlers.onFile?.(filepath)
          }
        } else if (path.isAbsolute(line)) {
          filepath = line
          handlers.onFile?.(line)
        } else if (existsSync(line)) {
          // MED-1: a relative -o template prints the bare relative path (not
          // absolute, so isAbsolute misses it) — accept it only when the file
          // really exists on disk, never an arbitrary junk line
          filepath = line
          handlers.onFile?.(line)
        }
      }
    })
    child.stderr.on('data', chunk => (stderr += chunk))
    child.on('error', error => {
      activeChildren.delete(child)
      childError = error
      reject(error)
    })
    child.on('close', code => {
      activeChildren.delete(child)
      // flush any buffered progress so the final state isn't lost
      if (progressFlushTimer) {
        clearTimeout(progressFlushTimer)
        progressFlushTimer = null
      }
      if (pendingProgress) {
        handlers.onProgress(pendingProgress)
        pendingProgress = null
      }
      // C1: 'error' already rejected with the real cause (spawn ENOENT, abort
      // race) — never let the synthesized messages below mask it
      if (childError) return
      if (signal?.aborted) {
        // soft cancel (ESC): keep .part/.ytdl so a later --continue can resume.
        reject(new Error(t('ytdlp.cancelled')))
        return
      }
      // A D13 whole-playlist run passes --no-abort-on-error, yet yt-dlp still exits
      // 1 when an entry errored AFTER downloading the rest (report_error only sets
      // _download_retcode = 1) — a non-zero exit with files moved is a partial
      // success, not a fatal failure. Exit 2 is a usage/config error and NEVER
      // counts as success (C11).
      const partialSuccess = code !== 0 && code !== 2 && opts.playlist && !opts.playlistIndex && filepath
      if (code === 0 || partialSuccess) {
        if (filepath) {
          for (const cleaned of errorLines(stderr)) handlers.onSkip?.(annotateSkipUrl(cleaned, opts.url))
          resolve(resolveDownloadedPath(filepath, destinations))
        } else {
          // C3: clean exit that never printed a filepath — the entry produced
          // nothing (e.g. an unavailable piece inside a --no-abort-on-error run
          // that didn't fail loudly). Surface the stderr lines as skips and
          // resolve '' so the queue records the failures without a bogus filepath.
          for (const cleaned of errorLines(stderr)) handlers.onSkip?.(annotateSkipUrl(cleaned, opts.url))
          resolve('')
        }
      } else {
        // REQ-041: a Facebook link that yt-dlp could not extract gets one more
        // try through Cobalt, which holds its own session. Transparent to the
        // user — a hit downloads like any other, a miss lands on the honest
        // login message below.
        //
        // Skipped for playlists on purpose: a whole-playlist run must keep its
        // entry accounting intact (C10), and Cobalt returns one file per
        // request, so substituting it mid-run would silently change what
        // "playlist" means. And `viaFallback` makes the recursion bounded — the
        // retry targets a direct media url, which is not Facebook, so even
        // without it the guard below would stop a loop.
        if (isFacebookUrl(opts.url) && !opts.playlist && !opts.viaFallback) {
          resolveFacebookFallback(opts.url, opts.cobalt).then(fallback => {
            if (signal?.aborted) return
            if (fallback.kind === 'resolved') {
              // The Cobalt url is a direct media file, so the format selector
              // would be wrong here: yt-dlp is handed a file, not an extractor.
              // Everything else — output template, continue, ffmpeg location,
              // user args, cookies — carries over untouched, so the fallback
              // lands in the same place and is named the same way.
              download(
                {
                  ...opts,
                  url: fallback.url,
                  // The cached Facebook extractor JSON is not a direct media
                  // file; replaying it here would ignore the Cobalt URL.
                  infoJsonPath: undefined,
                  choice: {label: opts.choice.label, kind: 'video', args: []},
                  viaFallback: true,
                },
                handlers,
                signal,
              ).then(resolve, reject)
              return
            }
            if (fallback.kind === 'unavailable') {
              // Only reachable with a token configured, so silence here would
              // hide a configured fallback that is quietly broken.
              process.stderr.write(`${t('ytdlp.cobaltFailed', {reason: fallback.reason})}\n`)
            }
            reject(
              new Error(
                describeFailure(
                  code,
                  stderr,
                  opts.url,
                  t('ytdlp.exitCode', {code}),
                  Boolean(opts.access?.cookies || opts.access?.cookiesFromBrowser),
                  opts.ffmpeg.available,
                ),
              ),
            )
          })
          return
        }
        // F6: the playlist branches above deliberately keep the extractor id
        // (C10 needs it to tell entries apart); a single video gets a clean
        // sentence plus the url, so the done screen names the link that failed
        // instead of showing a bare "id: message"
        reject(
          new Error(
            describeFailure(
              code,
              stderr,
              opts.url,
              t('ytdlp.exitCode', {code}),
              Boolean(opts.access?.cookies || opts.access?.cookiesFromBrowser),
              opts.ffmpeg.available,
            ),
          ),
        )
      }
    })
  })
}


function toNumber(value: string | undefined): number | undefined {
  if (!value || value === 'NA' || value === 'None') return undefined
  const n = Number.parseFloat(value)
  return Number.isFinite(n) ? n : undefined
}

// every ERROR: stderr line, stripped of the prefix and optional extractor tag —
// cleanYtDlpError returns the last one, onSkip surfaces all of them
function errorLines(stderr: string): string[] {
  return stderr
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.startsWith('ERROR:'))
    .map(l => sanitizeAnsi(l.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?/, '')))
}

// B2: a printed filepath can point at a file yt-dlp later merged/renamed away —
// verify it and fall back to the last destination that still exists
export function resolveDownloadedPath(printed: string, destinations: string[]): string {
  let found = ''
  if (existsSync(printed)) {
    found = printed
  } else {
    for (const candidate of [...destinations].reverse()) {
      if (candidate && existsSync(candidate)) {
        found = candidate
        break
      }
    }
  }
  // LOW-2: nothing on disk — report "no file" ("") so the queue never records
  // a phantom path that does not exist (matches the C3 '' = no file semantics)
  if (!found) return ''
  // yt-dlp may print a relative path (MED-1); callers expect that exact string,
  // so leave it alone and canonicalise only absolute destinations.
  if (!path.isAbsolute(found)) return found
  // Phase 3.2: report the canonical path, so symlinked download folders show
  // where the file really lives. Keep the input when realpath is unavailable.
  try {
    return realpathSync(found)
  } catch {
    return found
  }
}

// C10: identify which entry a skip belongs to when the extractor message
// doesn't already carry the url (a skipped video inside a playlist run)
function annotateSkipUrl(message: string, url: string): string {
  return url && !message.includes(url) ? `${message} — ${url}` : message
}

const BOT_CHECK_RE = /Sign in to confirm.*not a bot|cookies-from-browser/i

export function isBotCheckError(message: string): boolean {
  return BOT_CHECK_RE.test(message)
}

// Two facts shape this text, and both cost research to learn:
//
// 1. Cookies answer "who are you". The bot check asks "where did this request
//    come from" — a proof-of-origin token yt-dlp cannot produce. That is why
//    supplying cookies frequently does NOT clear the check, so the message
//    offers routes instead of promising a fix.
// 2. Firefox is the one that works without a fight. Since Chrome 127 its
//    cookies are encrypted with a key bound to the running browser process, so
//    even a clean copy decrypts to nothing, and it holds an exclusive lock on
//    the database while open. yt-dlp #15392 is exactly this: a user whose
//    hand-exported cookies.txt kept failing was fixed by switching to
//    --cookies-from-browser firefox.
//
// The second case matters most: when cookies are ALREADY supplied, "pass
// cookies" is useless advice and the real move is to change browser or refresh
// the file.
// 3. Cookies often clear the check only in combination. The 2026 bot check
//    wants a client that is not separately challenged, and web_safari is the
//    pairing that comes up. Not baked in silently: that changes extraction
//    behaviour, so it is offered as a next step instead.

// F12: ENOSPC arrives in half a dozen shapes depending on which layer failed —
// the HTTP write, ffmpeg's merge, or yt-dlp's own resume bookkeeping. The raw
// errno is useless to someone standing in front of a phone with a full disk.
const NO_SPACE_RE = /No space left on device|ENOSPC|errno 28|not enough space on the disk|disk full/i
const noSpaceMessage = (): string => t('ytdlp.noSpace')

// F6: yt-dlp prefixes extractor failures with the video id ("dQw4w9WgXcQ: …").
// Inside a playlist that id is the only thing telling the entries apart (C10),
// so the playlist skip paths keep it. For a lone download it is noise: the url
// we append says the same thing in a form the user can act on.
const EXTRACTOR_ID_PREFIX_RE = /^[A-Za-z0-9_-]{6,}:\s*/
function stripExtractorId(message: string): string {
  return message.replace(EXTRACTOR_ID_PREFIX_RE, '')
}

// Research: yt-dlp (YoutubeDL.py) aborts a merge with "You have requested
// merging of multiple formats but ffmpeg is not installed. Aborting due to
// --abort-on-error", and answers a selector that matches nothing with
// "Requested format is not available". To someone without ffmpeg on Termux
// both are the same fact — no muxer, so no merged file — and neither names the
// command that fixes it.
const MERGE_IMPOSSIBLE_RE =
  /merging of multiple formats|ffmpeg is not installed|Requested format is not available/i

function cleanYtDlpError(stderr: string, cookiesProvided = false, ffmpegAvailable = true): string {
  const raw = errorLines(stderr).at(-1) ?? ''
  if (!raw) return raw
  // REQ-041, before the bot check on purpose. Both mean "Facebook wants a
  // session", but the login redirect is the more precise fact and the generic
  // cookie advice is what the user already hit and found useless. Scanned across
  // the whole output rather than `raw`, because yt-dlp prints the redirected
  // login url and its "Unsupported URL" verdict on separate lines.

  // before the bot check: a full disk is the more urgent instruction, and the
  // two never co-occur in a way that would make the other advice wrong
  if (isFacebookLoginRedirect(stderr)) return facebookLoginMessage()
  if (NO_SPACE_RE.test(raw)) return noSpaceMessage()
  if (!ffmpegAvailable && MERGE_IMPOSSIBLE_RE.test(raw)) return t('ytdlp.needsFfmpeg')
  if (isBotCheckError(raw)) {
    return cookiesProvided ? t('ytdlp.botCheckWithCookies') : t('ytdlp.botCheck')
  }
  return raw
}

const CONFIG_ERROR_MESSAGE = () => t('ytdlp.configInvalid')

/**
 * The message a failing extraction or download hands back.
 *
 * F6: a url only helps when the failure belongs to that url, so it is appended
 * to per-link failures and withheld from machine-wide ones. A full disk and a
 * usage error are properties of the computer — appending the link to
 * "Liberá espacio" reads as if the link were at fault.
 *
 * Shared by probe() and download() so both report a lone video identically;
 * the playlist skip paths are deliberately NOT routed through here because they
 * need the extractor id to tell entries apart (C10).
 */
function describeFailure(
  code: number | null,
  stderr: string,
  url: string,
  fallback: string,
  cookiesProvided = false,
  ffmpegAvailable = true,
): string {
  const cleaned = cleanYtDlpError(stderr, cookiesProvided, ffmpegAvailable)
  if (code === 2) return cleaned || CONFIG_ERROR_MESSAGE()
  if (!cleaned) return fallback
  if (cleaned === noSpaceMessage() || cleaned === t('ytdlp.needsFfmpeg')) return cleaned
  return annotateSkipUrl(stripExtractorId(cleaned), url)
}
