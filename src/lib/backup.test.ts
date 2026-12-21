import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  BACKUP_SCHEMA_VERSION,
  applyBackup,
  collectBackup,
  createBackup,
  parseBackup,
  parseBackupArgs,
  readBackupFile,
  stripCookieArgs,
  writeBackupFile,
  type BackupFile,
} from './backup.js'
import {saveConfig, loadConfig} from './config.js'
import {loadHistory} from './history.js'
import {loadFailed, recordFailure} from './failed.js'
import {addQueueItem, loadQueue} from './queue-store.js'

async function withTempHome(run: (dir: string) => Promise<void>): Promise<void> {
  const previous = process.env.HOME
  const prevApp = process.env.APPDATA
  const prevLocal = process.env.LOCALAPPDATA
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-backup-'))
  process.env.HOME = dir
  // On Windows history and config resolve under APPDATA, so isolating HOME
  // alone leaves them writing the runner's real profile alongside other test
  // files and makes the round-trip order flaky.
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

function validBackup(): BackupFile {
  return createBackup(
    {
      config: {filenameTemplate: '%(title)s', cobalt: {instance: 'https://cobalt.example'}},
      history: ['https://example.com/a'],
      failed: {schemaVersion: 1, items: []},
      queue: {schemaVersion: 1, held: false, items: []},
      subscriptions: {schemaVersion: 1, items: []},
    },
    new Date('2026-12-04T12:00:00.000Z'),
  )
}

test('stripCookieArgs removes cookie files, browser cookies and cookie headers', () => {
  assert.deepEqual(
    stripCookieArgs([
      '--cookies',
      '/home/me/cookies.txt',
      '--cookies-from-browser=chrome',
      '--add-header',
      'Cookie: sid=secret',
      '--add-header=Accept: application/json',
      '-f',
      'bv',
    ]),
    ['--add-header=Accept: application/json', '-f', 'bv'],
  )
})

test('stripCookieArgs removes credentials but keeps a credentials-free proxy and headers', () => {
  assert.deepEqual(
    stripCookieArgs([
      '--username=me',
      '--password',
      'hunter2',
      '--video-password=vp',
      '--ap-mso=comcast',
      '--ap-username',
      'user',
      '--proxy',
      'http://alice:pw@proxy.example:8080',
      '--proxy=socks5://bob:pw@proxy.example:1080',
      '--proxy',
      'http://proxy.example:8080',
      '--add-header=Authorization: Bearer x',
      '--add-header',
      'X-Test: ok',
    ]),
    ['--proxy', 'http://proxy.example:8080', '--add-header', 'X-Test: ok'],
  )
})

test('createBackup excludes cookies and cobalt tokens by default', () => {
  const backup = createBackup(
    {
      config: {
        filenameTemplate: '%(title)s',
        userAgent: 'Mozilla/5.0',
        cobalt: {instance: 'https://cobalt.example', token: 'secret-token'},
      },
      history: ['https://example.com/a'],
      failed: {
        schemaVersion: 1,
        items: [
          {
            url: 'https://example.com/a',
            at: '2026-12-04T12:00:00.000Z',
            attempts: 1,
            reason: 'failed',
            logTail: [],
            choice: {label: '1080p', kind: 'video', args: ['--cookies', '/tmp/c.txt', '-f', 'bv']},
          },
        ],
      },
      queue: {
        schemaVersion: 1,
        held: false,
        items: [
          {
            id: 'q-1',
            url: 'https://example.com/a',
            paused: false,
            choice: {label: '1080p', kind: 'video', args: ['--cookies-from-browser', 'chrome']},
            options: {
              extraArgs: ['--cookies', '/tmp/c.txt', '--add-header', 'Cookie: sid=1', '--add-header', 'Accept: text/html'],
            },
          },
        ],
      },
      subscriptions: {schemaVersion: 1, items: []},
    },
    new Date('2026-12-04T12:00:00.000Z'),
  )

  assert.equal(backup.schemaVersion, BACKUP_SCHEMA_VERSION)
  assert.equal(backup.createdAt, '2026-12-04T12:00:00.000Z')
  assert.equal(backup.config.cobalt?.token, undefined)
  assert.deepEqual(backup.config.cobalt, {instance: 'https://cobalt.example'})
  assert.deepEqual(backup.failed.items[0]?.choice?.args, ['-f', 'bv'])
  assert.deepEqual(backup.queue.items[0]?.choice?.args, [])
  assert.deepEqual(backup.queue.items[0]?.options?.extraArgs, ['--add-header', 'Accept: text/html'])
})

test('parseBackup accepts a round-trip document and rejects an unsupported schema', () => {
  const backup = validBackup()
  assert.deepEqual(parseBackup(JSON.parse(JSON.stringify(backup))), backup)
  assert.throws(
    () => parseBackup({...backup, schemaVersion: BACKUP_SCHEMA_VERSION + 1}),
    /schemaVersion/,
  )
})

test('parseBackup rejects malformed sections instead of restoring them', () => {
  const backup = validBackup()
  assert.throws(
    () => parseBackup({...backup, history: ['ok', 42]}),
    /history/,
  )
  assert.throws(
    () => parseBackup({...backup, queue: {schemaVersion: 99, held: false, items: []}}),
    /queue/,
  )
})

test('parseBackupArgs reads export, restore and --apply', () => {
  assert.deepEqual(parseBackupArgs(['export', 'backup.json']), {
    command: 'export',
    file: 'backup.json',
  })
  assert.deepEqual(parseBackupArgs(['restore', 'backup.json', '--apply']), {
    command: 'restore',
    file: 'backup.json',
    apply: true,
  })
  assert.equal(parseBackupArgs([]).error, 'noCommand')
  assert.equal(parseBackupArgs(['export']).error, 'missingFile')
  assert.equal(parseBackupArgs(['export', 'a', 'b']).error, 'extraArgs')
  assert.equal(parseBackupArgs(['export', 'a', '--apply']).error, 'applyOnlyRestore')
})

test('collectBackup and applyBackup round-trip through the real stores', async () => {
  await withTempHome(async () => {
    await saveConfig({language: 'en', cobalt: {instance: 'https://cobalt.example', token: 'secret'}})
    const history = await import('./history.js')
    history.addToHistory('https://example.com/one')
    await recordFailure({
      url: 'https://example.com/two',
      reason: 'failed',
      choice: {label: '720p', kind: 'video', args: ['--cookies', '/tmp/c.txt', '-f', 'bv']},
    })
    await addQueueItem({
      id: 'q-1',
      url: 'https://example.com/three',
      paused: false,
      options: {extraArgs: ['--cookies-from-browser', 'firefox', '-f', 'best']},
    })

    const collected = await collectBackup()
    assert.ok('backup' in collected)
    assert.equal(collected.backup.config.cobalt?.token, undefined)
    assert.equal(collected.backup.history[0], 'https://example.com/one')
    assert.deepEqual(collected.backup.failed.items[0]?.choice?.args, ['-f', 'bv'])
    assert.deepEqual(collected.backup.queue.items[0]?.options?.extraArgs, ['-f', 'best'])
  })

  await withTempHome(async dir => {
    const original = validBackup()
    const file = path.join(dir, 'backup.json')
    await writeBackupFile(file, original)
    const loaded = await readBackupFile(file)
    assert.deepEqual(loaded, original)

    // The machine already has a credential the file cannot carry.
    await saveConfig({cobalt: {instance: 'https://local.example', token: 'local-token'}})
    await applyBackup(loaded)
    // The loader materializes an absent optional token as undefined, so the
    // assertion names the two meaningful facts instead of the object shape.
    const restoredConfig = await loadConfig()
    assert.ok(!('error' in restoredConfig))
    assert.equal(restoredConfig.config.filenameTemplate, '%(title)s')
    assert.equal(restoredConfig.config.cobalt?.instance, 'https://cobalt.example')
    assert.equal(restoredConfig.config.cobalt?.token, 'local-token', 'a restore keeps the local token')
    assert.deepEqual(loadHistory(), ['https://example.com/a'])
    assert.equal((await loadFailed()).state.items.length, 0)
    assert.equal((await loadQueue()).state.items.length, 0)
  })
})
