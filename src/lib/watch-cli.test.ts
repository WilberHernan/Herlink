import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {mock, afterEach, beforeEach, test} from 'node:test'
import {loadSubscriptions} from './subscriptions.js'
import {freshWatchEntries, runWatchCommand} from './watch-cli.js'
import type {PlaylistEntryInfo, probePlaylistEntries} from './ytdlp.js'

let home = ''
let prevHome: string | undefined
let prevAppData: string | undefined
let logs: string[] = []
let logMock: ReturnType<typeof mock.method> | undefined
let errMock: ReturnType<typeof mock.method> | undefined

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'herlink-watch-'))
  prevHome = process.env.HOME
  prevAppData = process.env.APPDATA
  process.env.HOME = home
  if (process.platform === 'win32') process.env.APPDATA = path.join(home, 'AppData', 'Roaming')
  logs = []
  logMock = mock.method(console, 'log', (...args: unknown[]) => {
    logs.push(args.map(String).join(' '))
  })
  errMock = mock.method(console, 'error', () => {})
})

afterEach(async () => {
  logMock?.mock.restore()
  errMock?.mock.restore()
  if (prevHome === undefined) delete process.env.HOME
  else process.env.HOME = prevHome
  if (prevAppData === undefined) delete process.env.APPDATA
  else process.env.APPDATA = prevAppData
  await fs.rm(home, {recursive: true, force: true})
})

const entry = (id: string): PlaylistEntryInfo => ({id, title: `Video ${id}`, url: `https://example.com/${id}`})

test('freshWatchEntries returns only what the seen set does not know', () => {
  assert.deepEqual(freshWatchEntries([entry('a'), entry('b'), entry('c')], ['b']).map(e => e.id), ['a', 'c'])
  assert.deepEqual(freshWatchEntries([entry('a')], ['a']), [])
})

test('add seeds the current list as seen; a report-only check marks nothing', async () => {
  let listing: PlaylistEntryInfo[] = [entry('a'), entry('b')]
  const probeEntries: typeof probePlaylistEntries = async () => ({
    title: 'Canal',
    entries: listing,
  })
  const deps = {ytdlp: 'yt-dlp', probeEntries}

  assert.equal(await runWatchCommand(['add', 'https://example.com/@canal'], 'es', deps), 0)
  let loaded = await loadSubscriptions()
  assert.deepEqual(loaded.state.items[0]?.seen, ['a', 'b'], 'add seeds what is already there')

  listing = [entry('c'), entry('a'), entry('b')]
  assert.equal(await runWatchCommand(['check'], 'es', deps), 0)
  assert.ok(logs.some(line => line.includes('+1 nuevos en Canal')), `report must name the news: ${logs.join(' | ')}`)
  loaded = await loadSubscriptions()
  assert.deepEqual(loaded.state.items[0]?.seen, ['a', 'b'], 'reporting never marks seen')
  assert.ok(loaded.state.items[0]?.lastCheckAt, 'but the check itself is stamped')
})

test('check --download marks only finished downloads as seen', async () => {
  const listing = [entry('a'), entry('b')]
  const probeEntries: typeof probePlaylistEntries = async () => ({title: 'Canal', entries: listing})
  const downloaded: string[] = []
  const deps = {
    ytdlp: 'yt-dlp',
    probeEntries,
    queueDeps: {
      probe: async () => ({info: {title: 'x'}, infoJsonPath: '/tmp/info.json'}),
      download: async (opts: {url: string}) => {
        downloaded.push(opts.url)
        return '/tmp/Downloads/v.mp4'
      },
      findFfmpeg: async () => ({available: false}),
    },
  }

  assert.equal(await runWatchCommand(['add', 'https://example.com/@canal'], 'es', deps), 0)
  listing.push(entry('c'))
  assert.equal(await runWatchCommand(['check', '--download'], 'es', deps), 0)
  assert.deepEqual(downloaded, ['https://example.com/c'], 'only the new video downloads')
  let loaded = await loadSubscriptions()
  assert.ok(loaded.state.items[0]?.seen.includes('c'), 'a finished download becomes seen')

  assert.equal(await runWatchCommand(['check'], 'es', deps), 0)
  assert.ok(logs.some(line => line.includes('Sin novedades en Canal')))
})

test('add refuses a single video and an unparsable url', async () => {
  const single: typeof probePlaylistEntries = async () => undefined
  assert.equal(await runWatchCommand(['add', 'https://example.com/watch?v=x'], 'es', {ytdlp: 'yt-dlp', probeEntries: single}), 1)
  const real: typeof probePlaylistEntries = async () => ({title: 'Canal', entries: [entry('a')]})
  assert.equal(await runWatchCommand(['add', 'not-a-url'], 'es', {ytdlp: 'yt-dlp', probeEntries: real}), 1)
})

test('list and remove follow the stored rows', async () => {
  const probeEntries: typeof probePlaylistEntries = async () => ({title: 'Canal', entries: [entry('a')]})
  const deps = {ytdlp: 'yt-dlp', probeEntries}
  assert.equal(await runWatchCommand(['list'], 'es', deps), 0)
  assert.ok(logs.some(line => line.includes('Sin suscripciones')))
  assert.equal(await runWatchCommand(['remove', 'https://example.com/@canal'], 'es', deps), 1)
  assert.equal(await runWatchCommand(['add', 'https://example.com/@canal'], 'es', deps), 0)
  assert.equal(await runWatchCommand(['list'], 'es', deps), 0)
  assert.ok(logs.some(line => line.includes('Canal · https://example.com/@canal')))
  assert.equal(await runWatchCommand(['remove', 'https://example.com/@canal'], 'es', deps), 0)
  assert.deepEqual((await loadSubscriptions()).state.items, [])
})

test('an unknown subcommand is a usage error', async () => {
  assert.equal(await runWatchCommand(['bogus'], 'es'), 1)
  assert.equal(await runWatchCommand([], 'es'), 1)
})

test('add --mp3 stores the format, list tags it, and check downloads audio (9.3)', async () => {
  const listing = [entry('a')]
  const probeEntries: typeof probePlaylistEntries = async () => ({title: 'Música', entries: listing})
  const kinds: string[] = []
  const deps = {
    ytdlp: 'yt-dlp',
    probeEntries,
    queueDeps: {
      probe: async () => ({info: {title: 'x'}, infoJsonPath: '/tmp/info.json'}),
      download: async (opts: {url: string; choice?: {kind: string}}) => {
        kinds.push(opts.choice?.kind ?? '?')
        return '/tmp/Downloads/v.mp3'
      },
      findFfmpeg: async () => ({available: false}),
    },
  }

  assert.equal(await runWatchCommand(['add', 'https://example.com/@musica', '--mp3'], 'es', deps), 0)
  const loaded = await loadSubscriptions()
  assert.equal(loaded.state.items[0]?.format, 'mp3', 'the watch remembers its format')

  assert.equal(await runWatchCommand(['list'], 'es', deps), 0)
  assert.ok(logs.some(line => line.includes('Música · https://example.com/@musica · mp3')), `list tags mp3: ${logs.join(' | ')}`)

  listing.push(entry('b'))
  assert.equal(await runWatchCommand(['check', '--download'], 'es', deps), 0)
  assert.deepEqual(kinds, ['audio'], 'a downloading check fetches mp3 for this watch')
})

test('add rejects --mp3 together with --best and unknown flags (9.3)', async () => {
  const probeEntries: typeof probePlaylistEntries = async () => ({title: 'Canal', entries: [entry('a')]})
  const deps = {ytdlp: 'yt-dlp', probeEntries}
  assert.equal(await runWatchCommand(['add', 'https://example.com/@canal', '--mp3', '--best'], 'es', deps), 1)
  assert.equal(await runWatchCommand(['add', 'https://example.com/@canal', '--loud'], 'es', deps), 1)
  assert.deepEqual((await loadSubscriptions()).state.items, [], 'nothing is stored on a usage error')
})

test('a watch without format downloads best, as before (9.3 default)', async () => {
  const listing = [entry('a')]
  const probeEntries: typeof probePlaylistEntries = async () => ({title: 'Canal', entries: listing})
  const kinds: string[] = []
  const deps = {
    ytdlp: 'yt-dlp',
    probeEntries,
    queueDeps: {
      probe: async () => ({info: {title: 'x'}, infoJsonPath: '/tmp/info.json'}),
      download: async (opts: {url: string; choice?: {kind: string}}) => {
        kinds.push(opts.choice?.kind ?? '?')
        return '/tmp/Downloads/v.mp4'
      },
      findFfmpeg: async () => ({available: false}),
    },
  }
  assert.equal(await runWatchCommand(['add', 'https://example.com/@canal'], 'es', deps), 0)
  listing.push(entry('b'))
  assert.equal(await runWatchCommand(['check', '--download'], 'es', deps), 0)
  assert.deepEqual(kinds, ['video'])
})
