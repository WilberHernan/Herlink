import fs from 'node:fs/promises'
import path from 'node:path'
import {loadConfig, parseConfig, saveConfig, type HerlinkConfig} from './config.js'
import {loadFailed, parseFailedFile, replaceFailed, type FailedFile, type FailedItem} from './failed.js'
import {
  emptySubscriptions,
  loadSubscriptions,
  parseSubscriptionsFile,
  replaceSubscriptions,
  type SubscriptionsFile,
} from './subscriptions.js'
import {loadHistory, saveHistory} from './history.js'
import {isLocale, type Locale} from './i18n.js'
import {
  loadQueue,
  parseQueueFile,
  replaceQueue,
  type QueueFile,
  type StoredQueueItem,
  type StoredQueueOptions,
} from './queue-store.js'
import type {DownloadChoice} from './ytdlp.js'

/**
 * One portable snapshot of the state a herlink user would hate to lose.
 *
 * Cookies are deliberately not exportable: a jar is a live credential, and a
 * backup file is a much easier thing to copy by accident than the jar itself.
 * Cookie-shaped arguments are removed from both the queue and the failed
 * history, and the Cobalt token is omitted from the config. Everything else is
 * kept verbatim so a restore reproduces the state instead of reinterpreting it.
 */
export const BACKUP_SCHEMA_VERSION = 1

export type BackupFile = {
  schemaVersion: typeof BACKUP_SCHEMA_VERSION
  createdAt: string
  config: HerlinkConfig
  /** Recent URLs shown by the `/historial` screen. */
  history: string[]
  /** Durable failed-download history. */
  failed: FailedFile
  /** Durable pending/held queue. */
  queue: QueueFile
  /** Channel/playlist watches. Optional in older backups: absent means none. */
  subscriptions: SubscriptionsFile
}

type BackupInput = {
  config: HerlinkConfig
  history: string[]
  failed: FailedFile
  queue: QueueFile
  subscriptions: SubscriptionsFile
}

const CREDENTIAL_VALUE_FLAG = /^--(?:cookies|cookies-from-browser|username|password|video-password|ap-mso|ap-username|ap-password)$/i
const CREDENTIAL_EQUALS_FLAG = /^--(?:cookies|cookies-from-browser|username|password|video-password|ap-mso|ap-username|ap-password)=/i
const PROXY_FLAG = /^--proxy$/i
const PROXY_EQUALS_FLAG = /^--proxy=/i
const ADD_HEADER = '--add-header'
const ADD_HEADER_EQUALS = '--add-header='
const SENSITIVE_HEADER = /^\s*(?:cookie|authorization|proxy-authorization)\s*:/i

function isSensitiveHeader(value: string): boolean {
  return SENSITIVE_HEADER.test(value)
}

/** A proxy URL with userinfo carries a password, so the whole flag goes. */
function proxyCarriesCredentials(value: string): boolean {
  try {
    const url = new URL(value)
    return url.username !== '' || url.password !== ''
  } catch {
    return /^[a-z][a-z0-9+.-]*:\/\/[^/@\s]+@/i.test(value)
  }
}

/**
 * Drop credential material from argv: cookie files, browser cookie sources,
 * cookie/authorization headers, yt-dlp username/password flags and proxy URLs
 * with userinfo. Everything else, including a credentials-free proxy and
 * ordinary headers, survives so a restore reproduces the run.
 */
export function stripCookieArgs(args: readonly string[]): string[] {
  const out: string[] = []
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!
    if (CREDENTIAL_VALUE_FLAG.test(arg)) {
      index++ // the next token is the secret and never leaves this loop
      continue
    }
    if (CREDENTIAL_EQUALS_FLAG.test(arg)) continue
    if (PROXY_FLAG.test(arg)) {
      const value = args[index + 1]
      if (value !== undefined && proxyCarriesCredentials(value)) {
        index++
        continue
      }
      out.push(arg)
      continue
    }
    if (PROXY_EQUALS_FLAG.test(arg)) {
      if (proxyCarriesCredentials(arg.slice('--proxy='.length))) continue
      out.push(arg)
      continue
    }
    if (arg === ADD_HEADER) {
      const value = args[index + 1]
      if (value !== undefined && isSensitiveHeader(value)) {
        index++
        continue
      }
      out.push(arg)
      continue
    }
    if (arg.startsWith(ADD_HEADER_EQUALS) && isSensitiveHeader(arg.slice(ADD_HEADER_EQUALS.length))) {
      continue
    }
    out.push(arg)
  }
  return out
}

function sanitizeOptions(options: StoredQueueOptions | undefined): StoredQueueOptions | undefined {
  if (options === undefined) return undefined
  return {
    ...options,
    ...(options.extraArgs === undefined ? {} : {extraArgs: stripCookieArgs(options.extraArgs)}),
    ...(options.sections === undefined ? {} : {sections: [...options.sections]}),
  }
}

function sanitizeChoice(choice: DownloadChoice | undefined): DownloadChoice | undefined {
  if (choice === undefined) return undefined
  return {...choice, args: stripCookieArgs(choice.args)}
}

function sanitizeFailedItem(item: FailedItem): FailedItem {
  return {
    ...item,
    ...(item.choice === undefined ? {} : {choice: sanitizeChoice(item.choice)}),
    ...(item.options === undefined ? {} : {options: sanitizeOptions(item.options)}),
  }
}

function sanitizeQueueItem(item: StoredQueueItem): StoredQueueItem {
  return {
    ...item,
    ...(item.choice === undefined ? {} : {choice: sanitizeChoice(item.choice)}),
    ...(item.options === undefined ? {} : {options: sanitizeOptions(item.options)}),
  }
}

/** Cobalt's token is a credential; keep the instance, drop the token. */
function sanitizeConfig(config: HerlinkConfig): HerlinkConfig {
  if (config.cobalt === undefined) return {...config}
  const {token: _token, ...cobalt} = config.cobalt
  return {...config, cobalt}
}

export function createBackup(input: BackupInput, now = new Date()): BackupFile {
  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    createdAt: now.toISOString(),
    config: sanitizeConfig(input.config),
    history: [...input.history],
    failed: {
      schemaVersion: input.failed.schemaVersion,
      items: input.failed.items.map(sanitizeFailedItem),
    },
    queue: {
      schemaVersion: input.queue.schemaVersion,
      held: input.queue.held,
      items: input.queue.items.map(sanitizeQueueItem),
    },
    subscriptions: {
      schemaVersion: input.subscriptions.schemaVersion,
      items: input.subscriptions.items.map(item => ({...item, seen: [...item.seen]})),
    },
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(entry => typeof entry === 'string')
}

/** Validate a backup document. Throws on anything that would not round-trip. */
export function parseBackup(value: unknown, file = 'backup.json'): BackupFile {
  if (!isRecord(value)) throw new Error(`${file} must be an object`)
  if (value.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    throw new Error(
      `${file}: unsupported schemaVersion ${String(value.schemaVersion)} (expected ${BACKUP_SCHEMA_VERSION})`,
    )
  }
  if (typeof value.createdAt !== 'string' || value.createdAt.length === 0) {
    throw new Error(`${file}: createdAt must be a non-empty string`)
  }
  const parsedConfig = parseConfig(value.config, file)
  if ('error' in parsedConfig) throw new Error(parsedConfig.error)
  // A hand-edited backup may still carry a token; it never survives a restore
  // because a backup is not a credential store.
  const config = sanitizeConfig(parsedConfig.config)
  if (!isStringArray(value.history)) throw new Error(`${file}: history must be an array of strings`)
  let failed: FailedFile
  try {
    failed = parseFailedFile(value.failed)
  } catch (error) {
    throw new Error(`${file}: failed: ${error instanceof Error ? error.message : String(error)}`)
  }
  let queue: QueueFile
  try {
    queue = parseQueueFile(value.queue)
  } catch (error) {
    throw new Error(`${file}: queue: ${error instanceof Error ? error.message : String(error)}`)
  }
  // backups written before watches existed have no subscriptions section:
  // absent means an empty watchlist, never an error
  let subscriptions: SubscriptionsFile = emptySubscriptions()
  if (value.subscriptions !== undefined) {
    try {
      subscriptions = parseSubscriptionsFile(value.subscriptions)
    } catch (error) {
      throw new Error(
        `${file}: subscriptions: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    createdAt: value.createdAt,
    config,
    history: [...value.history],
    // A hand-edited document may carry credentials the exporter would never
    // write; a restore must not move them into the live stores.
    failed: {schemaVersion: failed.schemaVersion, items: failed.items.map(sanitizeFailedItem)},
    queue: {schemaVersion: queue.schemaVersion, held: queue.held, items: queue.items.map(sanitizeQueueItem)},
    subscriptions: {
      schemaVersion: subscriptions.schemaVersion,
      items: subscriptions.items.map(item => ({...item, seen: [...item.seen]})),
    },
  }
}

/** Read and validate one backup file. */
export async function readBackupFile(file: string): Promise<BackupFile> {
  const raw = await fs.readFile(file, 'utf8')
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(`${file}: not valid JSON (${error instanceof Error ? error.message : String(error)})`)
  }
  return parseBackup(parsed, file)
}

/** Write one backup atomically and owner-only: the file contains personal state. */
export async function writeBackupFile(file: string, backup: BackupFile): Promise<void> {
  const validated = parseBackup(backup, file)
  await fs.mkdir(path.dirname(file), {recursive: true})
  const tmp = `${file}.${process.pid}-${Date.now()}.tmp`
  try {
    const handle = await fs.open(tmp, 'wx', 0o600)
    try {
      await handle.writeFile(`${JSON.stringify(validated, null, 2)}\n`, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    await fs.rename(tmp, file)
  } catch (error) {
    await fs.rm(tmp, {force: true}).catch(() => {})
    throw error
  }
}

export type CollectedBackup = {backup: BackupFile} | {error: string}

/** Read every durable store and build a sanitized snapshot. */
export async function collectBackup(): Promise<CollectedBackup> {
  const config = await loadConfig()
  if ('error' in config) return {error: config.error}
  const [failed, queue, subscriptions] = await Promise.all([
    loadFailed(),
    loadQueue(),
    loadSubscriptions(),
  ])
  return {
    backup: createBackup({
      config: config.config,
      history: loadHistory(),
      failed: failed.state,
      queue: queue.state,
      subscriptions: subscriptions.state,
    }),
  }
}

export type BackupSummary = {
  configKeys: number
  history: number
  failed: number
  queue: number
  subscriptions: number
}

export function summarizeBackup(backup: BackupFile): BackupSummary {
  return {
    configKeys: Object.keys(backup.config).length,
    history: backup.history.length,
    failed: backup.failed.items.length,
    queue: backup.queue.items.length,
    subscriptions: backup.subscriptions.items.length,
  }
}

/** Write a validated backup over the live stores. Cookie fields stay absent. */
export async function applyBackup(backup: BackupFile): Promise<void> {
  const validated = parseBackup(backup)
  // The file never carries the Cobalt token, so a restore must not erase the
  // one this machine already had. An absent local token stays absent.
  const current = await loadConfig()
  const localToken = 'config' in current ? current.config.cobalt?.token : undefined
  const config =
    localToken === undefined || validated.config.cobalt === undefined
      ? validated.config
      : {...validated.config, cobalt: {...validated.config.cobalt, token: localToken}}
  await saveConfig(config)
  saveHistory(validated.history)
  await replaceFailed(validated.failed)
  await replaceQueue(validated.queue)
  await replaceSubscriptions(validated.subscriptions)
}

export type BackupCommand = 'export' | 'restore'
export type BackupParseError =
  | 'noCommand'
  | 'unknownCommand'
  | 'missingFile'
  | 'extraArgs'
  | 'unknownOption'
  | 'applyOnlyRestore'
  | 'invalidLang'

export type BackupArgs = {
  command?: BackupCommand
  file?: string
  apply?: boolean
  lang?: Locale
  error?: BackupParseError
}

/** Parse the small `herlink backup` surface without loading the TUI. */
export function parseBackupArgs(argv: string[]): BackupArgs {
  let apply = false
  let lang: Locale | undefined
  const rest: string[] = []
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!
    if (arg === '--apply') {
      apply = true
    } else if (arg === '--lang') {
      const value = argv[index + 1]
      // Never consume another flag as the value: `--lang --apply` is an error,
      // not an apply that silently does nothing.
      if (value === undefined || value.startsWith('-') || !isLocale(value)) return {error: 'invalidLang'}
      lang = value
      index++
    } else if (arg.startsWith('--lang=')) {
      const value = arg.slice('--lang='.length)
      if (!isLocale(value)) return {error: 'invalidLang'}
      lang = value
    } else if (arg.startsWith('-')) {
      return {error: 'unknownOption'}
    } else {
      rest.push(arg)
    }
  }
  const [command, ...tail] = rest
  if (command === undefined) return {error: 'noCommand'}
  if (command !== 'export' && command !== 'restore') return {error: 'unknownCommand'}
  if (tail.length === 0) return {error: 'missingFile'}
  if (tail.length > 1) return {error: 'extraArgs'}
  if (command === 'export' && apply) return {error: 'applyOnlyRestore'}
  return {command, file: tail[0]!, ...(apply ? {apply: true} : {}), ...(lang === undefined ? {} : {lang})}
}
