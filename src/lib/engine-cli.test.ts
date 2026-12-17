import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, it, mock} from 'node:test'
import {runEngineCommand} from './engine-cli.js'
import {engineBinaryPath, loadEngineState} from './engine.js'
import {setActiveLocale} from './i18n.js'

const ORIGINAL_HOME = process.env.HOME
const ORIGINAL_USERPROFILE = process.env.USERPROFILE
const ORIGINAL_PREFIX = process.env.PREFIX
const ORIGINAL_ANDROID_ROOT = process.env.ANDROID_ROOT
const ORIGINAL_PATH = process.env.PATH
const ORIGINAL_FETCH = globalThis.fetch
// These tests fake the bundled engine with a shell script and run it as
// `--version`; Windows cannot execute a shell script that way.
const posixShell = process.platform === 'win32' ? 'POSIX shell-script fake binary' : false
let temp = ''

beforeEach(async () => {
  temp = await fs.mkdtemp(path.join(os.tmpdir(), 'herlink-engine-cli-'))
  process.env.HOME = temp
  if (process.platform === 'win32') process.env.USERPROFILE = temp
  process.env.PATH = path.join(temp, 'empty-bin')
  delete process.env.PREFIX
  delete process.env.ANDROID_ROOT
  setActiveLocale('es')
})

afterEach(async () => {
  process.env.HOME = ORIGINAL_HOME
  if (ORIGINAL_USERPROFILE === undefined) delete process.env.USERPROFILE
  else process.env.USERPROFILE = ORIGINAL_USERPROFILE
  process.env.PATH = ORIGINAL_PATH
  if (ORIGINAL_PREFIX === undefined) delete process.env.PREFIX
  else process.env.PREFIX = ORIGINAL_PREFIX
  if (ORIGINAL_ANDROID_ROOT === undefined) delete process.env.ANDROID_ROOT
  else process.env.ANDROID_ROOT = ORIGINAL_ANDROID_ROOT
  globalThis.fetch = ORIGINAL_FETCH
  setActiveLocale('es')
  await fs.rm(temp, {recursive: true, force: true})
})

async function writeBundled(version: string): Promise<void> {
  await fs.mkdir(path.dirname(engineBinaryPath()), {recursive: true, mode: 0o700})
  await fs.writeFile(engineBinaryPath(), `#!/bin/sh\necho '${version}'\n`, {mode: 0o755})
}

function capture() {
  const logs: string[] = []
  const errors: string[] = []
  const log = mock.method(console, 'log', (...args: unknown[]) => logs.push(args.join(' ')))
  const error = mock.method(console, 'error', (...args: unknown[]) => errors.push(args.join(' ')))
  return {logs, errors, restore: () => { log.mock.restore(); error.mock.restore() }}
}

function releaseFetch(tag: string, payload: string): typeof fetch {
  const assetName = 'yt-dlp_linux'
  const sums = `${createHash('sha256').update(payload).digest('hex')}  ${assetName}\n`
  return async input => {
    const url = String(input)
    if (url.endsWith('/releases/latest')) {
      return new Response(
        JSON.stringify({
          tag_name: tag,
          assets: [
            {
              name: assetName,
              size: Buffer.byteLength(payload),
              browser_download_url: 'https://example.test/yt-dlp_linux',
            },
            {
              name: 'SHA2-256SUMS',
              size: sums.length,
              browser_download_url: 'https://example.test/SHA2-256SUMS',
            },
          ],
        }),
        {status: 200, headers: {'content-type': 'application/json'}},
      )
    }
    if (url === 'https://example.test/SHA2-256SUMS') return new Response(sums, {status: 200})
    if (url === 'https://example.test/yt-dlp_linux') return new Response(payload, {status: 200})
    return new Response('not found', {status: 404})
  }
}

describe('runEngineCommand', () => {
  it('prints the active engine, own copy and channel', {skip: posixShell}, async () => {
    await writeBundled('2026.10.26')
    const out = capture()
    try {
      assert.equal(await runEngineCommand(['status'], 'es'), 0)
    } finally {
      out.restore()
    }
    const text = out.logs.join('\n')
    assert.match(text, /Motor yt-dlp/)
    assert.match(text, /Copia propia: .*2026\.10\.26/)
    assert.match(text, /Canal: stable/)
    assert.match(text, /herlink engine update/)
  })

  it('uses --lang for the status output', {skip: posixShell}, async () => {
    await writeBundled('2026.10.26')
    const out = capture()
    try {
      assert.equal(await runEngineCommand(['status', '--lang=en'], 'es'), 0)
    } finally {
      out.restore()
    }
    assert.match(out.logs.join('\n'), /yt-dlp engine/)
  })

  it('updates a channel and records the new version', {skip: posixShell}, async () => {
    const tag = '2026.10.26'
    const payload = `#!/bin/sh\necho '${tag}'\n`
    await writeBundled('2026.09.01')
    globalThis.fetch = releaseFetch(tag, payload)
    const out = capture()
    try {
      const code = await runEngineCommand(['update', '--channel', 'nightly'], 'es', {platform: 'linux', arch: 'x64'})
      assert.equal(code, 0, out.errors.join('\n'))
    } finally {
      out.restore()
    }
    assert.match(out.logs.join('\n'), /2026\.10\.26/)
    const state = await loadEngineState()
    assert.equal(state.channel, 'nightly')
    assert.equal(state.tag, tag)
  })

  it('rejects an invalid channel before touching the network', async () => {
    const out = capture()
    try {
      assert.equal(await runEngineCommand(['update', '--channel', 'beta'], 'es'), 1)
    } finally {
      out.restore()
    }
    assert.match(out.errors.join('\n'), /Canal inválido: beta/)
  })

  it('prints usage for a missing or unknown command', async () => {
    const none = capture()
    try {
      assert.equal(await runEngineCommand([], 'es'), 1)
    } finally {
      none.restore()
    }
    assert.match(none.logs.join('\n'), /herlink engine/)

    const unknown = capture()
    try {
      assert.equal(await runEngineCommand(['wat'], 'en'), 1)
    } finally {
      unknown.restore()
    }
    assert.match(unknown.errors.join('\n'), /herlink engine/)
  })
})
