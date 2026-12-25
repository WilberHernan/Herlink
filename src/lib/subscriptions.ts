import os from 'node:os'
import path from 'node:path'
import {createJsonStore, type JsonNotice} from './json-store.js'

/**
 * The watchlist: channels and playlists herlink keeps an eye on.
 *
 * One document, json-store rules like the failed history: atomic writes, a
 * lock file, corrupt files quarantined instead of trusted. Each row carries
 * the ids already seen — seeded when the watch is added and grown only by
 * downloads that actually finished — so `watch check` can tell what is new
 * without asking yt-dlp's archive format to be the memory. Seen lists are
 * capped: a channel with thousands of uploads would otherwise grow this file
 * without bound, and the newest ids are the ones that matter.
 */

export const SUBSCRIPTIONS_SCHEMA_VERSION = 1
export const MAX_SUBSCRIPTIONS = 100
export const MAX_SEEN_PER_WATCH = 5000

export type SubscriptionItem = {
  url: string
  title: string
  addedAt: string
  lastCheckAt?: string
  /** 9.3: what a downloading check fetches. Absent means best (video);
   * 'mp3' is the music-channel watch. Unknown values parse as absent. */
  format?: 'mp3' | 'best'
  seen: string[]
}

export type SubscriptionsFile = {
  schemaVersion: typeof SUBSCRIPTIONS_SCHEMA_VERSION
  items: SubscriptionItem[]
}

export type SubscriptionsNotice = JsonNotice
export type SubscriptionsLoad = {state: SubscriptionsFile; notice?: SubscriptionsNotice}

/** Resolved at call time: tests flip $HOME between cases. */
export function subscriptionsFilePath(): string {
  if (process.platform === 'win32') {
    const base = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming')
    return path.join(base, 'herlink', 'subscriptions.json')
  }
  return path.join(os.homedir(), '.config', 'herlink', 'subscriptions.json')
}

export function emptySubscriptions(): SubscriptionsFile {
  return {schemaVersion: SUBSCRIPTIONS_SCHEMA_VERSION, items: []}
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(entry => typeof entry === 'string')
}

/** Trim a seen list to the cap, keeping the front (newest ids arrive first). */
export function capSeen(seen: readonly string[]): string[] {
  return [...new Set(seen)].slice(0, MAX_SEEN_PER_WATCH)
}

function parseSubscriptionItem(value: unknown, where: string): SubscriptionItem {
  if (!isRecord(value)) throw new Error(`${where} must be an object`)
  if (typeof value.url !== 'string' || value.url.length === 0) {
    throw new Error(`${where}.url must be a non-empty string`)
  }
  if (typeof value.title !== 'string') throw new Error(`${where}.title must be a string`)
  if (typeof value.addedAt !== 'string' || value.addedAt.length === 0) {
    throw new Error(`${where}.addedAt must be a non-empty string`)
  }
  if (value.lastCheckAt !== undefined && typeof value.lastCheckAt !== 'string') {
    throw new Error(`${where}.lastCheckAt must be a string`)
  }
  if (!isStringArray(value.seen)) throw new Error(`${where}.seen must be an array of strings`)
  return {
    url: value.url,
    title: value.title,
    addedAt: value.addedAt,
    ...(value.format === 'mp3' || value.format === 'best' ? {format: value.format} : {}),
    ...(value.lastCheckAt === undefined ? {} : {lastCheckAt: value.lastCheckAt}),
    seen: capSeen(value.seen),
  }
}

/** Validate a whole document. Throws on anything that would not round-trip. */
export function parseSubscriptionsFile(value: unknown): SubscriptionsFile {
  if (!isRecord(value)) throw new Error('subscriptions.json must be an object')
  if (value.schemaVersion !== SUBSCRIPTIONS_SCHEMA_VERSION) {
    throw new Error(`unsupported schemaVersion ${String(value.schemaVersion)}`)
  }
  if (!Array.isArray(value.items)) throw new Error('items must be an array')
  return {
    schemaVersion: SUBSCRIPTIONS_SCHEMA_VERSION,
    items: value.items.map((entry, index) => parseSubscriptionItem(entry, `items[${index}]`)),
  }
}

const store = createJsonStore<SubscriptionsFile>({
  file: subscriptionsFilePath,
  empty: emptySubscriptions,
  parse: parseSubscriptionsFile,
  clone: state => ({
    schemaVersion: SUBSCRIPTIONS_SCHEMA_VERSION,
    items: state.items.map(item => ({...item, seen: [...item.seen]})),
  }),
  label: 'subscriptions store',
})

/** Read the watchlist. A missing file is empty; a corrupt one is moved aside. */
export async function loadSubscriptions(): Promise<SubscriptionsLoad> {
  return store.load()
}

/** Add a watch, or replace the row for the same url. Returns the stored row. */
export async function addSubscription(item: SubscriptionItem): Promise<SubscriptionItem> {
  const clean: SubscriptionItem = {...item, seen: capSeen(item.seen)}
  await store.update(state => {
    state.items = [clean, ...state.items.filter(existing => existing.url !== clean.url)].slice(
      0,
      MAX_SUBSCRIPTIONS,
    )
    return state
  })
  return clean
}

/** Remove a watch by exact url. Returns true when a row was there. */
export async function removeSubscription(url: string): Promise<boolean> {
  let found = false
  await store.update(state => {
    found = state.items.some(item => item.url === url)
    state.items = state.items.filter(item => item.url !== url)
    return state
  })
  return found
}

/**
 * Record a check: stamp lastCheckAt and merge ids into the seen list.
 * Callers pass only ids they mean to remember — a downloaded success, or the
 * seed at add time — never merely-reported news.
 */
export async function recordSeen(url: string, ids: readonly string[], at: string): Promise<void> {
  if (ids.length === 0) {
    await store.update(state => {
      const row = state.items.find(item => item.url === url)
      if (row) row.lastCheckAt = at
      return state
    })
    return
  }
  await store.update(state => {
    const row = state.items.find(item => item.url === url)
    if (row) {
      row.lastCheckAt = at
      row.seen = capSeen([...ids, ...row.seen])
    }
    return state
  })
}

/** Replace the watchlist from a validated backup. */
export async function replaceSubscriptions(state: SubscriptionsFile): Promise<SubscriptionsFile> {
  const validated = parseSubscriptionsFile(state)
  return store.update(() => validated)
}
