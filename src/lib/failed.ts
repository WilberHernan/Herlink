import os from 'node:os'
import path from 'node:path'
import {createJsonStore, type JsonNotice} from './json-store.js'
import {
  newQueueItemId,
  parseDownloadChoice,
  parseStoredQueueOptions,
  type StoredQueueItem,
  type StoredQueueOptions,
} from './queue-store.js'
import type {DownloadChoice} from './ytdlp.js'

/**
 * The failed history.
 *
 * The queue is the work that is still going to happen. This file is the record
 * of what did not happen, so a transient outage does not cost the user the
 * links they pasted. It is deliberately a separate document: a failed item is
 * not queued work, and re-queueing it every restart would retry a broken link
 * forever.
 *
 * Records are capped, newest first, and deduped by url: one link is one row,
 * updated with the latest attempt. The log tail and the url are redacted before
 * they touch the disk: a failure log is not a place to keep a session token.
 */

export const FAILED_SCHEMA_VERSION = 1
export const MAX_FAILED_ITEMS = 100
const MAX_LOG_LINES = 40
const MAX_LOG_LINE_CHARS = 500
const MAX_REASON_CHARS = 500
const MAX_TITLE_CHARS = 200
const MAX_URL_CHARS = 2_000

export type FailedItem = {
  url: string
  title?: string
  /** ISO timestamp of the most recent failure for this url. */
  at: string
  attempts: number
  reason: string
  logTail: string[]
  choice?: DownloadChoice
  options?: StoredQueueOptions
}

export type FailedFile = {
  schemaVersion: typeof FAILED_SCHEMA_VERSION
  items: FailedItem[]
}

export type FailedNotice = JsonNotice
export type FailedLoad = {state: FailedFile; notice?: FailedNotice}

export type FailureDraft = {
  url: string
  title?: string
  reason: string
  attempts?: number
  choice?: DownloadChoice
  options?: StoredQueueOptions
  logTail?: string[]
  at?: string
}

export type FailurePersistence = {
  load: () => Promise<FailedLoad>
  record: (draft: FailureDraft) => Promise<void>
  clear: (url: string) => Promise<void>
}

/** Resolved at call time: tests flip $HOME between cases. */
export function failedFilePath(): string {
  if (process.platform === 'win32') {
    const base = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming')
  return path.join(base, 'herlink', 'failed.json')
  }
  return path.join(os.homedir(), '.config', 'herlink', 'failed.json')
}

export function emptyFailed(): FailedFile {
  return {schemaVersion: FAILED_SCHEMA_VERSION, items: []}
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(entry => typeof entry === 'string')
}

const SECRET_KEY_RE =
  /\b(access_token|refresh_token|auth_token|token|authorization|password|passwd|secret|signature|sig|sessionid|session|sid|hash|key)=([^&\s;,"']+)/gi
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi
const COOKIE_RE = /\b(?:Cookie|Set-Cookie):\s*[^\r\n]+/gi

/** Remove credential-shaped text from anything that will be written to disk. */
function redactSecrets(text: string): string {
  return text
    .replace(COOKIE_RE, 'Cookie: <redacted>')
    .replace(BEARER_RE, 'Bearer <redacted>')
    .replace(SECRET_KEY_RE, '$1=<redacted>')
}

export function sanitizeFailureText(text: string): string {
  return redactSecrets(text).replace(/\s+/g, ' ').trim().slice(0, MAX_REASON_CHARS)
}

export function sanitizeFailureUrl(url: string): string {
  return redactSecrets(url).trim().slice(0, MAX_URL_CHARS)
}

function sanitizeLogLine(line: string): string {
  return redactSecrets(line).trimEnd().slice(0, MAX_LOG_LINE_CHARS)
}

function sanitizeTitle(title: string): string {
  return redactSecrets(title).replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_CHARS)
}

/**
 * A value flag keeps its name and loses its value. The same rule applies to
 * `--flag=value`: the setting is part of the retry, the credential is not.
 */
const SECRET_VALUE_FLAG =
  /^--(cookies|cookies-from-browser|username|password|video-password|add-header|ap-mso|ap-username|ap-password|proxy)$/i
const SECRET_EQUALS_FLAG =
  /^--(cookies|cookies-from-browser|username|password|video-password|add-header|ap-mso|ap-username|ap-password|proxy)=/i

export function sanitizeExtraArgs(args: string[]): string[] {
  const out: string[] = []
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!
    if (SECRET_VALUE_FLAG.test(arg)) {
      out.push(arg)
      if (index + 1 < args.length) {
        out.push('<redacted>')
        index++
      }
      continue
    }
    if (SECRET_EQUALS_FLAG.test(arg)) {
      out.push(`${arg.replace(/=.*$/, '')}=<redacted>`)
      continue
    }
    out.push(sanitizeLogLine(arg))
  }
  return out
}

function sanitizeChoice(choice: DownloadChoice): DownloadChoice {
  return {
    ...choice,
    args: sanitizeExtraArgs(choice.args),
  }
}

function sanitizeOptions(options: StoredQueueOptions): StoredQueueOptions {
  const clean: StoredQueueOptions = {}
  if (options.outDir !== undefined) clean.outDir = options.outDir
  if (options.filenameTemplate !== undefined) clean.filenameTemplate = options.filenameTemplate
  if (options.extraArgs !== undefined) clean.extraArgs = sanitizeExtraArgs(options.extraArgs)
  if (options.sections !== undefined) clean.sections = [...options.sections]
  if (options.preciseCut !== undefined) clean.preciseCut = options.preciseCut
  return clean
}

export function buildFailedItem(draft: FailureDraft): FailedItem {
  const choice = draft.choice ? sanitizeChoice(draft.choice) : undefined
  const options = draft.options ? sanitizeOptions(draft.options) : undefined
  const item: FailedItem = {
    url: sanitizeFailureUrl(draft.url),
    at: draft.at ?? new Date().toISOString(),
    attempts: Math.max(1, Math.trunc(draft.attempts ?? 1)),
    reason: draft.reason.trim().length > 0 ? sanitizeFailureText(draft.reason) : 'unknown',
    logTail: (draft.logTail ?? [])
      .slice(0, MAX_LOG_LINES)
      .map(sanitizeLogLine)
      .filter(line => line.length > 0),
  }
  if (draft.title !== undefined) {
    const title = sanitizeTitle(draft.title)
    if (title.length > 0) item.title = title
  }
  if (choice) item.choice = choice
  if (options) item.options = options
  return item
}

function parseFailedItem(value: unknown, where: string): FailedItem {
  if (!isRecord(value)) throw new Error(`${where} must be an object`)
  if (typeof value.url !== 'string' || value.url.length === 0) {
    throw new Error(`${where}.url must be a non-empty string`)
  }
  if (typeof value.at !== 'string' || value.at.length === 0) {
    throw new Error(`${where}.at must be a non-empty string`)
  }
  if (typeof value.attempts !== 'number' || !Number.isInteger(value.attempts) || value.attempts < 1) {
    throw new Error(`${where}.attempts must be a positive integer`)
  }
  if (typeof value.reason !== 'string' || value.reason.length === 0) {
    throw new Error(`${where}.reason must be a non-empty string`)
  }
  if (!isStringArray(value.logTail)) throw new Error(`${where}.logTail must be an array of strings`)
  const item: FailedItem = {
    url: value.url,
    at: value.at,
    attempts: value.attempts,
    reason: value.reason,
    logTail: [...value.logTail],
  }
  if (value.title !== undefined) {
    if (typeof value.title !== 'string') throw new Error(`${where}.title must be a string`)
    item.title = value.title
  }
  if (value.choice !== undefined) item.choice = parseDownloadChoice(value.choice)
  if (value.options !== undefined) item.options = parseStoredQueueOptions(value.options)
  return item
}

/** Validate a whole document. Throws on anything that would not round-trip. */
export function parseFailedFile(value: unknown): FailedFile {
  if (!isRecord(value)) throw new Error('failed.json must be an object')
  if (value.schemaVersion !== FAILED_SCHEMA_VERSION) {
    throw new Error(`unsupported schemaVersion ${String(value.schemaVersion)}`)
  }
  if (!Array.isArray(value.items)) throw new Error('items must be an array')
  return {
    schemaVersion: FAILED_SCHEMA_VERSION,
    items: value.items.map((entry, index) => parseFailedItem(entry, `items[${index}]`)),
  }
}

const store = createJsonStore<FailedFile>({
  file: failedFilePath,
  empty: emptyFailed,
  parse: parseFailedFile,
  clone: state => ({
    schemaVersion: FAILED_SCHEMA_VERSION,
    items: state.items.map(item => ({
      ...item,
      logTail: [...item.logTail],
      ...(item.choice === undefined
        ? {}
        : {choice: {...item.choice, args: [...item.choice.args]}}),
      ...(item.options === undefined
        ? {}
        : {
            options: {
              ...item.options,
              ...(item.options.extraArgs === undefined
                ? {}
                : {extraArgs: [...item.options.extraArgs]}),
              ...(item.options.sections === undefined
                ? {}
                : {sections: [...item.options.sections]}),
            },
          }),
    })),
  }),
  label: 'failed store',
})

/** Read the history. A missing file is empty; a corrupt one is moved aside. */
export async function loadFailed(): Promise<FailedLoad> {
  return store.load()
}

/** Record one failure, newest first, replacing every row for the same url. */
export async function recordFailure(draft: FailureDraft): Promise<FailedFile> {
  const item = buildFailedItem(draft)
  return store.update(state => {
    state.items = [item, ...state.items.filter(existing => existing.url !== item.url)].slice(
      0,
      MAX_FAILED_ITEMS,
    )
    return state
  })
}

/** Forget a failure after the same link succeeds. */
export async function clearFailure(url: string): Promise<FailedFile> {
  const cleanUrl = sanitizeFailureUrl(url)
  return store.update(state => {
    state.items = state.items.filter(item => item.url !== cleanUrl)
    return state
  })
}

/** Replace the failed history from a validated backup. */
export async function replaceFailed(state: FailedFile): Promise<FailedFile> {
  const validated = parseFailedFile(state)
  return store.update(() => validated)
}

/** Turn the history into queue rows: the same retry through the same runner. */
export function failedToQueueItems(
  file: FailedFile,
  makeId: () => string = newQueueItemId,
): StoredQueueItem[] {
  return file.items.map(item => ({
    id: makeId(),
    url: item.url,
    ...(item.choice === undefined ? {} : {choice: item.choice}),
    ...(item.options === undefined ? {} : {options: item.options}),
    paused: false,
  }))
}

export const fileFailurePersistence: FailurePersistence = {
  load: loadFailed,
  record: async draft => {
    await recordFailure(draft)
  },
  clear: async url => {
    await clearFailure(url)
  },
}
