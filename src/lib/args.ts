import fs from 'node:fs/promises'
import {normalizeThemeMode, type ThemeMode} from '../theme.js'
import {
  DEFAULT_FRAGMENT_RETRIES,
  DEFAULT_RETRIES,
  DEFAULT_RETRY_SLEEP,
  DEFAULT_SOCKET_TIMEOUT,
  defaultArchivePath,
} from './constants.js'
import {configFilePath, loadConfig, type HerlinkConfig} from './config.js'
import {validateFilenameTemplate} from './filename-template.js'
import {isLocale, resolveLocale, setActiveLocale, t, type Locale} from './i18n.js'
import {isValidPlaylistItemsSpec} from './playlist-selection.js'
import {isProbablyUrl} from './platforms.js'
import {buildMetadataEditArgs, validateMetadataValue} from './metadata-edit.js'
import {checkSection, type SectionReason} from './sections.js'
import {parseSponsorBlockCategories} from './sponsorblock.js'
import type {Access} from './ytdlp.js'
import {
  loadTemplates,
  resolveExtraArgs,
  templatesFilePath,
  validateExtraArg,
  validateTemplateArgs,
  type Templates,
} from './extra-args.js'

export type CliArgs = {
  /** Resolved interface language: --lang > config.json > 'es'. */
  language: Locale
  help: boolean
  version: boolean
  urls: string[] // positionals + --file survivors, in order
  themeMode?: ThemeMode
  scriptable?: 'best' | 'mp3' // --best/--mp3 mutual exclusion = parse error
  /** `herlink retry --all`: replay the failed history without a terminal (7.3). */
  retryAll: boolean
  outDir?: string // -o; standalone, not scriptable-only
  cookies?: string // Netscape file; missing/unreadable = parse error (checked in T3)
  cookiesFromBrowser?: string // --cookies-from-browser BROWSER[:PROFILE] passthrough to yt-dlp
  userAgent?: string // --user-agent, or the saved one; flag wins over config
  /** One identity for probe and download: jar, browser cookies and their user agent. */
  access?: Access
  subs?: string // '' = all langs
  embedMetadata: boolean // resolved: --no-embed-metadata wins
  /** REQ-031: undefined = follow embedMetadata, so the default path is unchanged. */
  embedThumbnail?: boolean
  /** REQ-031: undefined = embed when subs were requested and ffmpeg allows. */
  embedSubs?: boolean
  /** REQ-031: validated filename pattern; undefined = the shipped default. */
  filenameTemplate?: string
  /** Where a --filename-template/default came from, for the help text. */
  filenameTemplateSource?: string
  /** REQ-032: --aria2c requested; availability is resolved in init. */
  aria2c: boolean
  resume: boolean // --continue default ON (yt-dlp man), --no-continue disables
  noUpdate: boolean
  file?: string
  error?: string
  // P0-1: robust retries (REQ-022 supplement) — defaults mirror yt-dlp hardening
  retries: number
  fragmentRetries: number
  retrySleep: string
  /** --rate-limit (8.3): yt-dlp's value grammar, passed through untouched. */
  limitRate?: string
  /** --playlist-items (9.2): which playlist entries to download, yt-dlp grammar. */
  playlistItems?: string
  /** --concurrent-fragments (8.11): parallel fragment downloads for HLS/DASH. */
  concurrentFragments?: number
  /** --impersonate (8.6): browser client to impersonate; '' means any target. */
  impersonate?: string
  socketTimeout: number
  // P0-2: yt-dlp --download-archive passthrough — avoids re-downloading playlist entries
  downloadArchive?: string
  breakOnExisting: boolean
  /** REQ-029: SponsorBlock category list already expanded and validated, or absent. */
  sponsorblockRemove?: string
  sponsorblockMark?: string
  /** REQ-030: raw yt-dlp arguments and the resolved template's, in that order. */
  extraArgs: string[]
  /** REQ-030: set only by --list-templates, for the CLI to print. */
  templates?: Templates
  /** REQ-031: set only by --show-config, for the CLI to print. */
  config?: HerlinkConfig
  /** 2.6: --wifi-only > config.json > off. Undefined until both are consulted. */
  wifiOnly?: boolean
  /** 3.1: `herlink search <query>` — positionals joined into one query. */
  searchQuery?: string
  /** 3.1: --limit, the number of search results to request (1..50). */
  searchLimit?: number
  /** 3.4: --download-sections, one spec per occurrence; validated at parse. */
  sections?: string[]
  /** 3.4: --precise-cut, re-encode so cuts land exactly on the requested time. */
  preciseCut?: boolean
}

// async on purpose: --file/--cookies need file reads at parse time (D1)
function parsePositiveInt(value: string | undefined, flag: string): number | string {
  if (value === undefined || value === '') return t('args.needsNumeric', {flag})
  // allow only non-negative integers
  if (!/^\d+$/.test(value)) return t('args.needsNonNegativeInt', {flag, value})
  const n = Number(value)
  if (!Number.isFinite(n)) return t('args.needsNonNegativeInt', {flag, value})
  return n
}

// I validate with yt-dlp's own grammar (parse_bytes: a number, optional
// K/M/G/T/P/E/Z/Y suffix at 1024x) because a typo here should fail at parse
// time, not as a silently unlimited download
// I validate with the shared selection grammar (lib/playlist-selection.ts):
// a typo must fail at parse time, not as a silently different download
function parsePlaylistItemsValue(value: string | undefined): {value: string} | {error: string} {
  if (value === undefined || value === '') return {error: t('args.playlistItemsNeedsValue')}
  if (!isValidPlaylistItemsSpec(value)) return {error: t('args.playlistItemsInvalid', {value})}
  return {value}
}

function parseRateLimit(value: string | undefined): {value: string} | {error: string} {
  if (value === undefined || value === '') return {error: t('args.rateLimitNeedsValue')}
  const match = /^(\d+(?:\.\d+)?)([KMGTPEZY]?)$/i.exec(value)
  if (!match || Number.parseFloat(match[1]!) <= 0) return {error: t('args.rateLimit', {value})}
  return {value}
}

// I validate only the shape (client[:os], no spaces): which targets exist is
// the binary's business, and it answers that itself at download time
function parseImpersonate(value: string): {value: string} | {error: string} {
  if (!/^[a-z0-9][a-z0-9-]*(:[a-z0-9-]+)?$/i.test(value)) {
    return {error: t('args.impersonate', {value})}
  }
  return {value}
}

function parseRetrySleep(value: string | undefined): {value: string} | {error: string} {
  if (value === undefined || value === '') return {error: t('args.retrySleepNeedsValue')}
  // yt-dlp accepts: <number> or <type>:<strategy>=<n>:<n> etc. We accept any non-empty without spaces/leading dash.
  if (value.startsWith('-')) return {error: t('args.retrySleep', {value})}
  return {value}
}

function sectionError(value: string, reason: SectionReason): string {
  switch (reason) {
    case 'empty':
      return t('args.sectionEmpty', {value})
    case 'malformedRange':
      return t('args.sectionMalformed', {value})
    case 'negativeInfiniteEnd':
      return t('args.sectionNegativeInfiniteEnd', {value})
    case 'badTimestamp':
      return t('args.sectionBadTimestamp', {value})
  }
}

/** Reads `--lang` before the scan so every parse error is already localized. */
function langFromArgs(args: string[]): string | undefined {
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === '--lang') return args[index + 1]
    if (arg?.startsWith('--lang=')) return arg.slice('--lang='.length)
  }
  return undefined
}

export async function parseArgs(args: string[], opts: {search?: boolean} = {}): Promise<CliArgs> {
  // The locale is resolved before anything can fail: a parse error has to come
  // out in the language the user asked for, not the default one.
  const preloadedConfig = await loadConfig()
  const savedLanguage = 'config' in preloadedConfig ? preloadedConfig.config.language : undefined
  const savedTheme = 'config' in preloadedConfig ? preloadedConfig.config.theme : undefined
  const langFlag = langFromArgs(args)
  const locale = resolveLocale(langFlag, savedLanguage)
  setActiveLocale(locale)
  const result: CliArgs = {
    language: locale,
    // the saved theme is the default; --theme (parsed below) overrides it
    ...(savedTheme === undefined ? {} : {themeMode: savedTheme}),
    help: false,
    version: false,
    urls: [],
    embedMetadata: true, // default on: embed metadata + cover art; --no-embed-metadata escapes
    resume: true, // default ON like yt-dlp --continue, --no-continue disables
    noUpdate: false,
    retries: DEFAULT_RETRIES,
    fragmentRetries: DEFAULT_FRAGMENT_RETRIES,
    retrySleep: DEFAULT_RETRY_SLEEP,
    socketTimeout: DEFAULT_SOCKET_TIMEOUT,
    breakOnExisting: false,
    extraArgs: [],
    aria2c: false,
    retryAll: false,
  }
  // 3.1: in search mode positionals are the query, not links. Kept separate
  // from result.urls so the URL-only code below can never see a search term.
  const queryTokens: string[] = []
  let noEmbed = false // --no-embed-metadata wins regardless of order (D3)
  // REQ-030: collected during the scan, resolved after it
  let templateName: string | undefined
  let listTemplates = false
  // REQ-031: the flag wins over config.json, so it is collected first and the
  // config file is only consulted when the flag is absent
  let filenameTemplate: string | undefined
  let listConfig = false
  let metadataTitle: string | undefined
  let metadataAuthor: string | undefined
  const setMetadataValue = (
    flag: '--title' | '--author',
    value: string | undefined,
  ): string | undefined => {
    if (value === undefined || value === '') {
      return t('args.flagNeedsValue', {flag})
    }
    const error = validateMetadataValue(value)
    if (error === 'empty') return t('args.flagNeedsValue', {flag})
    if (error === 'control') return t('args.metadataControl', {flag})
    if (flag === '--title') metadataTitle = value
    else metadataAuthor = value
    return undefined
  }
  // 3.4: one occurrence is one argv element, like REQ-030's --arg. Checking
  // here keeps a malformed spec from reaching a Python traceback mid-download.
  const addSection = (value: string | undefined): string | undefined => {
    if (!value) return t('args.sectionsNeedsValue')
    const checked = checkSection(value)
    if (!checked.ok) return sectionError(value, checked.reason)
    result.sections = [...(result.sections ?? []), value]
    return undefined
  }

  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!
    if (arg === '-h' || arg === '--help') {
      result.help = true
    } else if (arg === '-v' || arg === '--version') {
      result.version = true
    } else if (arg === '--lang') {
      const value = args[++index]
      if (!value) return {...result, error: t('args.flagNeedsValue', {flag: '--lang'})}
      if (!isLocale(value)) return {...result, error: t('args.langUnknown', {value})}
      result.language = value
    } else if (arg.startsWith('--lang=')) {
      const value = arg.slice('--lang='.length)
      if (!isLocale(value)) return {...result, error: t('args.langUnknown', {value})}
      result.language = value
    } else if (arg === '--theme') {
      const value = args[++index]
      if (!value) return {...result, error: t('args.themeNeedsValue')}
      const mode = normalizeThemeMode(value)
      if (!mode) return {...result, error: t('args.themeUnknown', {value})}
      result.themeMode = mode
    } else if (arg.startsWith('--theme=')) {
      const value = arg.slice('--theme='.length)
      const mode = normalizeThemeMode(value)
      if (!mode) return {...result, error: t('args.themeUnknown', {value})}
      result.themeMode = mode
    } else if (arg === '--best' || arg === '--mp3') {
      const kind = arg === '--best' ? 'best' : 'mp3'
      if (result.scriptable && result.scriptable !== kind) {
        return {...result, error: t('args.bestMp3Conflict')}
      }
      result.scriptable = kind
    } else if (arg === '--all') {
      result.retryAll = true
    } else if (arg === '-o' || arg === '--cookies' || arg === '--file') {
      const value = args[++index]
      if (!value) return {...result, error: t('args.flagNeedsValue', {flag: arg})}
      if (arg === '-o') result.outDir = value
      else if (arg === '--cookies') result.cookies = value
      else result.file = value
    } else if (arg === '--cookies-from-browser') {
      const value = args[++index]
      if (!value || value.startsWith('-') || isProbablyUrl(value))
        return {...result, error: t('args.cookiesFromBrowserNeedsValue')}
      result.cookiesFromBrowser = value
    } else if (arg === '--user-agent') {
      const value = args[++index]
      if (!value || value.startsWith('-')) {
        return {...result, error: t('args.userAgentNeedsValue')}
      }
      result.userAgent = value
    } else if (arg.startsWith('--cookies-from-browser=')) {
      const value = arg.slice('--cookies-from-browser='.length)
      if (!value) return {...result, error: t('args.cookiesFromBrowserNeedsValue')}
      result.cookiesFromBrowser = value
    } else if (arg === '--subs') {
      // optional value: consume the next token only when it is neither a flag
      // nor a url — lang lists are comma-strings, urls are positionals (D2)
      const next = args[index + 1]
      if (next && !next.startsWith('-') && !isProbablyUrl(next)) {
        result.subs = next
        index++
      } else {
        result.subs = ''
      }
    } else if (arg.startsWith('--subs=')) {
      result.subs = arg.slice('--subs='.length)
    } else if (arg === '--title' || arg === '--author') {
      // A value starting with a dash needs the --title=... form, matching
      // --user-agent; this keeps `--title --best` from eating the flag.
      const next = args[++index]
      if (next === undefined || next === '' || next.startsWith('-')) {
        return {...result, error: t('args.flagNeedsValue', {flag: arg})}
      }
      const error = setMetadataValue(arg, next)
      if (error) return {...result, error}
    } else if (arg.startsWith('--title=') || arg.startsWith('--author=')) {
      const flag = arg.startsWith('--title=') ? '--title' : '--author'
      const value = arg.slice(flag.length + 1)
      const error = setMetadataValue(flag, value)
      if (error) return {...result, error}
    } else if (arg === '--embed-metadata') {
      if (!noEmbed) result.embedMetadata = true
    } else if (arg === '--no-embed-metadata') {
      noEmbed = true
      result.embedMetadata = false
    } else if (arg === '--aria2c') {
      result.aria2c = true
    } else if (arg === '--no-aria2c') {
      result.aria2c = false
    } else if (arg === '--wifi-only') {
      result.wifiOnly = true
    } else if (arg === '--no-wifi-only') {
      result.wifiOnly = false
    } else if (arg === '--embed-thumbnail') {
      result.embedThumbnail = true
    } else if (arg === '--no-embed-thumbnail') {
      result.embedThumbnail = false
    } else if (arg === '--embed-subs') {
      result.embedSubs = true
    } else if (arg === '--no-embed-subs') {
      result.embedSubs = false
    } else if (arg === '--filename-template') {
      const value = args[++index]
      if (!value) return {...result, error: t('args.filenameTemplateNeedsValue')}
      const parsed = validateFilenameTemplate(value)
      if ('error' in parsed) return {...result, error: parsed.error}
      filenameTemplate = parsed.template
      result.filenameTemplate = parsed.template
      result.filenameTemplateSource = t('args.fromFlag')
    } else if (arg.startsWith('--filename-template=')) {
      const parsed = validateFilenameTemplate(arg.slice('--filename-template='.length))
      if ('error' in parsed) return {...result, error: parsed.error}
      filenameTemplate = parsed.template
      result.filenameTemplate = parsed.template
      result.filenameTemplateSource = t('args.fromFlag')
    } else if (arg === '--continue') {
      result.resume = true
    } else if (arg === '--no-continue') {
      result.resume = false
    } else if (arg === '--no-update') {
      result.noUpdate = true
    } else if (arg === '--retries' || arg === '--fragment-retries' || arg === '--socket-timeout') {
      const value = args[++index]
      const flag = arg
      const parsed = parsePositiveInt(value, flag)
      if (typeof parsed === 'string') return {...result, error: parsed}
      if (flag === '--retries') result.retries = parsed
      else if (flag === '--fragment-retries') result.fragmentRetries = parsed
      else result.socketTimeout = parsed
    } else if (arg.startsWith('--retries=')) {
      const value = arg.slice('--retries='.length)
      const parsed = parsePositiveInt(value, '--retries')
      if (typeof parsed === 'string') return {...result, error: parsed}
      result.retries = parsed
    } else if (arg.startsWith('--fragment-retries=')) {
      const value = arg.slice('--fragment-retries='.length)
      const parsed = parsePositiveInt(value, '--fragment-retries')
      if (typeof parsed === 'string') return {...result, error: parsed}
      result.fragmentRetries = parsed
    } else if (arg.startsWith('--socket-timeout=')) {
      const value = arg.slice('--socket-timeout='.length)
      const parsed = parsePositiveInt(value, '--socket-timeout')
      if (typeof parsed === 'string') return {...result, error: parsed}
      result.socketTimeout = parsed
    } else if (arg === '--retry-sleep') {
      const value = args[++index]
      const parsed = parseRetrySleep(value)
      if ('error' in parsed) return {...result, error: parsed.error}
      result.retrySleep = parsed.value
    } else if (arg.startsWith('--retry-sleep=')) {
      const value = arg.slice('--retry-sleep='.length)
      const parsed = parseRetrySleep(value)
      if ('error' in parsed) return {...result, error: parsed.error}
      result.retrySleep = parsed.value
    } else if (arg === '--rate-limit') {
      const value = args[++index]
      const parsed = parseRateLimit(value)
      if ('error' in parsed) return {...result, error: parsed.error}
      result.limitRate = parsed.value
    } else if (arg.startsWith('--rate-limit=')) {
      const value = arg.slice('--rate-limit='.length)
      const parsed = parseRateLimit(value)
      if ('error' in parsed) return {...result, error: parsed.error}
      result.limitRate = parsed.value
    } else if (arg === '--playlist-items') {
      const value = args[++index]
      const parsed = parsePlaylistItemsValue(value)
      if ('error' in parsed) return {...result, error: parsed.error}
      result.playlistItems = parsed.value
    } else if (arg.startsWith('--playlist-items=')) {
      const value = arg.slice('--playlist-items='.length)
      const parsed = parsePlaylistItemsValue(value)
      if ('error' in parsed) return {...result, error: parsed.error}
      result.playlistItems = parsed.value
    } else if (arg === '--concurrent-fragments') {
      const value = args[++index]
      const parsed = parsePositiveInt(value, '--concurrent-fragments')
      if (typeof parsed === 'string') return {...result, error: parsed}
      if (parsed === 0) return {...result, error: t('args.concurrentFragmentsZero')}
      result.concurrentFragments = parsed
    } else if (arg.startsWith('--concurrent-fragments=')) {
      const value = arg.slice('--concurrent-fragments='.length)
      const parsed = parsePositiveInt(value, '--concurrent-fragments')
      if (typeof parsed === 'string') return {...result, error: parsed}
      if (parsed === 0) return {...result, error: t('args.concurrentFragmentsZero')}
      result.concurrentFragments = parsed
    } else if (arg === '--impersonate') {
      // bare means any target; a value follows only when the next word is
      // neither a flag nor the URL the user came to download
      const next = args[index + 1]
      if (next && !next.startsWith('-') && !isProbablyUrl(next)) {
        const parsed = parseImpersonate(next)
        if ('error' in parsed) return {...result, error: parsed.error}
        result.impersonate = parsed.value
        index++
      } else {
        result.impersonate = ''
      }
    } else if (arg.startsWith('--impersonate=')) {
      const value = arg.slice('--impersonate='.length)
      if (value !== '') {
        const parsed = parseImpersonate(value)
        if ('error' in parsed) return {...result, error: parsed.error}
        result.impersonate = parsed.value
      } else {
        result.impersonate = ''
      }
    } else if (arg === '--download-archive') {
      const next = args[index + 1]
      if (next && !next.startsWith('-') && !isProbablyUrl(next)) {
        result.downloadArchive = next
        index++
      } else {
        result.downloadArchive = defaultArchivePath()
      }
    } else if (arg.startsWith('--download-archive=')) {
      const value = arg.slice('--download-archive='.length)
      if (!value) return {...result, error: t('args.archiveNeedsValue')}
      result.downloadArchive = value
    } else if (arg === '--break-on-existing') {
      result.breakOnExisting = true
    } else if (arg === '--arg') {
      // REQ-030: repeatable, one argv element per occurrence. No shell splitting:
      // a value is passed through exactly as written, so an argument containing
      // spaces or quotes survives intact
      const value = args[++index]
      if (!value) return {...result, error: t('args.argNeedsValue')}
      const parsed = validateExtraArg(value)
      if ('error' in parsed) return {...result, error: parsed.error}
      result.extraArgs.push(parsed.value)
    } else if (arg === '--download-sections' || arg.startsWith('--download-sections=')) {
      const next = args[index + 1]
      // Do not eat the next flag when the value was forgotten. A chapter regex
      // starting with a dash still has the `=` form available.
      if (arg === '--download-sections' && next?.startsWith('-')) {
        return {...result, error: t('args.sectionsNeedsValue')}
      }
      const value =
        arg === '--download-sections' ? args[++index] : arg.slice('--download-sections='.length)
      const error = addSection(value)
      if (error) return {...result, error}
    } else if (arg === '--precise-cut') {
      result.preciseCut = true
    } else if (arg === '--template') {
      // resolved at the end of the parse, once the file is read; the name is
      // validated here so an unknown template fails with the list of real ones
      templateName = args[++index]
      if (!templateName) return {...result, error: t('args.templateNeedsName')}
    } else if (arg === '--show-config') {
      listConfig = true
    } else if (arg === '--list-templates') {
      listTemplates = true
    } else if (arg === '--sponsorblock-remove' || arg === '--sponsorblock-mark') {
      // optional value, the same shape as --subs: consume the next token only
      // when it is not a flag and not a url, so a bare `--sponsorblock-remove`
      // before a link means "the default set" and never eats the url
      const mode = arg === '--sponsorblock-remove' ? 'remove' : 'mark'
      const next = args[index + 1]
      let raw: string | undefined
      if (next && !next.startsWith('-') && !isProbablyUrl(next)) {
        raw = next
        index++
      }
      const parsed = parseSponsorBlockCategories(raw, mode)
      if ('error' in parsed) return {...result, error: parsed.error}
      if (mode === 'remove') result.sponsorblockRemove = parsed.value
      else result.sponsorblockMark = parsed.value
    } else if (arg.startsWith('--sponsorblock-remove=')) {
      const parsed = parseSponsorBlockCategories(arg.slice('--sponsorblock-remove='.length), 'remove')
      if ('error' in parsed) return {...result, error: parsed.error}
      result.sponsorblockRemove = parsed.value
    } else if (arg.startsWith('--sponsorblock-mark=')) {
      const parsed = parseSponsorBlockCategories(arg.slice('--sponsorblock-mark='.length), 'mark')
      if ('error' in parsed) return {...result, error: parsed.error}
      result.sponsorblockMark = parsed.value
    } else if (opts.search && (arg === '--limit' || arg.startsWith('--limit='))) {
      // 3.1: only meaningful for search; a bare --limit elsewhere stays unknown
      const raw = arg === '--limit' ? args[index + 1] : arg.slice('--limit='.length)
      if (raw === undefined || raw.startsWith('-')) {
        return {...result, error: t('args.needsNumeric', {flag: '--limit'})}
      }
      const parsed = Number(raw)
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
        return {...result, error: t('args.searchLimitRange')}
      }
      result.searchLimit = parsed
      if (arg === '--limit') index++
    } else if (arg.startsWith('-')) {
      return {...result, error: t('args.unknownOption', {arg})}
    } else if (opts.search) {
      queryTokens.push(arg)
    } else if (isProbablyUrl(arg)) {
      result.urls.push(arg)
    } else {
      // positional that is not a url — fail at parse, no partial run (REQ-015)
      return {...result, error: t('args.invalidUrl', {arg})}
    }
  }

  // 3.1: a search has no links. Join the positionals into one query and fail
  // here, before any TUI or yt-dlp work, when the user gave no words at all.
  if (opts.search) {
    result.searchQuery = queryTokens.join(' ').trim()
    if (!result.searchQuery) return {...result, error: t('search.emptyQuery')}
  }

  // --file read at parse time (D1, REQ-016): newline-separated urls, junk
  // lines filtered, survivors appended after the positionals
  if (!opts.search && result.file) {
    let content: string
    try {
      content = await fs.readFile(result.file, 'utf8')
    } catch {
      return {...result, error: t('args.fileUnreadable', {file: result.file})}
    }
    const fromFile = content
      .split('\n')
      .map(line => line.trim())
      .filter(isProbablyUrl)
    if (fromFile.length === 0) {
      return {...result, error: t('args.fileNoUrls', {file: result.file})}
    }
    result.urls.push(...fromFile)
  }

  // REQ-031: the config file is only read when the flag is absent, so the flag
  // always wins and a broken config.json never blocks a fully-flagged run
  const config = preloadedConfig
  if ('error' in config) return {...result, error: config.error}
  // 2.6: the flag wins over config.json, and neither one turns the gate on by
  // default — a saved choice survives a restart without changing old configs
  if (result.wifiOnly === undefined && config.config.wifiOnly !== undefined) {
    result.wifiOnly = config.config.wifiOnly
  }
  if (result.userAgent === undefined && config.config.userAgent !== undefined) {
    result.userAgent = config.config.userAgent
  }
  if (filenameTemplate === undefined && config.config.filenameTemplate !== undefined) {
    const parsed = validateFilenameTemplate(config.config.filenameTemplate)
    if ('error' in parsed) {
      return {...result, error: t('args.configError', {file: configFilePath(), error: parsed.error})}
    }
    filenameTemplate = parsed.template
    result.filenameTemplate = parsed.template
    result.filenameTemplateSource = configFilePath()
  }
  // --embed-subs with no --subs has nothing to embed; almost certainly a typo
  if (result.embedSubs === true && result.subs === undefined) {
    return {...result, error: t('args.embedSubsNeedsSubs')}
  }

  // REQ-031: --show-config reports what is actually in effect, so a user
  // wondering why their template is ignored gets an answer instead of a guess
  if (listConfig) {
    return {...result, config: {...config.config, ...(result.filenameTemplate ? {filenameTemplate: result.filenameTemplate} : {})}}
  }
  // REQ-030: the template file is read at the end of the parse, not during the
  // scan, so `--arg` and `--template` compose in any order. Template args come
  // FIRST and the explicit --arg values after, because yt-dlp lets a later
  // occurrence win — that is what makes "--template audio --arg --user-agent X"
  // do what it reads like.
  if (listTemplates) {
    const loaded = await loadTemplates()
    if ('error' in loaded) return {...result, error: loaded.error}
    const names = Object.keys(loaded.templates)
    if (names.length === 0) {
      return {...result, error: t('args.noTemplates', {file: templatesFilePath()})}
    }
    return {...result, templates: loaded.templates}
  }
  let templateArgs: string[] | undefined
  if (templateName !== undefined) {
    const loaded = await loadTemplates()
    if ('error' in loaded) return {...result, error: loaded.error}
    const found = loaded.templates[templateName]
    if (!found) {
      const names = Object.keys(loaded.templates)
      return {
        ...result,
        error:
          t('args.templateUnknown', {name: templateName}) +
          (names.length > 0
            ? t('args.templateAvailable', {names: names.join(', ')})
            : t('args.templateNone', {file: templatesFilePath()})),
      }
    }
    // P1: a template is a hand-editable file, so it needs the same blocklist
    // check as --arg. A bare value in the list stays legal — that is the normal
    // ["-f", "bestaudio"] shape — only dash-prefixed elements are inspected.
    const checked = validateTemplateArgs(templateName, found)
    if ('error' in checked) return {...result, error: checked.error}
    templateArgs = checked.args
  }
  result.extraArgs = resolveExtraArgs(templateArgs, result.extraArgs)
  // 6.3: --title and --author become --parse-metadata pairs, appended after
  // templates and --arg so the dedicated flags always win over a template.
  result.extraArgs.push(...buildMetadataEditArgs({title: metadataTitle, author: metadataAuthor}))

  // 7.3: --all replays each failure with its own saved format; a scriptable
  // kind would fight that, so refuse the combination here, where the
  // no-urls check below would otherwise answer with the wrong message
  if (result.retryAll && result.scriptable) {
    return {...result, error: t('failed.allWithScriptable')}
  }
  if (result.scriptable && result.urls.length === 0) {
    return {...result, error: t('args.scriptableNeedsUrl')}
  }
  if (result.cookies) {
    // missing or unreadable cookies file fails at parse, before any probe or
    // download (D1, REQ-008)
    try {
      await fs.access(result.cookies, fs.constants.R_OK)
    } catch {
      return {...result, error: t('args.cookiesUnreadable', {file: result.cookies})}
    }
  }
  // LOW-4: --break-on-existing only has an effect together with
  // --download-archive (yt-dlp ignores it otherwise) — reject the silent no-op
  if (result.breakOnExisting && !result.downloadArchive) {
    return {...result, error: t('args.breakOnExisting')}
  }
  // --force-keyframes-at-cuts alone does nothing: fail instead of letting the
  // user believe a cut was made precise when no cut was requested.
  if (result.preciseCut && !result.sections?.length) {
    return {...result, error: t('args.preciseCutNeedsSections')}
  }
  if (result.cookies || result.cookiesFromBrowser || result.userAgent) {
    result.access = {
      ...(result.cookies ? {cookies: result.cookies} : {}),
      ...(result.cookiesFromBrowser ? {cookiesFromBrowser: result.cookiesFromBrowser} : {}),
      ...(result.userAgent ? {userAgent: result.userAgent} : {}),
    }
  }
  return result
}
