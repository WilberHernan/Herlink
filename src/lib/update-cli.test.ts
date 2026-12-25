import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {setActiveLocale} from './i18n.js'
import {applyUpdateInPlace, execInvocation, relaunchSelf, runUpdateCommand, type ExecStep} from './update-cli.js'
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
    const expectedPlan = process.platform === 'win32'
      ? /Actualizá con: git pull --ff-only\nnpm install\nnpm run build/
      : /Actualizá con: git pull --ff-only && npm install && npm run build/
    assert.match(out, expectedPlan)
    assert.match(out, /herlink update --apply/)
  })
})

test('update: an unknown install explains how to update by hand instead of guessing npm', async () => {
  await withScratch(async dir => {
    let execCalls = 0
    const exec: ExecStep = async () => {
      execCalls++
    }
    const described = await capture(() =>
      runUpdateCommand(
        [],
        'es',
        {
          ...baseOptions(dir, async () => response({tag_name: 'v0.5.0', prerelease: false})),
          installMethod: 'unknown',
          exec,
        },
      ),
    )
    assert.equal(described.code, 0)
    const out = described.out.join('\n')
    assert.match(out, /0\.5\.0 está disponible/)
    assert.match(out, /no reconocido/)
    assert.match(out, /a mano/)
    assert.doesNotMatch(out, /npm i -g/)
    assert.doesNotMatch(out, /herlink update --apply/)

    const apply = await capture(() =>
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
    assert.equal(apply.code, 1)
    assert.equal(execCalls, 0, 'an unrecognised install is never touched')
    assert.match(apply.out.join('\n'), /a mano/)
    assert.doesNotMatch(apply.out.join('\n'), /npm i -g/)
    assert.match(apply.err.join('\n'), /No se reconoció el método de instalación/)
  })
})

test('update --apply runs the safe git steps in order', async () => {
  await withScratch(async dir => {
    const calls: string[] = []
    const cwds: Array<string | undefined> = []
    const exec: ExecStep = async (command, args, cwd) => {
      calls.push([command, ...args].join(' '))
      cwds.push(cwd)
    }
    const captured = await capture(() =>
      runUpdateCommand(
        ['--apply'],
        'es',
        {
          ...baseOptions(dir, async () => response({tag_name: 'v0.5.0', prerelease: false})),
          installMethod: 'git',
          installRootDir: () => dir,
          exec,
        },
      ),
    )
    assert.equal(captured.code, 0)
    assert.deepEqual(calls, ['git pull --ff-only', 'npm install', 'npm run build'])
    assert.deepEqual(cwds, [dir, dir, dir], 'every step runs in the install root, never the caller cwd')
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

test('update --apply invocation: direct on POSIX, cmd.exe for Windows npm shims', () => {
  assert.deepEqual(execInvocation('npm', ['install'], 'linux'), {command: 'npm', args: ['install']})
  assert.deepEqual(execInvocation('git', ['pull', '--ff-only'], 'darwin'), {
    command: 'git',
    args: ['pull', '--ff-only'],
  })
  assert.deepEqual(
    execInvocation('npm', ['i', '-g', 'herlink@0.5.0'], 'win32', 'C:\\Windows\\System32\\cmd.exe'),
    {
      command: 'C:\\Windows\\System32\\cmd.exe',
      args: ['/d', '/s', '/c', 'npm i -g herlink@0.5.0'],
    },
  )
  assert.throws(
    () => execInvocation('npm', ['install', '&&', 'calc.exe'], 'win32'),
    /unsafe update step/,
    'shell syntax never reaches cmd.exe',
  )
})

test('update: Windows prints the checkout steps one per line', async () => {
  await withScratch(async dir => {
    const captured = await capture(() =>
      runUpdateCommand(
        [],
        'en',
        {
          ...baseOptions(dir, async () => response({tag_name: 'v0.5.0', prerelease: false})),
          installMethod: 'git',
          platform: 'win32',
        },
      ),
    )
    assert.equal(captured.code, 0)
    const out = captured.out.join('\n')
    assert.match(out, /Update with: git pull --ff-only\nnpm install\nnpm run build/)
    assert.match(out, /herlink update --apply/)
    assert.doesNotMatch(out, /&&/)
  })
})

test('applyUpdateInPlace runs the steps in the root and reports the installed version', async () => {
  await withScratch(async dir => {
    setActiveLocale('es')
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({name: 'herlink', version: '0.6.3'}))
    const calls: Array<{line: string; cwd?: string}> = []
    const logs: string[] = []
    const result = await applyUpdateInPlace(
      {method: 'git', version: '0.6.2', root: dir},
      {
        exec: async (command, args, cwd) => {
          calls.push({line: [command, ...args].join(' '), cwd})
        },
        log: line => logs.push(line),
      },
    )
    assert.deepEqual(result, {ok: true, version: '0.6.3'})
    assert.deepEqual(calls.map(call => call.line), ['git pull --ff-only', 'npm install', 'npm run build'])
    assert.ok(calls.every(call => call.cwd === dir), 'steps run in the install root')
    assert.match(logs.join('\n'), /▸ git pull --ff-only/)
  })
})

test('applyUpdateInPlace stops at the first failing step and names it', async () => {
  const calls: string[] = []
  const result = await applyUpdateInPlace(
    {method: 'git', version: '0.6.2', root: '/some/checkout'},
    {
      exec: async (command, args) => {
        calls.push([command, ...args].join(' '))
        if (command === 'npm' && args[0] === 'install') throw new Error('boom')
      },
      log: () => {},
    },
  )
  assert.deepEqual(result, {ok: false, step: 'npm install', reason: 'boom'})
  assert.deepEqual(calls, ['git pull --ff-only', 'npm install'], 'nothing after the failure runs')
})

test('relaunchSelf spawns a detached fresh herlink and reports failure honestly', () => {
  const seen: Array<{command: string; args: string[]; detached?: boolean; stdio?: string}> = []
  let unrefd = false
  const ok = relaunchSelf(
    ['--lang', 'es'],
    ((command: string, args: string[], options: {stdio: string; detached: boolean}) => {
      seen.push({command, args, detached: options.detached, stdio: options.stdio})
      return {unref: () => { unrefd = true }}
    }) as never,
    '/some/checkout/dist/cli.js',
  )
  assert.equal(ok, true)
  assert.equal(unrefd, true)
  assert.equal(seen[0]?.command, process.execPath)
  assert.deepEqual(seen[0]?.args.slice(1), ['--lang', 'es'])
  assert.equal(seen[0]?.detached, true)
  const failed = relaunchSelf([], (() => { throw new Error('no spawn') }) as never, '/x/cli.js')
  assert.equal(failed, false)
})
