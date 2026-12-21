import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, {mock} from 'node:test'
import {createBackup, readBackupFile, writeBackupFile} from './backup.js'
import {runBackupCommand} from './backup-cli.js'
import {loadConfig, saveConfig} from './config.js'
import {recordFailure} from './failed.js'
import {loadHistory} from './history.js'
import {addQueueItem} from './queue-store.js'

async function withTempHome(run: (dir: string) => Promise<void>): Promise<void> {
  const previous = process.env.HOME
  const prevApp = process.env.APPDATA
  const prevLocal = process.env.LOCALAPPDATA
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-backup-cli-'))
  process.env.HOME = dir
  if (process.platform === 'win32') {
    process.env.APPDATA = path.join(dir, 'AppData', 'Roaming')
    process.env.LOCALAPPDATA = path.join(dir, 'AppData', 'Local')
  }
  try {
    await run(dir)
  } finally {
    if (previous === undefined) delete process.env.HOME
    else process.env.HOME = previous
    if (prevApp === undefined) delete process.env.APPDATA
    else process.env.APPDATA = prevApp
    if (prevLocal === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = prevLocal
    fs.rmSync(dir, {recursive: true, force: true})
  }
}

function sampleBackup() {
  return createBackup(
    {
      config: {language: 'en', cobalt: {instance: 'https://cobalt.example', token: 'secret'}},
      history: ['https://example.com/a'],
      failed: {schemaVersion: 1, items: []},
      queue: {schemaVersion: 1, held: false, items: []},
      subscriptions: {schemaVersion: 1, items: []},
    },
    new Date('2026-12-04T12:00:00.000Z'),
  )
}

function silence() {
  const log = mock.method(console, 'log', () => {})
  const error = mock.method(console, 'error', () => {})
  return () => {
    log.mock.restore()
    error.mock.restore()
  }
}

test('backup restore previews without writing and writes only with --apply', async () => {
  await withTempHome(async dir => {
    const file = path.join(dir, 'backup.json')
    await writeBackupFile(file, sampleBackup())
    const log = mock.method(console, 'log', () => {})
    try {
      assert.equal(await runBackupCommand(['restore', file], 'es'), 0)
      assert.deepEqual(await loadConfig(), {config: {}}, 'preview must not touch config.json')
      assert.deepEqual(loadHistory(), [], 'preview must not touch history.json')
      const printed = log.mock.calls.map(call => String(call.arguments[0])).join('\n')
      assert.match(printed, /--apply/)
      assert.equal(await runBackupCommand(['restore', file, '--apply'], 'es'), 0)
    } finally {
      log.mock.restore()
    }
    const restored = await loadConfig()
    assert.ok(!('error' in restored))
    assert.equal(restored.config.language, 'en')
    assert.deepEqual(loadHistory(), ['https://example.com/a'])
  })
})

test('backup export writes one sanitized document', async () => {
  await withTempHome(async dir => {
    await saveConfig({language: 'en', cobalt: {instance: 'https://cobalt.example', token: 'secret-token'}})
    const history = await import('./history.js')
    history.addToHistory('https://example.com/a')
    await recordFailure({
      url: 'https://example.com/b',
      reason: 'failed',
      choice: {label: '720p', kind: 'video', args: ['--cookies', '/tmp/c.txt', '-f', 'bv']},
    })
    await addQueueItem({
      id: 'q-1',
      url: 'https://example.com/c',
      paused: false,
      options: {extraArgs: ['--cookies-from-browser', 'firefox', '-f', 'best']},
    })

    const file = path.join(dir, 'nested', 'backup.json')
    const restoreConsole = silence()
    try {
      assert.equal(await runBackupCommand(['export', file], 'en'), 0)
    } finally {
      restoreConsole()
    }

    const written = await readBackupFile(file)
    assert.equal(written.schemaVersion, 1)
    assert.equal(written.config.cobalt?.token, undefined)
    assert.equal(written.history[0], 'https://example.com/a')
    assert.deepEqual(written.failed.items[0]?.choice?.args, ['-f', 'bv'])
    assert.deepEqual(written.queue.items[0]?.options?.extraArgs, ['-f', 'best'])
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'a backup holding personal state is owner-only')
    }
  })
})

test('backup reports its own command errors and refuses an unsupported schema', async () => {
  const restoreConsole = silence()
  try {
    assert.equal(await runBackupCommand(['nope', 'x.json'], 'es'), 1)
    assert.equal(await runBackupCommand(['export'], 'es'), 1)
    assert.equal(await runBackupCommand(['export', 'a.json', '--apply'], 'es'), 1)
  } finally {
    restoreConsole()
  }

  await withTempHome(async dir => {
    const file = path.join(dir, 'bad.json')
    fs.writeFileSync(file, JSON.stringify({schemaVersion: 99}), 'utf8')
    const restore = silence()
    try {
      assert.equal(await runBackupCommand(['restore', file], 'es'), 1)
    } finally {
      restore()
    }
  })
})
