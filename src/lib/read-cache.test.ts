import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  READ_CACHE_TTL_MS,
  clearReadCache,
  readCache,
  readCacheDir,
  readCacheKey,
  writeCache,
} from './read-cache.js'

const previousCacheDir = process.env.HERLINK_READ_CACHE_DIR
const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-read-cache-'))
const binRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-read-cache-bin-'))
process.env.HERLINK_READ_CACHE_DIR = cacheRoot
process.on('exit', () => {
  fs.rmSync(cacheRoot, {recursive: true, force: true})
  fs.rmSync(binRoot, {recursive: true, force: true})
  if (previousCacheDir === undefined) delete process.env.HERLINK_READ_CACHE_DIR
  else process.env.HERLINK_READ_CACHE_DIR = previousCacheDir
})

function fakeEngine(name: string, body: string): string {
  const bin = path.join(binRoot, 'bin')
  fs.mkdirSync(bin, {recursive: true})
  const file = path.join(bin, name)
  fs.writeFileSync(file, body, {mode: 0o755})
  return file
}

test('read-cache: key is stable and changes with every extraction input', async () => {
  const engine = fakeEngine('yt-dlp', '#!/bin/sh\necho 2026.01.01\n')
  const cookies = path.join(cacheRoot, 'cookies.txt')
  fs.writeFileSync(cookies, '# Netscape HTTP Cookie File\n')

  const base = {url: 'https://example.com/v', ytdlp: engine, cookies, noUpdate: false}
  const first = await readCacheKey(base)
  assert.equal(await readCacheKey(base), first)
  assert.notEqual(await readCacheKey({...base, url: 'https://example.com/other'}), first)
  assert.notEqual(await readCacheKey({...base, noUpdate: true}), first)
  assert.notEqual(await readCacheKey({...base, extraArgs: ['--proxy=http://127.0.0.1:8080']}), first)

  const extraCookies = path.join(cacheRoot, 'extra-cookies.txt')
  fs.writeFileSync(extraCookies, 'SID=one\n')
  const extraKey = await readCacheKey({...base, extraArgs: ['--cookies', extraCookies]})
  assert.notEqual(extraKey, first)
  fs.writeFileSync(extraCookies, 'SID=two\n')
  assert.notEqual(await readCacheKey({...base, extraArgs: ['--cookies', extraCookies]}), extraKey)

  fs.writeFileSync(cookies, '# Netscape HTTP Cookie File\nSID=changed\n')
  assert.notEqual(await readCacheKey(base), first)

  const otherEngine = fakeEngine('yt-dlp-2', '#!/bin/sh\necho 2026.02.02\n')
  assert.notEqual(await readCacheKey({...base, ytdlp: otherEngine}), first)
})

test('read-cache: the user agent is part of the extraction identity', async () => {
  const engine = fakeEngine('yt-dlp-ua', '#!/bin/sh\necho 2026.01.01\n')
  const base = {url: 'https://example.com/ua', ytdlp: engine}
  const plain = await readCacheKey(base)
  const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0'

  assert.equal(await readCacheKey({...base, userAgent: chrome}), await readCacheKey({...base, userAgent: chrome}))
  assert.notEqual(await readCacheKey({...base, userAgent: chrome}), plain)
  assert.notEqual(
    await readCacheKey({...base, userAgent: chrome}),
    await readCacheKey({...base, userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/130.0'}),
  )
})

test('read-cache: writes one reusable raw JSON file with private permissions', async () => {
  const engine = fakeEngine('yt-dlp-write', '#!/bin/sh\nexit 0\n')
  const key = await readCacheKey({url: 'https://example.com/write', ytdlp: engine})
  const raw = '{"title":"cached"}'
  const file = await writeCache(key, raw)

  assert.equal(path.dirname(file), readCacheDir())
  assert.equal(fs.readFileSync(file, 'utf8'), raw)
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  }
  assert.deepEqual(await readCache(key), {path: file, raw})
})

test('read-cache: expired entries are removed and become a miss', async () => {
  const engine = fakeEngine('yt-dlp-expiry', '#!/bin/sh\nexit 0\n')
  const key = await readCacheKey({url: 'https://example.com/expiry', ytdlp: engine})
  const file = await writeCache(key, '{"title":"old"}')
  const old = new Date(Date.now() - READ_CACHE_TTL_MS - 1_000)
  fs.utimesSync(file, old, old)

  const hit = await readCache(key, Date.now())
  assert.equal(hit, undefined)
  assert.equal(fs.existsSync(file), false)
})

test('read-cache: corrupt or non-object entries are removed and become a miss', async () => {
  const engine = fakeEngine('yt-dlp-corrupt', '#!/bin/sh\nexit 0\n')
  const key = await readCacheKey({url: 'https://example.com/corrupt', ytdlp: engine})
  const file = await writeCache(key, 'not json')
  assert.equal(await readCache(key), undefined)
  assert.equal(fs.existsSync(file), false)

  const arrayFile = await writeCache(key, '[]')
  assert.equal(await readCache(key), undefined)
  assert.equal(fs.existsSync(arrayFile), false)
})

test('read-cache: clear removes the whole directory', async () => {
  const engine = fakeEngine('yt-dlp-clear', '#!/bin/sh\nexit 0\n')
  const key = await readCacheKey({url: 'https://example.com/clear', ytdlp: engine})
  await writeCache(key, '{"title":"clear"}')
  assert.equal(fs.existsSync(readCacheDir()), true)
  await clearReadCache()
  assert.equal(fs.existsSync(readCacheDir()), false)
})
