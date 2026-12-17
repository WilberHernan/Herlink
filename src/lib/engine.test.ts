import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {afterEach, beforeEach, describe, it, mock} from 'node:test'
import {deflateRawSync} from 'node:zlib'
import {
  ENGINE_CHANNELS,
  engineAssetName,
  engineBinaryPath,
  engineLockPath,
  engineStatePath,
  extractZipBinary,
  fetchEngineRelease,
  isEngineChannel,
  loadEngineState,
  parseChecksums,
  parseEngineState,
  readEngineStatus,
  updateEngine,
} from './engine.js'

const ORIGINAL_HOME = process.env.HOME
const ORIGINAL_USERPROFILE = process.env.USERPROFILE
const ORIGINAL_PREFIX = process.env.PREFIX
const ORIGINAL_ANDROID_ROOT = process.env.ANDROID_ROOT
const ORIGINAL_PATH = process.env.PATH
// These harnesses fake the engine with a shell script and execute it as
// `--version`; Windows cannot run a shell script that way.
const posixShell = process.platform === 'win32' ? 'POSIX shell-script fake binary' : false
let temp = ''

beforeEach(async () => {
  temp = await fs.mkdtemp(path.join(os.tmpdir(), 'herlink-engine-'))
  process.env.HOME = temp
  if (process.platform === 'win32') process.env.USERPROFILE = temp
  delete process.env.PREFIX
  delete process.env.ANDROID_ROOT
})

afterEach(async () => {
  process.env.HOME = ORIGINAL_HOME
  if (ORIGINAL_USERPROFILE === undefined) delete process.env.USERPROFILE
  else process.env.USERPROFILE = ORIGINAL_USERPROFILE
  if (ORIGINAL_PREFIX === undefined) delete process.env.PREFIX
  else process.env.PREFIX = ORIGINAL_PREFIX
  if (ORIGINAL_ANDROID_ROOT === undefined) delete process.env.ANDROID_ROOT
  else process.env.ANDROID_ROOT = ORIGINAL_ANDROID_ROOT
  process.env.PATH = ORIGINAL_PATH
  await fs.rm(temp, {recursive: true, force: true})
})

function script(version: string): string {
  return `#!/bin/sh\necho '${version}'\n`
}

async function writeExecutable(file: string, version: string): Promise<void> {
  await fs.mkdir(path.dirname(file), {recursive: true, mode: 0o700})
  await fs.writeFile(file, script(version), {mode: 0o755})
}

function crc32(data: Buffer): number {
  let value = 0xffffffff
  for (const byte of data) {
    value ^= byte
    for (let bit = 0; bit < 8; bit++) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
  }
  return (value ^ 0xffffffff) >>> 0
}

function makeZip(name: string, data: Buffer, method: 0 | 8 = 8): Buffer {
  const body = method === 8 ? deflateRawSync(data) : data
  const nameBytes = Buffer.from(name)
  const crc = crc32(data)

  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt16LE(0, 6)
  local.writeUInt16LE(method, 8)
  local.writeUInt32LE(crc, 14)
  local.writeUInt32LE(body.length, 18)
  local.writeUInt32LE(data.length, 22)
  local.writeUInt16LE(nameBytes.length, 26)
  local.writeUInt16LE(0, 28)

  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(20, 4)
  central.writeUInt16LE(20, 6)
  central.writeUInt16LE(0, 8)
  central.writeUInt16LE(method, 10)
  central.writeUInt32LE(crc, 16)
  central.writeUInt32LE(body.length, 20)
  central.writeUInt32LE(data.length, 24)
  central.writeUInt16LE(nameBytes.length, 28)
  central.writeUInt16LE(0, 30)
  central.writeUInt16LE(0, 32)
  central.writeUInt16LE(0, 34)
  central.writeUInt16LE(0, 36)
  central.writeUInt32LE(0, 38)
  central.writeUInt32LE(0, 42)

  const centralOffset = local.length + nameBytes.length + body.length
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(1, 8)
  eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(central.length + nameBytes.length, 12)
  eocd.writeUInt32LE(centralOffset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([local, nameBytes, body, central, nameBytes, eocd])
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {'content-type': 'application/json'},
  })
}

function bytesResponse(body: Buffer): Response {
  return new Response(new Uint8Array(body), {status: 200})
}

type FakeRelease = {
  tag: string
  binary: Buffer
  checksums?: string
  assetName?: string
  zip?: boolean
}

function fakeFetch(release: FakeRelease, stats?: {downloads: number}): typeof fetch {
  const assetName = release.assetName ?? 'yt-dlp_linux'
  const downloadUrl = `https://example.test/${assetName}`
  const sumsUrl = 'https://example.test/SHA2-256SUMS'
  const sums = release.checksums ?? `${createHash('sha256').update(release.binary).digest('hex')}  ${assetName}\n`
  return async input => {
    const url = String(input)
    if (url.endsWith('/releases/latest')) {
      return jsonResponse({
        tag_name: release.tag,
        assets: [
          {name: assetName, size: release.binary.length, browser_download_url: downloadUrl},
          {name: 'SHA2-256SUMS', size: sums.length, browser_download_url: sumsUrl},
        ],
      })
    }
    if (url === sumsUrl) return new Response(sums, {status: 200})
    if (url === downloadUrl) {
      if (stats) stats.downloads += 1
      return bytesResponse(release.binary)
    }
    return new Response('not found', {status: 404})
  }
}

describe('engineAssetName', () => {
  it('maps every supported platform to a release asset', () => {
    assert.equal(engineAssetName('linux', 'x64'), 'yt-dlp_linux')
    assert.equal(engineAssetName('linux', 'arm64'), 'yt-dlp_linux_aarch64')
    assert.equal(engineAssetName('linux', 'arm'), 'yt-dlp_linux_armv7l.zip')
    assert.equal(engineAssetName('darwin', 'x64'), 'yt-dlp_macos')
    assert.equal(engineAssetName('darwin', 'arm64'), 'yt-dlp_macos')
    assert.equal(engineAssetName('win32', 'x64'), 'yt-dlp.exe')
    assert.equal(engineAssetName('win32', 'arm64'), 'yt-dlp_arm64.exe')
    assert.equal(engineAssetName('win32', 'ia32'), 'yt-dlp_x86.exe')
  })

  it('refuses unknown platforms and architectures', () => {
    assert.equal(engineAssetName('freebsd', 'x64'), undefined)
    assert.equal(engineAssetName('linux', 's390x'), undefined)
    assert.equal(engineAssetName('darwin', 'ia32'), undefined)
  })

  it('validates channel names', () => {
    for (const channel of ENGINE_CHANNELS) assert.equal(isEngineChannel(channel), true)
    assert.equal(isEngineChannel('beta'), false)
  })
})

describe('engine state', () => {
  it('parses a complete state document', () => {
    const state = parseEngineState({
      schemaVersion: 1,
      channel: 'nightly',
      tag: '2026.10.26',
      version: '2026.10.26',
      asset: 'yt-dlp_linux',
      sha256: 'a'.repeat(64),
      updatedAt: '2026-11-15T00:00:00.000Z',
      rejected: [{tag: '2026.10.25', asset: 'yt-dlp_linux', reason: 'bad', at: '2026-11-14T00:00:00.000Z'}],
    })
    assert.equal(state.channel, 'nightly')
    assert.equal(state.rejected.length, 1)
  })

  it('defaults missing optional fields and rejects broken documents', () => {
    assert.deepEqual(parseEngineState({schemaVersion: 1, channel: 'stable'}), {
      schemaVersion: 1,
      channel: 'stable',
      rejected: [],
    })
    assert.throws(() => parseEngineState({schemaVersion: 2, channel: 'stable'}), /schemaVersion/)
    assert.throws(() => parseEngineState({schemaVersion: 1, channel: 'beta'}), /channel/)
    assert.throws(() => parseEngineState({schemaVersion: 1, channel: 'stable', rejected: 'x'}), /rejected/)
  })

  it('returns the default state when the file is absent', async () => {
    assert.deepEqual(await loadEngineState(), {schemaVersion: 1, channel: 'stable', rejected: []})
    assert.equal(engineStatePath(), path.join(temp, '.herlink', 'engine.json'))
  })
})

describe('checksums and zip extraction', () => {
  it('parses GNU-style checksum lines with one or two spaces', () => {
    const sums = parseChecksums(
      `${'a'.repeat(64)}  yt-dlp_linux\n${'b'.repeat(64)} *yt-dlp.exe\nnot a line\n`,
    )
    assert.equal(sums.get('yt-dlp_linux'), 'a'.repeat(64))
    assert.equal(sums.get('yt-dlp.exe'), 'b'.repeat(64))
  })

  it('extracts a deflated yt-dlp binary and checks its CRC', () => {
    const data = Buffer.from(script('2026.10.26'))
    assert.deepEqual(extractZipBinary(makeZip('yt-dlp_linux_armv7l', data, 8)), data)
  })

  it('extracts a stored yt-dlp binary', () => {
    const data = Buffer.from(script('2026.10.26'))
    assert.deepEqual(extractZipBinary(makeZip('yt-dlp_linux_armv7l', data, 0)), data)
  })

  it('rejects a zip without yt-dlp', () => {
    assert.throws(() => extractZipBinary(makeZip('other', Buffer.from('x'))), /does not contain/)
  })

  it('rejects a corrupt zip entry', () => {
    const zip = makeZip('yt-dlp', Buffer.from(script('2026.10.26')))
    zip[30 + Buffer.byteLength('yt-dlp')] ^= 0xff
    assert.throws(() => extractZipBinary(zip), /checksum|invalid|end-of-central|unexpected/)
  })
})

describe('fetchEngineRelease', () => {
  it('loads the latest release for a channel from GitHub', async () => {
    const fetchImpl = fakeFetch({tag: '2026.10.26', binary: Buffer.from('x')})
    const release = await fetchEngineRelease('stable', fetchImpl)
    assert.equal(release.tag, '2026.10.26')
    assert.equal(release.channel, 'stable')
    assert.equal(release.assets.length, 2)
  })

  it('reports network and payload failures', async () => {
    await assert.rejects(
      fetchEngineRelease('stable', async () => new Response('no', {status: 500})),
      /GitHub returned 500/,
    )
    await assert.rejects(
      fetchEngineRelease('stable', async () => new Response('{}', {status: 200})),
      /missing tag_name/,
    )
  })
})

describe('updateEngine', () => {
  it('downloads, verifies, health-checks and atomically installs a release', {skip: posixShell}, async () => {
    const old = '2026.09.01'
    const next = '2026.10.26'
    await writeExecutable(engineBinaryPath(), old)
    const binary = Buffer.from(script(next))
    const result = await updateEngine({
      platform: 'linux',
      arch: 'x64',
      fetchImpl: fakeFetch({tag: next, binary}),
    })
    assert.equal(result.kind, 'updated')
    if (result.kind !== 'updated') return
    assert.equal(result.version, next)
    assert.equal(await fs.readFile(engineBinaryPath(), 'utf8'), script(next))
    const state = await loadEngineState()
    assert.equal(state.tag, next)
    assert.equal(state.sha256, createHash('sha256').update(binary).digest('hex'))
    assert.equal(state.rejected.length, 0)
  })

  it('does nothing when the installed version already matches', {skip: posixShell}, async () => {
    const tag = '2026.10.26'
    await writeExecutable(engineBinaryPath(), tag)
    const stats = {downloads: 0}
    const result = await updateEngine({
      platform: 'linux',
      arch: 'x64',
      fetchImpl: fakeFetch({tag, binary: Buffer.from(script(tag))}, stats),
    })
    assert.equal(result.kind, 'current')
    assert.equal(stats.downloads, 0)
  })

  it('rejects a release whose binary cannot answer --version with its tag', async () => {
    const old = '2026.09.01'
    await writeExecutable(engineBinaryPath(), old)
    const bad = Buffer.from(script('2026.10.25'))
    const result = await updateEngine({
      platform: 'linux',
      arch: 'x64',
      fetchImpl: fakeFetch({tag: '2026.10.26', binary: bad}),
    })
    assert.equal(result.kind, 'rejected')
    assert.equal(await fs.readFile(engineBinaryPath(), 'utf8'), script(old))
    const state = await loadEngineState()
    assert.equal(state.rejected[0]?.tag, '2026.10.26')

    const stats = {downloads: 0}
    const again = await updateEngine({
      platform: 'linux',
      arch: 'x64',
      fetchImpl: fakeFetch({tag: '2026.10.26', binary: bad}, stats),
    })
    assert.equal(again.kind, 'rejected')
    assert.equal(stats.downloads, 0)
  })

  it('leaves the old binary in place when the checksum does not match', async () => {
    const old = '2026.09.01'
    await writeExecutable(engineBinaryPath(), old)
    const result = await updateEngine({
      platform: 'linux',
      arch: 'x64',
      fetchImpl: fakeFetch({
        tag: '2026.10.26',
        binary: Buffer.from(script('2026.10.26')),
        checksums: `${'0'.repeat(64)}  yt-dlp_linux\n`,
      }),
    })
    assert.equal(result.kind, 'failed')
    if (result.kind !== 'failed') return
    assert.equal(result.reason, 'checksum')
    assert.equal(await fs.readFile(engineBinaryPath(), 'utf8'), script(old))
  })

  it('removes the staging binary when the atomic swap fails', {skip: posixShell}, async () => {
    await writeExecutable(engineBinaryPath(), '2026.09.01')
    const realRename = fs.rename.bind(fs)
    const renameMock = mock.method(fs, 'rename', async (from: string, to: string) => {
      if (String(from).includes('yt-dlp.new-') && String(to) === engineBinaryPath()) throw new Error('swap failed')
      return realRename(from, to)
    })
    try {
      const result = await updateEngine({
        platform: 'linux',
        arch: 'x64',
        fetchImpl: fakeFetch({tag: '2026.10.26', binary: Buffer.from(script('2026.10.26'))}),
      })
      assert.equal(result.kind, 'failed')
      const files = await fs.readdir(path.dirname(engineBinaryPath()))
      assert.deepEqual(files, ['yt-dlp'], 'no staging binary may survive a failed swap')
    } finally {
      renameMock.mock.restore()
    }
  })

  it('skips Termux, unsupported platforms and a busy lock', async () => {
    process.env.PREFIX = '/data/data/com.termux/files/usr'
    process.env.ANDROID_ROOT = '/system'
    assert.deepEqual(await updateEngine(), {kind: 'skipped', reason: 'termux'})
    delete process.env.PREFIX
    delete process.env.ANDROID_ROOT

    assert.deepEqual(await updateEngine({platform: 'aix', arch: 'x64'}), {
      kind: 'skipped',
      reason: 'unsupported',
    })

    await fs.mkdir(path.dirname(engineLockPath()), {recursive: true})
    await fs.writeFile(engineLockPath(), 'busy')
    assert.deepEqual(await updateEngine({platform: 'linux', arch: 'x64', lockWaitMs: 0}), {
      kind: 'skipped',
      reason: 'locked',
      binary: engineBinaryPath(),
    })
  })

  it('reports an asset missing from the release', async () => {
    await writeExecutable(engineBinaryPath(), '2026.09.01')
    const result = await updateEngine({
      platform: 'linux',
      arch: 'x64',
      fetchImpl: fakeFetch({tag: '2026.10.26', binary: Buffer.from('x'), assetName: 'yt-dlp_macos'}),
    })
    assert.equal(result.kind, 'failed')
    if (result.kind !== 'failed') return
    assert.equal(result.reason, 'asset')
  })
})

describe('readEngineStatus', () => {
  it('prefers a PATH install over the bundled copy', {skip: posixShell}, async () => {
    const pathBin = path.join(temp, 'path-bin')
    await writeExecutable(path.join(pathBin, 'yt-dlp'), '2026.08.01')
    process.env.PATH = pathBin
    await writeExecutable(engineBinaryPath(), '2026.09.01')
    const status = await readEngineStatus()
    assert.equal(status.active?.source, 'path')
    assert.equal(status.active?.version, '2026.08.01')
    assert.equal(status.bundled.version, '2026.09.01')
  })

  it('reports the bundled copy when there is no PATH install', {skip: posixShell}, async () => {
    process.env.PATH = path.join(temp, 'empty-bin')
    await writeExecutable(engineBinaryPath(), '2026.09.01')
    const status = await readEngineStatus()
    assert.equal(status.active?.source, 'bundled')
    assert.equal(status.active?.version, '2026.09.01')
  })

  it('reports no active binary when neither exists', async () => {
    process.env.PATH = path.join(temp, 'empty-bin')
    const status = await readEngineStatus()
    assert.equal(status.active, undefined)
    assert.equal(status.bundled.exists, false)
  })
})
