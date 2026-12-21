import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, {mock} from 'node:test'
import {createBackup, parseBackup, parseBackupArgs, writeBackupFile, type BackupFile} from './backup.js'
import {runBackupCommand} from './backup-cli.js'

/** Probes from the independent verifier for S4 (credentials and --lang). */

async function withTempHome(run: (dir: string) => Promise<void>): Promise<void> {
  const previous = process.env.HOME
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-backup-verifier-'))
  process.env.HOME = dir
  try {
    await run(dir)
  } finally {
    if (previous === undefined) delete process.env.HOME
    else process.env.HOME = previous
    fs.rmSync(dir, {recursive: true, force: true})
  }
}

function sampleBackup(): BackupFile {
  return createBackup(
    {
      config: {language: 'en'},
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

test('S4 export drops credential-shaped queue and failed arguments', () => {
  const backup = createBackup({
    config: {language: 'en'},
    history: [],
    failed: {
      schemaVersion: 1,
      items: [
        {
          url: 'https://example.com/f',
          at: '2026-12-04T00:00:00.000Z',
          attempts: 1,
          reason: 'x',
          logTail: [],
          choice: {label: 'v', kind: 'video', args: ['--password', 'PASS3', '-f', 'bv']},
          options: {
            extraArgs: [
              '--password',
              'PASS1',
              '--video-password',
              'VPASS1',
              '--add-header',
              'Authorization: Bearer BEARER1',
              '--add-header',
              'X-Test: ok',
              '-f',
              'best',
            ],
          },
        },
      ],
    },
    queue: {
      schemaVersion: 1,
      held: false,
      items: [
        {
          id: 'q-1',
          url: 'https://example.com/q',
          paused: false,
          options: {
            extraArgs: ['--proxy', 'http://alice:PROXYPASS@proxy.example:8080', '--password', 'PASS2'],
          },
        },
      ],
    },
    subscriptions: {
      schemaVersion: 1,
      items: [
        {
          url: 'https://example.com/@channel',
          title: 'Canal',
          addedAt: '2026-12-04T12:00:00.000Z',
          seen: ['abc123'],
        },
      ],
    },
  })

  const serialized = JSON.stringify(backup)
  for (const secret of ['PASS1', 'PASS2', 'PASS3', 'VPASS1', 'BEARER1', 'PROXYPASS']) {
    assert.equal(serialized.includes(secret), false, `${secret} must not be exported`)
  }
  assert.ok(serialized.includes('X-Test: ok'), 'a non-cookie header is not a credential')
  assert.ok(serialized.includes('-f'), 'the format flags survive')
  assert.ok(serialized.includes('best'), 'the format value survives')
})

test('S4 restore of a hand-edited backup drops credential-shaped arguments', () => {
  const tampered = sampleBackup()
  tampered.queue.items = [
    {
      id: 'q-1',
      url: 'https://example.com/q',
      paused: false,
      options: {extraArgs: ['--cookies', '/tmp/c.txt', '--password', 'PASS', '-f', 'best']},
    },
  ]
  // parseBackup is the gate a restored document crosses.
  const parsed = parseBackup(JSON.parse(JSON.stringify(tampered)))
  const serialized = JSON.stringify(parsed)
  assert.equal(serialized.includes('PASS'), false)
  assert.equal(serialized.includes('/tmp/c.txt'), false)
  assert.ok(serialized.includes('best'))
})

test('S4 backup rejects an invalid or missing --lang value', () => {
  assert.ok(parseBackupArgs(['export', 'b.json', '--lang', 'fr']).error)
  assert.ok(parseBackupArgs(['restore', 'b.json', '--lang', '--apply']).error)
  assert.ok(parseBackupArgs(['restore', 'b.json', '--lang']).error)
})

test('S4 backup export with --lang fr exits 1 and writes nothing', async () => {
  await withTempHome(async dir => {
    const file = path.join(dir, 'out', 'backup.json')
    const restoreConsole = silence()
    try {
      assert.equal(await runBackupCommand(['export', file, '--lang', 'fr'], 'es'), 1)
    } finally {
      restoreConsole()
    }
    assert.equal(fs.existsSync(file), false)
  })
})

test('S4 backup restore does not swallow --apply as a --lang value', async () => {
  await withTempHome(async dir => {
    const source = path.join(dir, 'source.json')
    await writeBackupFile(source, sampleBackup())
    const restoreConsole = silence()
    try {
      assert.equal(await runBackupCommand(['restore', source, '--lang', '--apply'], 'es'), 1)
    } finally {
      restoreConsole()
    }
  })
})
