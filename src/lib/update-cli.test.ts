import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {setActiveLocale} from './i18n.js'
import {runUpdateCommand, type ExecStep} from './update-cli.js'
import type {FetchLike} from './app-update.js'

const NOW = Date.parse('2026-12-13T12:00:00.000Z')

function response(body: unknown, ok = true, status = 200): Awaited<ReturnType<FetchLike>> {
  return {ok, status, json: async () => body}
}

type Captured = {code: number; out: string[]; err: string[]}

async function capture(run: () => Promise<number>): Promise<Captured> {
  const out: string[] = []
  const err: string[] = []
  const originalLog = console.log
  const originalError = console.error
  console.log = (...values: unknown[]) => out.push(values.map(String).join(' '))
  console.error = (...values: unknown[]) => err.push(values.map(String).join(' '))
  try {
    return {code: await run(), out, err}
  } finally {
    console.log = originalLog
    console.error = originalError
  }
}

async function withScratch(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-update-cli-'))
  const previous = process.env.HOME
  process.env.HOME = dir
  try {
    await run(dir)
  } finally {
    if (previous === undefined) delete process.env.HOME
    else process.env.HOME = previous
    fs.rmSync(dir, {recursive: true, force: true})
  }
}

function baseOptions(dir: string, fetchImpl: FetchLike) {
  return {
    currentVersion: '0.4.0',
    cachePath: path.join(dir, 'update-check.json'),
    nowMs: () => NOW,
    connection: 'wifi' as const,
    online: true,
    fetchImpl,
  }
}

test('update: an up-to-date install says so', async () => {
  await withScratch(async dir => {
    setActiveLocale('es')
    const captured = await capture(() =>
      runUpdateCommand(
        [],
        'es',
        baseOptions(dir, async () => response({tag_name: 'v0.4.0', prerelease: false, html_url: 'https://example.com'})),
      ),
    )
    assert.equal(captured.code, 0)
    assert.match(captured.out.join('\n'), /última versión \(0\.4\.0\)/)
    assert.equal(captured.err.length, 0)
  })
})

test('update: a newer release prints the git plan and asks for --apply', async () => {
  await withScratch(async dir => {
    const captured = await capture(() =>
      runUpdateCommand(
        [],
        'es',
        {
          ...baseOptions(dir, async () =>
            response({tag_name: 'v0.5.0', prerelease: false, html_url: 'https://example.com/v0.5.0'}),
          ),
          installMethod: 'git',
        },
      ),
    )
    assert.equal(captured.code, 0)
    const out = captured.out.join('\n')
    assert.match(out, /0\.5\.0 está disponible/)
    assert.match(out, /git pull --ff-only && npm install && npm run build/)
    assert.match(out, /herlink update --apply/)
  })
})

test('update: an unknown install only describes the command', async () => {
  await withScratch(async dir => {
    let execCalls = 0
    const exec: ExecStep = async () => {
      execCalls++
    }
    const captured = await capture(() =>
      runUpdateCommand(
        ['--apply'],
        'es',
        {
          ...baseOptions(dir, async () => response({tag_name: 'v0.5.0', prerelease: false})),
          installMethod: 'unknown',
          exec,
        },
      ),
    )
    assert.equal(captured.code, 1)
    assert.equal(execCalls, 0, 'an unrecognised install is never touched')
    assert.match(captured.out.join('\n'), /npm i -g herlink@0\.5\.0/)
    assert.match(captured.err.join('\n'), /No se reconoció el método de instalación/)
  })
})

test('update --apply runs the safe git steps in order', async () => {
  await withScratch(async dir => {
    const calls: string[] = []
    const exec: ExecStep = async (command, args) => {
      calls.push([command, ...args].join(' '))
    }
    const captured = await capture(() =>
      runUpdateCommand(
        ['--apply'],
        'es',
        {
          ...baseOptions(dir, async () => response({tag_name: 'v0.5.0', prerelease: false})),
          installMethod: 'git',
          exec,
        },
      ),
    )
    assert.equal(captured.code, 0)
    assert.deepEqual(calls, ['git pull --ff-only', 'npm install', 'npm run build'])
    assert.match(captured.out.join('\n'), /Actualización aplicada/)
  })
})

test('update --apply reports a step that fails and stops', async () => {
  await withScratch(async dir => {
    const calls: string[] = []
    const exec: ExecStep = async (command, args) => {
      calls.push([command, ...args].join(' '))
      if (command === 'npm' && args[0] === 'install') throw new Error('boom')
    }
    const captured = await capture(() =>
      runUpdateCommand(
        ['--apply'],
        'es',
        {
          ...baseOptions(dir, async () => response({tag_name: 'v0.5.0', prerelease: false})),
          installMethod: 'git',
          exec,
        },
      ),
    )
    assert.equal(captured.code, 1)
    assert.deepEqual(calls, ['git pull --ff-only', 'npm install'])
    assert.match(captured.err.join('\n'), /boom/)
  })
})

test('update: a failed check is a real failure, a skipped policy is not', async () => {
  await withScratch(async dir => {
    const failed = await capture(() =>
      runUpdateCommand(
        [],
        'es',
        baseOptions(dir, async () => {
          throw new Error('offline mid-request')
        }),
      ),
    )
    assert.equal(failed.code, 1)
    assert.match(failed.err.join('\n'), /No se pudo verificar/)

    const offline = await capture(() =>
      runUpdateCommand([], 'es', {
        ...baseOptions(
          path.join(dir, 'second'),
          async () => response({tag_name: 'v0.5.0', prerelease: false}),
        ),
        online: false,
      }),
    )
    assert.equal(offline.code, 0)
    assert.match(offline.err.join('\n'), /Sin conexión/)
  })
})

test('update: help and unknown arguments', async () => {
  await withScratch(async dir => {
    const help = await capture(() => runUpdateCommand(['--help'], 'es', baseOptions(dir, async () => response({}))))
    assert.equal(help.code, 0)
    assert.match(help.out.join('\n'), /herlink update/)

    const unknown = await capture(() => runUpdateCommand(['now'], 'es', baseOptions(dir, async () => response({}))))
    assert.equal(unknown.code, 1)
    assert.match(unknown.err.join('\n'), /herlink update/)
  })
})
