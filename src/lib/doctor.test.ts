import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, test} from 'node:test'
import {collectDoctorReport} from './doctor.js'
import {appendLog} from './log.js'

let home = ''
let prevHome: string | undefined
let prevAppData: string | undefined
let prevLocal: string | undefined

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'herlink-doctor-'))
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

test('collectDoctorReport includes versions/paths and redacted recent errors', async () => {
  await appendLog({
    at: '2026-01-01T00:00:00.000Z',
    level: 'error',
    message: 'boom https://example.com/watch?v=1&token=abc Cookie: sid=x',
  })
  const report = await collectDoctorReport('es', '0.0.0-test')
  const text = report.lines.join('\n')
  assert.match(text, /Diagnóstico de herlink/)
  assert.match(text, /Node:/)
  assert.match(text, /Config:/)
  assert.match(text, /Log:/)
  assert.match(text, /Errores recientes: 1/)
  assert.match(text, /Runtime JS:/)
  assert.match(text, /Impersonación:/)
  assert.match(text, /Reproductor:/)
  assert.match(text, /aria2c:/)
  assert.match(text, /https:\/\/<host>\/\.\.\./)
  assert.doesNotMatch(text, /example\.com/)
  assert.doesNotMatch(text, /token=abc/)
})
