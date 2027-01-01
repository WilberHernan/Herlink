import {randomUUID} from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import {createJsonStore, type JsonNotice} from './json-store.js'
import type {DownloadChoice} from './ytdlp.js'

/**
 * The durable queue.
 *
 * The in-memory queue is the UI model: it owns ids the screen paints and the
 * promises the picker resolves. This file owns the part that has to survive a
 * `kill -9`: which items were still waiting, which format each one had already
 * chosen, and whether the run was paused. A stored item is deliberately small —
 * the choice and the options in force, never the probed `VideoInfo` (formats
 * change, and replaying a stale format list would be worse than re-probing).
 *
 * Writes are serialized in-process and guarded by a lock file across
 * processes. Each write re-reads the file inside the lock and applies a
 * mutator, so an item added by another writer is merged instead of truncated
 * by a stale copy. The temp-file + rename is what keeps a crash from leaving
 * half a JSON document.
 */

export const QUEUE_SCHEMA_VERSION = 1

export type StoredQueueOptions = {
  outDir?: string
  filenameTemplate?: string
  extraArgs?: string[]
  /** 3.4: cut specs travel with the item so a retry keeps the same window. */
  sections?: string[]
  preciseCut?: boolean
}

export type StoredQueueItem = {
  id: string
  url: string
  playlistIndex?: number
  choice?: DownloadChoice
  options?: StoredQueueOptions
  paused: boolean
}

export type QueueFile = {
  schemaVersion: typeof QUEUE_SCHEMA_VERSION
  held: boolean
  items: StoredQueueItem[]
  /** 9.7: a background finish the user has not acknowledged yet. Counts only,
   * never copy: the line is re-rendered in the current locale on return. */
  pendingNotice?: {files: number; errors: number}
}

export type QueueNotice = JsonNotice
export type QueueLoad = {state: QueueFile; notice?: QueueNotice}

export type QueueItemPatch = Partial<Pick<StoredQueueItem, 'choice' | 'paused'>>

/** Resolved at call time: tests flip $HOME between cases. */
export function queueFilePath(): string {
  if (process.platform === 'win32') {
    const base = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming')
  return path.join(base, 'herlink', 'queue.json')
  }
  return path.join(os.homedir(), '.config', 'herlink', 'queue.json')
}

/** A durable id. The queue's `item-N` is per-process and would collide on resume. */
export function newQueueItemId(): string {
  return `q-${randomUUID()}`
}

export function emptyQueue(): QueueFile {
  return {schemaVersion: QUEUE_SCHEMA_VERSION, held: false, items: []}
}

function assertPendingNotice(value: unknown): {files: number; errors: number} | undefined {
  if (!isRecord(value)) return undefined
  const {files, errors} = value
  if (
    typeof files !== 'number' || !Number.isInteger(files) || files < 0 ||
    typeof errors !== 'number' || !Number.isInteger(errors) || errors < 0
  ) {
    return undefined
  }
  return {files, errors}
}

/**
 * Append work that is not already waiting. `herlink retry` loads a failed link
 * into the durable queue; a link already in the file is already going to run,
 * and queueing it twice would download it twice.
 */
export function appendMissingUrls(
  state: QueueFile,
  incoming: readonly StoredQueueItem[],
): QueueFile {
  const seen = new Set(state.items.map(item => item.url))
  const items = [...state.items]
  for (const item of incoming) {
    if (seen.has(item.url)) continue
    seen.add(item.url)
    items.push(item)
  }
  return items.length === state.items.length ? state : {...state, items}
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(entry => typeof entry === 'string')
}

function assertChoice(value: unknown, where: string): DownloadChoice {
  if (!isRecord(value)) throw new Error(`${where} must be an object`)
  if (typeof value.label !== 'string' || value.label.length === 0) {
    throw new Error(`${where}.label must be a non-empty string`)
  }
  if (value.kind !== 'video' && value.kind !== 'audio') {
    throw new Error(`${where}.kind must be "video" or "audio"`)
  }
  if (!isStringArray(value.args)) throw new Error(`${where}.args must be an array of strings`)
  if (value.playlist !== undefined && typeof value.playlist !== 'boolean') {
    throw new Error(`${where}.playlist must be a boolean`)
  }
  return {
    label: value.label,
    kind: value.kind,
    args: [...value.args],
    ...(value.playlist === undefined ? {} : {playlist: value.playlist}),
  }
}

function assertOptions(value: unknown, where: string): StoredQueueOptions {
  if (!isRecord(value)) throw new Error(`${where} must be an object`)
  const options: StoredQueueOptions = {}
  if (value.outDir !== undefined) {
    if (typeof value.outDir !== 'string') throw new Error(`${where}.outDir must be a string`)
    options.outDir = value.outDir
  }
  if (value.filenameTemplate !== undefined) {
    if (typeof value.filenameTemplate !== 'string') {
      throw new Error(`${where}.filenameTemplate must be a string`)
    }
    options.filenameTemplate = value.filenameTemplate
  }
  if (value.extraArgs !== undefined) {
    if (!isStringArray(value.extraArgs)) throw new Error(`${where}.extraArgs must be an array of strings`)
    options.extraArgs = [...value.extraArgs]
  }
  if (value.sections !== undefined) {
    if (!isStringArray(value.sections)) throw new Error(`${where}.sections must be an array of strings`)
    options.sections = [...value.sections]
  }
  if (value.preciseCut !== undefined) {
    if (typeof value.preciseCut !== 'boolean') throw new Error(`${where}.preciseCut must be a boolean`)
    options.preciseCut = value.preciseCut
  }
  return options
}

function assertItem(value: unknown, where: string): StoredQueueItem {
  if (!isRecord(value)) throw new Error(`${where} must be an object`)
  if (typeof value.id !== 'string' || value.id.length === 0) {
    throw new Error(`${where}.id must be a non-empty string`)
  }
  if (typeof value.url !== 'string' || value.url.length === 0) {
    throw new Error(`${where}.url must be a non-empty string`)
  }
  const item: StoredQueueItem = {id: value.id, url: value.url, paused: false}
  if (value.playlistIndex !== undefined) {
    if (
      typeof value.playlistIndex !== 'number' ||
      !Number.isInteger(value.playlistIndex) ||
      value.playlistIndex < 1
    ) {
      throw new Error(`${where}.playlistIndex must be a positive integer`)
    }
    item.playlistIndex = value.playlistIndex
  }
  if (value.choice !== undefined) item.choice = assertChoice(value.choice, `${where}.choice`)
  if (value.options !== undefined) item.options = assertOptions(value.options, `${where}.options`)
  if (value.paused !== undefined) {
    if (typeof value.paused !== 'boolean') throw new Error(`${where}.paused must be a boolean`)
    item.paused = value.paused
  }
  return item
}

/** Validate a whole document. Throws on anything that would not round-trip. */
export function parseQueueFile(value: unknown): QueueFile {
  if (!isRecord(value)) throw new Error('queue.json must be an object')
  if (value.schemaVersion !== QUEUE_SCHEMA_VERSION) {
    throw new Error(`unsupported schemaVersion ${String(value.schemaVersion)}`)
  }
  if (typeof value.held !== 'boolean') throw new Error('held must be a boolean')
  if (!Array.isArray(value.items)) throw new Error('items must be an array')
  const seen = new Set<string>()
  const items = value.items.map((entry, index) => {
    const item = assertItem(entry, `items[${index}]`)
    if (seen.has(item.id)) throw new Error(`duplicate item id ${item.id}`)
    seen.add(item.id)
    return item
  })
  const pendingNotice = assertPendingNotice(value.pendingNotice)
  return {
    schemaVersion: QUEUE_SCHEMA_VERSION,
    held: value.held,
    items,
    ...(pendingNotice ? {pendingNotice} : {}),
  }
}

/** Validate a format choice from any stored document. */
export function parseDownloadChoice(value: unknown): DownloadChoice {
  return assertChoice(value, 'choice')
}

/** Validate per-item download options from any stored document. */
export function parseStoredQueueOptions(value: unknown): StoredQueueOptions {
  return assertOptions(value, 'options')
}

const store = createJsonStore<QueueFile>({
  file: queueFilePath,
  empty: emptyQueue,
  parse: parseQueueFile,
  clone: state => ({
    schemaVersion: QUEUE_SCHEMA_VERSION,
    held: state.held,
    items: state.items.map(item => ({...item})),
    ...(state.pendingNotice ? {pendingNotice: {...state.pendingNotice}} : {}),
  }),
  label: 'queue store',
})



/** Read the queue. A missing file is empty; a corrupt one is moved aside. */
export async function loadQueue(): Promise<QueueLoad> {
  return store.load()
}

/**
 * Read-modify-write under the lock. The mutator receives a fresh copy of what
 * is on disk now, so concurrent additions are merged instead of overwritten.
 */
export async function updateQueue(mutate: (state: QueueFile) => QueueFile | void): Promise<QueueFile> {
  return store.update(mutate)
}

/** Add or replace one item. Resuming an existing item is the same operation. */
export async function addQueueItem(item: StoredQueueItem): Promise<QueueFile> {
  const validated = assertItem(item, 'item')
  return updateQueue(state => {
    const index = state.items.findIndex(entry => entry.id === validated.id)
    if (index >= 0) state.items[index] = validated
    else state.items.push(validated)
  })
}

export async function patchQueueItem(id: string, patch: QueueItemPatch): Promise<QueueFile> {
  return updateQueue(state => {
    const item = state.items.find(entry => entry.id === id)
    if (!item) return
    if (patch.choice !== undefined) item.choice = assertChoice(patch.choice, 'choice')
    if (patch.paused !== undefined) item.paused = patch.paused
  })
}

export async function removeQueueItem(id: string): Promise<QueueFile> {
  return updateQueue(state => {
    state.items = state.items.filter(entry => entry.id !== id)
  })
}

export async function setQueueHeld(held: boolean): Promise<QueueFile> {
  return updateQueue(state => {
    state.held = held
  })
}

/** Forget the queue entirely (the user chose to discard it). */
export async function clearQueue(): Promise<void> {
  await store.clear()
}

/** Replace the durable queue from a validated backup. */
export async function replaceQueue(state: QueueFile): Promise<QueueFile> {
  const validated = parseQueueFile(state)
  return updateQueue(() => validated)
}

/**
 * The seam the app writes through. Tests (and any path that must not touch the
 * disk) omit it; the CLI passes `fileQueuePersistence` once.
 */
/** Save (or clear, with undefined) the unacknowledged background-finish
 * counts. A junk value in the file reads as absent, never as a corrupt queue. */
export async function setPendingNotice(
  notice: {files: number; errors: number} | undefined,
): Promise<QueueFile> {
  return updateQueue(state => {
    if (notice === undefined) delete state.pendingNotice
    else state.pendingNotice = {...notice}
  })
}

export type QueuePersistence = {
  add: (item: StoredQueueItem) => Promise<void>
  patch: (id: string, patch: QueueItemPatch) => Promise<void>
  remove: (id: string) => Promise<void>
  setHeld: (held: boolean) => Promise<void>
  setPendingNotice: (notice: {files: number; errors: number} | undefined) => Promise<void>
  clear: () => Promise<void>
}

export const fileQueuePersistence: QueuePersistence = {
  add: async item => {
    await addQueueItem(item)
  },
  patch: async (id, patch) => {
    await patchQueueItem(id, patch)
  },
  remove: async id => {
    await removeQueueItem(id)
  },
  setHeld: async held => {
    await setQueueHeld(held)
  },
  setPendingNotice: async notice => {
    await setPendingNotice(notice)
  },
  clear: async () => {
    await clearQueue()
  },
}
