import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, test} from 'node:test'
import {
  buildFailedItem,
  clearFailure,
  emptyFailed,
  failedFilePath,
  failedToQueueItems,
  loadFailed,
  MAX_FAILED_ITEMS,
  recordFailure,
  sanitizeExtraArgs,
  sanitizeFailureText,
  sanitizeFailureUrl,
} from './failed.js'
import type {DownloadChoice} from './ytdlp.js'

let home: string
let previousHome: string | undefined

let previousAppData: string | undefined
let previousLocal: string | undefined

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'herlink-failed-'))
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

const videoChoice: DownloadChoice = {
  label: '1080p · mp4',
  kind: 'video',
  args: ['-f', 'bv*+ba/b'],
}

test('a missing failed file is the empty state, not an error', async () => {
  const loaded = await loadFailed()
  assert.deepEqual(loaded.state, emptyFailed())
  assert.equal(loaded.notice, undefined)
})

test('records, reloads and keeps the newest failure first', async () => {
  await recordFailure({url: 'https://example.com/a', reason: 'first', attempts: 1})
  await recordFailure({url: 'https://example.com/b', reason: 'second', attempts: 2})

  const loaded = await loadFailed()
  assert.equal(loaded.state.items.length, 2)
  assert.equal(loaded.state.items[0]?.url, 'https://example.com/b')
  assert.equal(loaded.state.items[0]?.attempts, 2)
  assert.equal(loaded.state.items[1]?.url, 'https://example.com/a')
})

test('the same url is one record, not a growing pile', async () => {
  await recordFailure({url: 'https://example.com/v', reason: 'first', attempts: 1, choice: videoChoice})
  await recordFailure({url: 'https://example.com/v', reason: 'again', attempts: 3, choice: videoChoice})

  const items = (await loadFailed()).state.items
  assert.equal(items.length, 1)
  assert.equal(items[0]?.reason, 'again')
  assert.equal(items[0]?.attempts, 3)
})

test('a later failure updates the row and its choice instead of adding a second', async () => {
  const mp3: DownloadChoice = {label: 'mp3', kind: 'audio', args: ['-x', '--audio-format', 'mp3']}
  await recordFailure({url: 'https://example.com/v', reason: 'no choice yet'})
  await recordFailure({url: 'https://example.com/v', reason: 'video', choice: videoChoice})
  await recordFailure({url: 'https://example.com/v', reason: 'audio', choice: mp3})

  const items = (await loadFailed()).state.items
  assert.equal(items.length, 1)
  assert.equal(items[0]?.reason, 'audio')
  assert.equal(items[0]?.choice?.kind, 'audio')
})

test('clear forgets every record for the url', async () => {
  await recordFailure({url: 'https://example.com/v', reason: 'video', choice: videoChoice})
  await recordFailure({url: 'https://example.com/other', reason: 'boom'})

  await clearFailure('https://example.com/v')
  const items = (await loadFailed()).state.items
  assert.equal(items.length, 1)
  assert.equal(items[0]?.url, 'https://example.com/other')
})

test('the history is capped and drops the oldest record', async () => {
  for (let index = 0; index < MAX_FAILED_ITEMS + 5; index++) {
    await recordFailure({url: `https://example.com/${index}`, reason: 'boom'})
  }
  const items = (await loadFailed()).state.items
  assert.equal(items.length, MAX_FAILED_ITEMS)
  assert.equal(items[0]?.url, `https://example.com/${MAX_FAILED_ITEMS + 4}`)
  assert.equal(items.at(-1)?.url, 'https://example.com/5')
})

test('a corrupt file is quarantined, reported once, and starts empty', async () => {
  const file = failedFilePath()
  await fs.mkdir(path.dirname(file), {recursive: true})
  await fs.writeFile(file, '{"schemaVersion": 1, "items": ')

  const first = await loadFailed()
  assert.deepEqual(first.state, emptyFailed())
  assert.equal(first.notice?.kind, 'quarantined')
  assert.match(first.notice?.path ?? '', /failed\.json\.corrupt-/)
  await assert.rejects(fs.stat(file), {code: 'ENOENT'})
  await fs.stat(first.notice!.path)

  const second = await loadFailed()
  assert.deepEqual(second.state, emptyFailed())
  assert.equal(second.notice, undefined)
})

test('an unreadable file is never overwritten by a merge', async () => {
  const file = failedFilePath()
  await fs.mkdir(file, {recursive: true})

  const loaded = await loadFailed()
  assert.equal(loaded.notice?.kind, 'unreadable')
  await assert.rejects(recordFailure({url: 'https://example.com/v', reason: 'boom'}), /failed store is unreadable/)
  await fs.stat(file)
})

test('sanitizes url, reason, log tail and cookie-shaped extra args', async () => {
  await recordFailure({
    url: 'https://example.com/v?token=sekret&id=7',
    title: '  A   title  ',
    reason: '403 Forbidden Authorization: Bearer sekret',
    logTail: ['Cookie: SID=sekret', 'plain line'],
    choice: videoChoice,
    options: {
      outDir: '/tmp/out',
      extraArgs: ['--cookies', 'SID=sekret', '--no-mtime'],
    },
  })

  const item = (await loadFailed()).state.items[0]!
  assert.equal(item.url, 'https://example.com/v?token=<redacted>&id=7')
  assert.equal(item.title, 'A title')
  assert.match(item.reason, /Bearer <redacted>/)
  assert.deepEqual(item.logTail, ['Cookie: <redacted>', 'plain line'])
  assert.deepEqual(item.options?.extraArgs, ['--cookies', '<redacted>', '--no-mtime'])
})

test('sanitizeFailureText collapses lines and sanitizeFailureUrl keeps the url shape', () => {
  assert.equal(sanitizeFailureText('  ERROR\n  token=abc  '), 'ERROR token=<redacted>')
  assert.equal(sanitizeFailureUrl('https://x/v?sig=abc&id=1'), 'https://x/v?sig=<redacted>&id=1')
  assert.deepEqual(sanitizeExtraArgs(['--password', 'hunter2', '--no-mtime']), [
    '--password',
    '<redacted>',
    '--no-mtime',
  ])
  assert.deepEqual(
    sanitizeExtraArgs(['--ap-mso=comcast', '--ap-username', 'u', '--proxy=http://u:p@h']),
    ['--ap-mso=<redacted>', '--ap-username', '<redacted>', '--proxy=<redacted>'],
  )
})

test('a draft with no reason gets a stable placeholder instead of an empty row', () => {
  const item = buildFailedItem({url: 'https://example.com/v', reason: '   '})
  assert.equal(item.reason, 'unknown')
  assert.equal(item.attempts, 1)
})

test('failedToQueueItems turns records into fresh queue rows', async () => {
  await recordFailure({url: 'https://example.com/v', reason: 'boom', choice: videoChoice, options: {outDir: '/tmp/out'}})
  const items = failedToQueueItems((await loadFailed()).state)
  assert.equal(items.length, 1)
  assert.match(items[0]!.id, /^q-/)
  assert.equal(items[0]!.url, 'https://example.com/v')
  assert.deepEqual(items[0]!.choice, videoChoice)
  assert.deepEqual(items[0]!.options, {outDir: '/tmp/out'})
  assert.equal(items[0]!.paused, false)
})

test('a failed cut keeps its sections and precise-cut choice on retry', async () => {
  await recordFailure({
    url: 'https://example.com/v',
    reason: 'boom',
    choice: videoChoice,
    options: {sections: ['*10-20'], preciseCut: true},
  })

  const items = failedToQueueItems((await loadFailed()).state)
  assert.deepEqual(items[0]!.options, {sections: ['*10-20'], preciseCut: true})
})
