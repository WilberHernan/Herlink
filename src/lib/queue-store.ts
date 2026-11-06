import {randomUUID} from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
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
}

export type QueueNotice = {kind: 'quarantined' | 'unreadable'; path: string}
export type QueueLoad = {state: QueueFile; notice?: QueueNotice}

export type QueueItemPatch = Partial<Pick<StoredQueueItem, 'choice' | 'paused'>>

const LOCK_RETRY_MS = 20
const LOCK_TIMEOUT_MS = 4_000
const LOCK_STALE_MS = 2_000

/** Resolved at call time: tests flip $HOME between cases. */
export function queueFilePath(): string {
  return path.join(os.homedir(), '.config', 'herlink', 'queue.json')
}

/** A durable id. The queue's `item-N` is per-process and would collide on resume. */
export function newQueueItemId(): string {
  return `q-${randomUUID()}`
}

export function emptyQueue(): QueueFile {
  return {schemaVersion: QUEUE_SCHEMA_VERSION, held: false, items: []}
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
  return {schemaVersion: QUEUE_SCHEMA_VERSION, held: value.held, items}
}

async function writeAtomic(file: string, state: QueueFile): Promise<void> {
  const body = `${JSON.stringify(state, null, 2)}\n`
  const tmp = `${file}.${process.pid}-${Math.random().toString(16).slice(2)}.tmp`
  await fs.mkdir(path.dirname(file), {recursive: true})
  try {
    const handle = await fs.open(tmp, 'w')
    try {
      await handle.writeFile(body, 'utf8')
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

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/** One lock per queue file; a stale lock is removed after LOCK_STALE_MS. */
async function withLock<T>(file: string, run: () => Promise<T>): Promise<T> {
  const lock = `${file}.lock`
  await fs.mkdir(path.dirname(file), {recursive: true})
  const started = Date.now()
  let handle: Awaited<ReturnType<typeof fs.open>>
  for (;;) {
    try {
      handle = await fs.open(lock, 'wx')
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      try {
        const stat = await fs.stat(lock)
        if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
          await fs.rm(lock, {force: true})
          continue
        }
      } catch {
        continue
      }
      if (Date.now() - started > LOCK_TIMEOUT_MS) throw new Error('queue store is busy')
      await delay(LOCK_RETRY_MS)
    }
  }
  try {
    return await run()
  } finally {
    await handle.close()
    await fs.rm(lock, {force: true}).catch(() => {})
  }
}

// Same-process writers queue behind this; the lock covers other processes.
let tail: Promise<unknown> = Promise.resolve()

function serialize<T>(task: () => Promise<T>): Promise<T> {
  const next = tail.then(task, task)
  tail = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

async function quarantine(file: string): Promise<QueueNotice> {
  const target = `${file}.corrupt-${Date.now()}`
  try {
    await fs.rename(file, target)
    return {kind: 'quarantined', path: target}
  } catch {
    return {kind: 'unreadable', path: file}
  }
}

async function readState(file: string): Promise<QueueLoad> {
  let raw: string
  try {
    raw = await fs.readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {state: emptyQueue()}
    return {state: emptyQueue(), notice: {kind: 'unreadable', path: file}}
  }
  try {
    return {state: parseQueueFile(JSON.parse(raw))}
  } catch {
    return {state: emptyQueue(), notice: await quarantine(file)}
  }
}

/** Read the queue. A missing file is empty; a corrupt one is moved aside. */
export async function loadQueue(): Promise<QueueLoad> {
  return readState(queueFilePath())
}

/**
 * Read-modify-write under the lock. The mutator receives a fresh copy of what
 * is on disk now, so concurrent additions are merged instead of overwritten.
 */
export async function updateQueue(mutate: (state: QueueFile) => QueueFile | void): Promise<QueueFile> {
  const file = queueFilePath()
  return serialize(() =>
    withLock(file, async () => {
      const loaded = await readState(file)
      // A file we could not read cannot be merged: writing an empty draft over
      // it would delete a queue we never saw. Refuse, leave the original
      // untouched, and let the caller surface the save failure. A corrupt file
      // is different — readState already quarantined it, so the empty state is
      // the truth.
      if (loaded.notice?.kind === 'unreadable') throw new Error('queue store is unreadable')
      const draft: QueueFile = {
        schemaVersion: QUEUE_SCHEMA_VERSION,
        held: loaded.state.held,
        items: loaded.state.items.map(item => ({...item})),
      }
      const result = mutate(draft) ?? draft
      const validated = parseQueueFile(result)
      await writeAtomic(file, validated)
      return validated
    }),
  )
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
  const file = queueFilePath()
  await serialize(() =>
    withLock(file, async () => {
      await fs.rm(file, {force: true})
    }),
  )
}

/**
 * The seam the app writes through. Tests (and any path that must not touch the
 * disk) omit it; the CLI passes `fileQueuePersistence` once.
 */
export type QueuePersistence = {
  add: (item: StoredQueueItem) => Promise<void>
  patch: (id: string, patch: QueueItemPatch) => Promise<void>
  remove: (id: string) => Promise<void>
  setHeld: (held: boolean) => Promise<void>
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
  clear: async () => {
    await clearQueue()
  },
}
