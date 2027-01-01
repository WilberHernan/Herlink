import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, test} from 'node:test'
import {
  addQueueItem,
  appendMissingUrls,
  clearQueue,
  emptyQueue,
  loadQueue,
  newQueueItemId,
  patchQueueItem,
  queueFilePath,
  removeQueueItem,
  parseQueueFile,
  setPendingNotice,
  setQueueHeld,
  updateQueue,
  type StoredQueueItem,
} from './queue-store.js'

let home: string
let previousHome: string | undefined

let previousAppData: string | undefined
let previousLocal: string | undefined

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'herlink-queue-'))
  previousHome = process.env.HOME
  previousAppData = process.env.APPDATA
  previousLocal = process.env.LOCALAPPDATA
  process.env.HOME = home
  if (process.platform === 'win32') {
    process.env.APPDATA = path.join(home, 'AppData', 'Roaming')
    process.env.LOCALAPPDATA = path.join(home, 'AppData', 'Local')
  }
})

afterEach(async () => {
  if (previousHome === undefined) delete process.env.HOME
  else process.env.HOME = previousHome
  if (previousAppData === undefined) delete process.env.APPDATA
  else process.env.APPDATA = previousAppData
  if (previousLocal === undefined) delete process.env.LOCALAPPDATA
  else process.env.LOCALAPPDATA = previousLocal
  await fs.rm(home, {recursive: true, force: true})
})

test('appendMissingUrls adds only links the queue does not already hold', () => {
  const waiting = item({url: 'https://example.com/waiting'})
  const next = appendMissingUrls(
    {...emptyQueue(), items: [waiting]},
    [
      item({url: 'https://example.com/waiting'}),
      item({url: 'https://example.com/failed'}),
      item({url: 'https://example.com/failed'}),
    ],
  )
  assert.deepEqual(
    next.items.map(entry => entry.url),
    ['https://example.com/waiting', 'https://example.com/failed'],
  )
})

function item(overrides: Partial<StoredQueueItem> = {}): StoredQueueItem {
  return {
    id: newQueueItemId(),
    url: 'https://example.com/v',
    paused: false,
    choice: {label: '1080p · mp4', kind: 'video', args: ['-f', 'bv*+ba/b']},
    options: {outDir: '/tmp/Downloads', filenameTemplate: '%(title)s.%(ext)s', extraArgs: ['--no-mtime']},
    ...overrides,
  }
}

test('a missing queue file is the empty state, not an error', async () => {
  const loaded = await loadQueue()
  assert.deepEqual(loaded.state, emptyQueue())
  assert.equal(loaded.notice, undefined)
})

test('round-trips items, choices, options and paused through the file', async () => {
  const first = item()
  const second = item({url: 'https://example.com/a', playlistIndex: 7, paused: true})
  await addQueueItem(first)
  await addQueueItem(second)

  const loaded = await loadQueue()
  assert.deepEqual(loaded.state.items, [first, second])
  assert.equal(loaded.state.held, false)
})

test('cut options survive the queue file so a retry keeps the same window', async () => {
  const first = item({
    options: {
      outDir: '/tmp/Downloads',
      sections: ['*1:10-2:20', 'intro'],
      preciseCut: true,
    },
  })
  await addQueueItem(first)

  const loaded = await loadQueue()
  assert.deepEqual(loaded.state.items[0]!.options, first.options)
})

test('a corrupt file is quarantined, reported once, and the queue starts empty', async () => {
  const file = queueFilePath()
  await fs.mkdir(path.dirname(file), {recursive: true})
  await fs.writeFile(file, '{"schemaVersion": 1, "items": ')

  const first = await loadQueue()
  assert.deepEqual(first.state, emptyQueue())
  assert.equal(first.notice?.kind, 'quarantined')
  assert.match(first.notice?.path ?? '', /queue\.json\.corrupt-/)
  await assert.rejects(fs.stat(file), {code: 'ENOENT'})
  await fs.stat(first.notice!.path)

  const second = await loadQueue()
  assert.deepEqual(second.state, emptyQueue())
  assert.equal(second.notice, undefined)
})

test('an unreadable queue file is never overwritten by a merge', {skip: process.platform === 'win32' ? 'POSIX permission bits (chmod 0o000)' : false}, async () => {
  // A read failure is not corruption: the file may be intact and the process
  // may simply lack permission. Merging requires a read, so without one the
  // store must refuse instead of writing an empty queue over data it never saw.
  const file = queueFilePath()
  await fs.mkdir(path.dirname(file), {recursive: true})
  const original = '{"schemaVersion":1,"held":false,"items":[]}'
  await fs.writeFile(file, original)
  await fs.chmod(file, 0o000)
  // root bypasses the permission check; the CI account does not
  if (process.getuid?.() === 0) {
    await fs.chmod(file, 0o600)
    return
  }
  try {
    const loaded = await loadQueue()
    assert.equal(loaded.notice?.kind, 'unreadable')
    await assert.rejects(addQueueItem(item()), /unreadable/)
  } finally {
    await fs.chmod(file, 0o600)
  }
  assert.equal(await fs.readFile(file, 'utf8'), original)
})

test('an unknown schemaVersion is quarantined instead of guessed', async () => {
  const file = queueFilePath()
  await fs.mkdir(path.dirname(file), {recursive: true})
  await fs.writeFile(file, JSON.stringify({schemaVersion: 2, held: false, items: []}))

  const loaded = await loadQueue()
  assert.equal(loaded.notice?.kind, 'quarantined')
  assert.deepEqual(loaded.state, emptyQueue())
})

test('a duplicate id invalidates the document instead of silently dropping a row', async () => {
  const file = queueFilePath()
  await fs.mkdir(path.dirname(file), {recursive: true})
  const duplicate = item({id: 'q-same'})
  await fs.writeFile(
    file,
    JSON.stringify({schemaVersion: 1, held: false, items: [duplicate, duplicate]}),
  )

  const loaded = await loadQueue()
  assert.equal(loaded.notice?.kind, 'quarantined')
})

test('a paused item stays paused, and the paused flag alone survives a reload', async () => {
  const paused = item({paused: true})
  await addQueueItem(paused)
  await patchQueueItem(paused.id, {paused: true})

  const loaded = await loadQueue()
  assert.equal(loaded.state.items[0].paused, true)
  assert.equal(loaded.state.items[0].id, paused.id)
})

test('patching a choice keeps the original options and url', async () => {
  const stored = item()
  await addQueueItem(stored)
  const choice = {label: 'Audio · mp3', kind: 'audio' as const, args: ['-x', '--audio-format', 'mp3']}
  await patchQueueItem(stored.id, {choice})

  const loaded = await loadQueue()
  assert.deepEqual(loaded.state.items[0].choice, choice)
  assert.deepEqual(loaded.state.items[0].options, stored.options)
})

test('concurrent writers merge instead of dropping each other', async () => {
  const items = Array.from({length: 24}, (_, index) =>
    item({id: `q-concurrent-${index}`, url: `https://example.com/${index}`}),
  )
  await Promise.all(items.map(entry => addQueueItem(entry)))

  const loaded = await loadQueue()
  assert.equal(loaded.state.items.length, items.length)
  assert.deepEqual(
    loaded.state.items.map(entry => entry.id).sort(),
    items.map(entry => entry.id).sort(),
  )
})

test('writes leave no temp files behind', async () => {
  await Promise.all(
    Array.from({length: 6}, (_, index) => addQueueItem(item({id: `q-tmp-${index}`}))),
  )
  const entries = await fs.readdir(path.dirname(queueFilePath()))
  assert.equal(entries.filter(name => name.endsWith('.tmp')).length, 0)
  assert.equal(entries.filter(name => name.endsWith('.lock')).length, 0)
})

test('held and removal persist, and clear deletes the file', async () => {
  const first = item({id: 'q-first'})
  const second = item({id: 'q-second'})
  await addQueueItem(first)
  await addQueueItem(second)
  await setQueueHeld(true)
  await removeQueueItem(first.id)

  let loaded = await loadQueue()
  assert.equal(loaded.state.held, true)
  assert.deepEqual(loaded.state.items.map(entry => entry.id), [second.id])

  await clearQueue()
  loaded = await loadQueue()
  assert.deepEqual(loaded.state, emptyQueue())
})

test('writing drops unknown fields and fills a missing paused with false', async () => {
  const file = queueFilePath()
  await fs.mkdir(path.dirname(file), {recursive: true})
  await fs.writeFile(
    file,
    JSON.stringify({
      schemaVersion: 1,
      held: false,
      extra: 'ignored',
      items: [
        {
          id: 'q-legacy',
          url: 'https://example.com/legacy',
          paused: undefined,
          somethingElse: true,
        },
      ],
    }),
  )

  const loaded = await loadQueue()
  assert.equal(loaded.state.items[0].paused, false)
  await updateQueue(state => {
    state.held = true
  })
  const raw = JSON.parse(await fs.readFile(file, 'utf8'))
  assert.equal('extra' in raw, false)
  assert.deepEqual(raw.items[0], {id: 'q-legacy', url: 'https://example.com/legacy', paused: false})
})

test('queueFilePath follows the current HOME', () => {
  const expected = process.platform === 'win32'
    ? path.join(process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), 'herlink', 'queue.json')
    : path.join(home, '.config', 'herlink', 'queue.json')
  assert.equal(queueFilePath(), expected)
})


test('pendingNotice round-trips through the file and clears on disk (9.7)', async () => {
  await setPendingNotice({files: 2, errors: 1})
  let loaded = await loadQueue()
  assert.deepEqual(loaded.state.pendingNotice, {files: 2, errors: 1})
  await setPendingNotice(undefined)
  loaded = await loadQueue()
  assert.equal(loaded.state.pendingNotice, undefined, 'cleared means cleared on disk')
})

test('parseQueueFile tolerates junk pendingNotice values instead of failing the load (9.7)', () => {
  const base = {schemaVersion: 1, held: false, items: []}
  for (const junk of ['nope', 3, {files: 'x', errors: 0}, {files: -1, errors: 0}, {files: 1.5, errors: 0}, {errors: 2}]) {
    const parsed = parseQueueFile({...base, pendingNotice: junk})
    assert.equal(parsed.pendingNotice, undefined, `junk ${JSON.stringify(junk)} reads as absent`)
  }
  assert.deepEqual(
    parseQueueFile({...base, pendingNotice: {files: 0, errors: 3}}).pendingNotice,
    {files: 0, errors: 3},
  )
})
