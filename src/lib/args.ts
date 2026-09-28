import fs from 'node:fs/promises'
import {isThemeMode, type ThemeMode} from '../theme.js'
import {
  DEFAULT_FRAGMENT_RETRIES,
  DEFAULT_RETRIES,
  DEFAULT_RETRY_SLEEP,
  DEFAULT_SOCKET_TIMEOUT,
  defaultArchivePath,
} from './constants.js'
import {configFilePath, loadConfig, type HerlinkConfig} from './config.js'
import {validateFilenameTemplate} from './filename-template.js'
import {isProbablyUrl} from './platforms.js'
import {parseSponsorBlockCategories} from './sponsorblock.js'
import {
  loadTemplates,
  resolveExtraArgs,
  templatesFilePath,
  validateExtraArg,
  validateTemplateArgs,
  type Templates,
} from './extra-args.js'

export type CliArgs = {
  help: boolean
  version: boolean
  urls: string[] // positionals + --file survivors, in order
  themeMode?: ThemeMode
  scriptable?: 'best' | 'mp3' // --best/--mp3 mutual exclusion = parse error
  outDir?: string // -o; standalone, not scriptable-only
  cookies?: string // Netscape file; missing/unreadable = parse error (checked in T3)
  cookiesFromBrowser?: string // --cookies-from-browser BROWSER[:PROFILE] passthrough to yt-dlp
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
}

// async on purpose: --file/--cookies need file reads at parse time (D1)
function parsePositiveInt(value: string | undefined, flag: string): number | string {
  if (value === undefined || value === '') return `${flag} necesita un valor numérico`
  // allow only non-negative integers
  if (!/^\d+$/.test(value)) return `${flag} necesita un entero no negativo (recibido “${value}”)`
  const n = Number(value)
  if (!Number.isFinite(n)) return `${flag} necesita un entero no negativo (recibido “${value}”)`
  return n
}

function parseRetrySleep(value: string | undefined): string | string {
  if (value === undefined || value === '') return '--retry-sleep necesita un valor (ej. 1 o fragment:exp=1:20)'
  // yt-dlp accepts: <number> or <type>:<strategy>=<n>:<n> etc. We accept any non-empty without spaces/leading dash.
  if (value.startsWith('-')) return `--retry-sleep valor inválido “${value}”`
  return value
}

export async function parseArgs(args: string[]): Promise<CliArgs> {
  const result: CliArgs = {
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
  }
  let noEmbed = false // --no-embed-metadata wins regardless of order (D3)
  // REQ-030: collected during the scan, resolved after it
  let templateName: string | undefined
  let listTemplates = false
  // REQ-031: the flag wins over config.json, so it is collected first and the
  // config file is only consulted when the flag is absent
  let filenameTemplate: string | undefined
  let listConfig = false

  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!
    if (arg === '-h' || arg === '--help') {
      result.help = true
    } else if (arg === '-v' || arg === '--version') {
      result.version = true
    } else if (arg === '--theme') {
      const value = args[++index]
      if (!value) return {...result, error: '--theme necesita un valor: auto, light o dark'}
      if (!isThemeMode(value)) return {...result, error: `Tema desconocido “${value}” — usa auto, light o dark`}
      result.themeMode = value
    } else if (arg.startsWith('--theme=')) {
      const value = arg.slice('--theme='.length)
      if (!isThemeMode(value)) return {...result, error: `Tema desconocido “${value}” — usa auto, light o dark`}
      result.themeMode = value
    } else if (arg === '--best' || arg === '--mp3') {
      const kind = arg === '--best' ? 'best' : 'mp3'
      if (result.scriptable && result.scriptable !== kind) {
        return {...result, error: '--best y --mp3 son mutuamente excluyentes'}
      }
      result.scriptable = kind
    } else if (arg === '-o' || arg === '--cookies' || arg === '--file') {
      const value = args[++index]
      if (!value) return {...result, error: `“${arg}” necesita un valor`}
      if (arg === '-o') result.outDir = value
      else if (arg === '--cookies') result.cookies = value
      else result.file = value
    } else if (arg === '--cookies-from-browser') {
      const value = args[++index]
      if (!value || value.startsWith('-') || isProbablyUrl(value))
        return {...result, error: '“--cookies-from-browser” necesita un valor (ej. chrome, firefox)'}
      result.cookiesFromBrowser = value
    } else if (arg.startsWith('--cookies-from-browser=')) {
      const value = arg.slice('--cookies-from-browser='.length)
      if (!value) return {...result, error: '“--cookies-from-browser” necesita un valor (ej. chrome, firefox)'}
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
    } else if (arg === '--embed-metadata') {
      if (!noEmbed) result.embedMetadata = true
    } else if (arg === '--no-embed-metadata') {
      noEmbed = true
      result.embedMetadata = false
    } else if (arg === '--aria2c') {
      result.aria2c = true
    } else if (arg === '--no-aria2c') {
      result.aria2c = false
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
      if (!value) return {...result, error: '--filename-template necesita un valor'}
      const parsed = validateFilenameTemplate(value)
      if ('error' in parsed) return {...result, error: parsed.error}
      filenameTemplate = parsed.template
      result.filenameTemplate = parsed.template
      result.filenameTemplateSource = 'el flag'
    } else if (arg.startsWith('--filename-template=')) {
      const parsed = validateFilenameTemplate(arg.slice('--filename-template='.length))
      if ('error' in parsed) return {...result, error: parsed.error}
      filenameTemplate = parsed.template
      result.filenameTemplate = parsed.template
      result.filenameTemplateSource = 'el flag'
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
      if (parsed.startsWith('--retry-sleep')) return {...result, error: parsed}
      result.retrySleep = parsed
    } else if (arg.startsWith('--retry-sleep=')) {
      const value = arg.slice('--retry-sleep='.length)
      const parsed = parseRetrySleep(value)
      if (parsed.startsWith('--retry-sleep')) return {...result, error: parsed}
      result.retrySleep = parsed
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
      if (!value) return {...result, error: '--download-archive necesita un valor'}
      result.downloadArchive = value
    } else if (arg === '--break-on-existing') {
      result.breakOnExisting = true
    } else if (arg === '--arg') {
      // REQ-030: repeatable, one argv element per occurrence. No shell splitting:
      // a value is passed through exactly as written, so an argument containing
      // spaces or quotes survives intact
      const value = args[++index]
      if (!value) return {...result, error: '--arg necesita un valor'}
      const parsed = validateExtraArg(value)
      if ('error' in parsed) return {...result, error: parsed.error}
      result.extraArgs.push(parsed.value)
    } else if (arg === '--template') {
      // resolved at the end of the parse, once the file is read; the name is
      // validated here so an unknown template fails with the list of real ones
      templateName = args[++index]
      if (!templateName) return {...result, error: '--template necesita un nombre'}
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
    } else if (arg.startsWith('-')) {
      return {...result, error: `Opción desconocida “${arg}”`}
    } else if (isProbablyUrl(arg)) {
      result.urls.push(arg)
    } else {
      // positional that is not a url — fail at parse, no partial run (REQ-015)
      return {...result, error: `“${arg}” no parece una url válida`}
    }
  }

  // --file read at parse time (D1, REQ-016): newline-separated urls, junk
  // lines filtered, survivors appended after the positionals
  if (result.file) {
    let content: string
    try {
      content = await fs.readFile(result.file, 'utf8')
    } catch {
      return {...result, error: `El archivo “${result.file}” no existe o no es legible`}
    }
    const fromFile = content
      .split('\n')
      .map(line => line.trim())
      .filter(isProbablyUrl)
    if (fromFile.length === 0) {
      return {...result, error: `“${result.file}” no contiene urls válidas`}
    }
    result.urls.push(...fromFile)
  }

  // REQ-031: the config file is only read when the flag is absent, so the flag
  // always wins and a broken config.json never blocks a fully-flagged run
  const config = await loadConfig()
  if ('error' in config) return {...result, error: config.error}
  if (filenameTemplate === undefined && config.config.filenameTemplate !== undefined) {
    const parsed = validateFilenameTemplate(config.config.filenameTemplate)
    if ('error' in parsed) {
      return {...result, error: `${configFilePath()}: "filenameTemplate" — ${parsed.error}`}
    }
    filenameTemplate = parsed.template
    result.filenameTemplate = parsed.template
    result.filenameTemplateSource = configFilePath()
  }
  // --embed-subs with no --subs has nothing to embed; almost certainly a typo
  if (result.embedSubs === true && result.subs === undefined) {
    return {...result, error: '--embed-subs necesita --subs: no hay subtítulos que incrustar'}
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
      return {...result, error: `no hay templates en ${templatesFilePath()}`}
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
        error: `template desconocido “${templateName}”${
          names.length > 0 ? ` — disponibles: ${names.join(', ')}` : ` — no hay ninguno en ${templatesFilePath()}`
        }`,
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

  if (result.scriptable && result.urls.length === 0) {
    return {...result, error: '--best/--mp3 necesitan una url o --file'}
  }
  if (result.cookies) {
    // missing or unreadable cookies file fails at parse, before any probe or
    // download (D1, REQ-008)
    try {
      await fs.access(result.cookies, fs.constants.R_OK)
    } catch {
      return {...result, error: `El archivo de cookies “${result.cookies}” no existe o no es legible`}
    }
  }
  // LOW-4: --break-on-existing only has an effect together with
  // --download-archive (yt-dlp ignores it otherwise) — reject the silent no-op
  if (result.breakOnExisting && !result.downloadArchive) {
    return {...result, error: '--break-on-existing requiere --download-archive'}
  }
  return result
}
