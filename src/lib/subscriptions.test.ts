import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, test} from 'node:test'
import {
  MAX_SEEN_PER_WATCH,
  addSubscription,
  capSeen,
  loadSubscriptions,
  parseSubscriptionsFile,
  recordSeen,
  removeSubscription,
  type SubscriptionItem,
} from './subscriptions.js'

let home = ''
let prevHome: string | undefined
let prevAppData: string | undefined

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'herlink-subs-'))
  prevHome = process.env.HOME
  prevAppData = process.env.APPDATA
  process.env.HOME = home
  if (process.platform === 'win32') process.env.APPDATA = path.join(home, 'AppData', 'Roaming')
})

afterEach(async () => {
  if (prevHome === undefined) delete process.env.HOME
  else process.env.HOME = prevHome
  if (prevAppData === undefined) delete process.env.APPDATA
  else process.env.APPDATA = prevAppData
  await fs.rm(home, {recursive: true, force: true})
})

const item = (over: Partial<SubscriptionItem> = {}): SubscriptionItem => ({
  url: 'https://example.com/@canal',
  title: 'Canal',
  addedAt: '2026-12-21T00:00:00.000Z',
  seen: ['a', 'b'],
  ...over,
})

test('loadSubscriptions: a missing file is an empty watchlist', async () => {
  const loaded = await loadSubscriptions()
  assert.deepEqual(loaded.state.items, [])
  assert.equal(loaded.notice, undefined)
})

test('addSubscription round-trips and replaces by url', async () => {
  await addSubscription(item())
  await addSubscription(item({title: 'Canal renombrado', seen: ['c']}))
  const loaded = await loadSubscriptions()
  assert.equal(loaded.state.items.length, 1)
  assert.equal(loaded.state.items[0]?.title, 'Canal renombrado')
  assert.deepEqual(loaded.state.items[0]?.seen, ['c'])
})

test('removeSubscription reports whether the row was there', async () => {
  await addSubscription(item())
  assert.equal(await removeSubscription('https://example.com/@canal'), true)
  assert.equal(await removeSubscription('https://example.com/@canal'), false)
  assert.deepEqual((await loadSubscriptions()).state.items, [])
})

test('recordSeen merges ids, stamps the check, and never duplicates', async () => {
  await addSubscription(item())
  await recordSeen(item().url, ['b', 'c'], '2026-12-21T01:00:00.000Z')
  const loaded = await loadSubscriptions()
  assert.deepEqual(loaded.state.items[0]?.seen, ['b', 'c', 'a'])
  assert.equal(loaded.state.items[0]?.lastCheckAt, '2026-12-21T01:00:00.000Z')
})

test('capSeen keeps the front of the list and drops duplicates', () => {
  const many = Array.from({length: MAX_SEEN_PER_WATCH + 5}, (_, i) => `id-${i}`)
  const capped = capSeen([...many, 'id-0'])
  assert.equal(capped.length, MAX_SEEN_PER_WATCH)
  assert.equal(capped[0], 'id-0')
  assert.equal(capped.at(-1), `id-${MAX_SEEN_PER_WATCH - 1}`)
})

test('parseSubscriptionsFile rejects documents that would not round-trip', () => {
  assert.throws(() => parseSubscriptionsFile({schemaVersion: 99, items: []}), /schemaVersion/)
  assert.throws(() => parseSubscriptionsFile({schemaVersion: 1, items: 'nope'}), /items/)
  assert.throws(
    () => parseSubscriptionsFile({schemaVersion: 1, items: [{url: 'u', title: 't', addedAt: 'a', seen: 'nope'}]}),
    /seen/,
  )
  assert.throws(
    () => parseSubscriptionsFile({schemaVersion: 1, items: [{title: 't', addedAt: 'a', seen: []}]}),
    /url/,
  )
})

test('parseSubscriptionsFile keeps a known format and drops junk instead of failing (9.3)', () => {
  const base = {url: 'u', title: 't', addedAt: 'a', seen: []}
  const mp3 = parseSubscriptionsFile({schemaVersion: 1, items: [{...base, format: 'mp3'}]})
  assert.equal(mp3.items[0]?.format, 'mp3')
  const junk = parseSubscriptionsFile({schemaVersion: 1, items: [{...base, format: 'wav'}]})
  assert.equal(junk.items[0]?.format, undefined, 'an unknown format reads as the best default')
  const absent = parseSubscriptionsFile({schemaVersion: 1, items: [base]})
  assert.equal(absent.items[0]?.format, undefined, 'pre-9.3 rows keep parsing unchanged')
})
