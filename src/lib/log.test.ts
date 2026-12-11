import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, test} from 'node:test'
import {appendLog, logFilePath, readRecentErrors, readRecentLogEntries} from './log.js'

let home = ''
let prevHome: string | undefined
let prevAppData: string | undefined
let prevLocal: string | undefined

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'herlink-log-'))
  prevHome = process.env.HOME
  prevAppData = process.env.APPDATA
  prevLocal = process.env.LOCALAPPDATA
  process.env.HOME = home
  if (process.platform === 'win32') {
    process.env.APPDATA = path.join(home, 'AppData', 'Roaming')
    process.env.LOCALAPPDATA = path.join(home, 'AppData', 'Local')
  }
})

afterEach(async () => {
  if (prevHome === undefined) delete process.env.HOME
  else process.env.HOME = prevHome
  if (prevAppData === undefined) delete process.env.APPDATA
  else process.env.APPDATA = prevAppData
  if (prevLocal === undefined) delete process.env.LOCALAPPDATA
  else process.env.LOCALAPPDATA = prevLocal
  await fs.rm(home, {recursive: true, force: true})
})

test('appendLog writes redacted entries and readRecentErrors returns errors', async () => {
  await appendLog({at: '2026-01-01T00:00:00.000Z', level: 'info', message: 'ok'})
  await appendLog({
    at: '2026-01-01T00:00:01.000Z',
    level: 'error',
    message: 'fail https://example.com/v?token=abc Cookie: a=b',
  })
  const entries = await readRecentLogEntries(10)
  assert.equal(entries.length, 2)
  assert.equal(entries[1]?.level, 'error')
  assert.match(entries[1]?.message ?? '', /https:\/\/<host>\/\.\.\./)
  assert.match(entries[1]?.message ?? '', /Cookie: <redacted>/)
  assert.doesNotMatch(entries[1]?.message ?? '', /example\.com/)
  const errors = await readRecentErrors(10)
  assert.equal(errors.length, 1)
})

test('appendLog rotates when file exceeds cap', async () => {
  const file = logFilePath()
  await fs.mkdir(path.dirname(file), {recursive: true})
  await fs.writeFile(file, 'x'.repeat(1024 * 1024 + 10), 'utf8')
  await appendLog({at: '2026-01-01T00:00:02.000Z', level: 'error', message: 'rotated'})
  const rotated = await fs.readFile(`${file}.1`, 'utf8')
  assert.equal(rotated.length, 1024 * 1024 + 10)
  const current = await fs.readFile(file, 'utf8')
  assert.match(current, /"message":"rotated"/)
})
