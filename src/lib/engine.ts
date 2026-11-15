import {spawn, type ChildProcess} from 'node:child_process'
import {createHash, randomBytes} from 'node:crypto'
import {createReadStream, createWriteStream} from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {inflateRawSync} from 'node:zlib'
import {createJsonStore} from './json-store.js'
import {t} from './i18n.js'
import {isTermux} from './termux.js'

/**
 * The managed yt-dlp lifecycle.
 *
 * herlink resolves a PATH install first; only when there is none does it own a
 * copy under ~/.herlink/bin. This module is the one place that downloads,
 * validates and replaces that copy:
 *
 *  - a release is fetched from the channel's GitHub repository;
 *  - the platform asset is staged beside the target (same filesystem);
 *  - size and SHA-256 are checked against the release's SHA2-256SUMS;
 *  - a zip asset is unpacked only after its own checksum passes;
 *  - the staged binary must answer `--version` with the release tag;
 *  - only then is it renamed over the old copy, under an update lock.
 *
 * A tag that fails the health check is remembered and skipped on later runs.
 * The old binary is never touched until the new one has already proved it runs.
 */

export const ENGINE_CHANNELS = ['stable', 'nightly', 'master'] as const
export type EngineChannel = (typeof ENGINE_CHANNELS)[number]

export function isEngineChannel(value: string): value is EngineChannel {
  return (ENGINE_CHANNELS as readonly string[]).includes(value)
}

const ENGINE_REPOS: Record<EngineChannel, string> = {
  stable: 'yt-dlp/yt-dlp',
  nightly: 'yt-dlp/yt-dlp-nightly-builds',
  master: 'yt-dlp/yt-dlp-master-builds',
}

const USER_AGENT = 'herlink-engine'
const VERSION_TIMEOUT_MS = 15_000
// A slow release download can take minutes; only a truly abandoned lock is stolen.
const LOCK_STALE_MS = 60 * 60 * 1000
const LOCK_WAIT_MS = 60_000
const LOCK_RETRY_MS = 200
const MAX_REJECTED = 5
const MAX_SUMS_BYTES = 1_000_000

/** Resolved at call time: tests flip $HOME between cases. */
export function engineBinDir(): string {
  return path.join(os.homedir(), '.herlink', 'bin')
}

export function engineBinaryPath(): string {
  return path.join(engineBinDir(), process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp')
}

export function engineStatePath(): string {
  return path.join(os.homedir(), '.herlink', 'engine.json')
}

export function engineLockPath(): string {
  return path.join(os.homedir(), '.herlink', 'engine.lock')
}

export function isBundledEngine(binary: string): boolean {
  return path.dirname(binary) === engineBinDir()
}

/**
 * The standalone asset for this platform. armv7l only ships as a zip; every
 * other supported target has a raw executable, so the zip path stays rare.
 */
export function engineAssetName(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string | undefined {
  if (platform === 'win32') {
    if (arch === 'arm64') return 'yt-dlp_arm64.exe'
    if (arch === 'ia32') return 'yt-dlp_x86.exe'
    if (arch === 'x64') return 'yt-dlp.exe'
    return undefined
  }
  if (platform === 'darwin') {
    return arch === 'arm64' || arch === 'x64' ? 'yt-dlp_macos' : undefined
  }
  if (platform === 'linux') {
    if (arch === 'arm64') return 'yt-dlp_linux_aarch64'
    if (arch === 'arm') return 'yt-dlp_linux_armv7l.zip'
    if (arch === 'x64') return 'yt-dlp_linux'
    return undefined
  }
  return undefined
}

export type RejectedTag = {
  tag: string
  asset: string
  reason: string
  at: string
}

export type EngineState = {
  schemaVersion: 1
  channel: EngineChannel
  tag?: string
  version?: string
  asset?: string
  sha256?: string
  updatedAt?: string
  rejected: RejectedTag[]
}

export function emptyEngineState(): EngineState {
  return {schemaVersion: 1, channel: 'stable', rejected: []}
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalString(value: unknown, where: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new Error(`${where} must be a string`)
  return value
}

function parseRejected(value: unknown): RejectedTag[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error('rejected must be an array')
  return value.map((entry, index) => {
    if (!isRecord(entry)) throw new Error(`rejected[${index}] must be an object`)
    const tag = optionalString(entry.tag, `rejected[${index}].tag`)
    const asset = optionalString(entry.asset, `rejected[${index}].asset`)
    const reason = optionalString(entry.reason, `rejected[${index}].reason`)
    const at = optionalString(entry.at, `rejected[${index}].at`)
    if (!tag || !asset || !reason || !at) {
      throw new Error(`rejected[${index}] is missing a required field`)
    }
    return {tag, asset, reason, at}
  })
}

export function parseEngineState(value: unknown): EngineState {
  if (!isRecord(value)) throw new Error('engine.json must be an object')
  if (value.schemaVersion !== 1) throw new Error(`unsupported schemaVersion ${String(value.schemaVersion)}`)
  if (typeof value.channel !== 'string' || !isEngineChannel(value.channel)) {
    throw new Error('channel must be stable, nightly or master')
  }
  const state: EngineState = {
    schemaVersion: 1,
    channel: value.channel,
    rejected: parseRejected(value.rejected),
  }
  const tag = optionalString(value.tag, 'tag')
  const version = optionalString(value.version, 'version')
  const asset = optionalString(value.asset, 'asset')
  const sha256 = optionalString(value.sha256, 'sha256')
  const updatedAt = optionalString(value.updatedAt, 'updatedAt')
  if (tag !== undefined) state.tag = tag
  if (version !== undefined) state.version = version
  if (asset !== undefined) state.asset = asset
  if (sha256 !== undefined) state.sha256 = sha256
  if (updatedAt !== undefined) state.updatedAt = updatedAt
  return state
}

const stateStore = createJsonStore<EngineState>({
  file: engineStatePath,
  empty: emptyEngineState,
  parse: parseEngineState,
  clone: state => ({...state, rejected: state.rejected.map(entry => ({...entry}))}),
  label: 'engine state',
})

export async function loadEngineState(): Promise<EngineState> {
  return (await stateStore.load()).state
}

async function saveEngineState(mutate: (state: EngineState) => EngineState | void): Promise<void> {
  // State is a record of the binary, not the binary itself. A failed write must
  // never turn a healthy update into a broken one; the next status re-reads the
  // version from the binary.
  await stateStore.update(mutate).catch(() => {})
}

export type EngineAsset = {
  name: string
  size: number
  url: string
}

export type EngineRelease = {
  channel: EngineChannel
  tag: string
  assets: EngineAsset[]
}

type FetchImpl = typeof fetch

function releaseUrl(channel: EngineChannel): string {
  return `https://api.github.com/repos/${ENGINE_REPOS[channel]}/releases/latest`
}

function asAsset(value: unknown): EngineAsset | undefined {
  if (!isRecord(value)) return undefined
  if (typeof value.name !== 'string') return undefined
  if (typeof value.size !== 'number' || !Number.isFinite(value.size) || value.size < 0) return undefined
  if (typeof value.browser_download_url !== 'string') return undefined
  return {name: value.name, size: value.size, url: value.browser_download_url}
}

export async function fetchEngineRelease(
  channel: EngineChannel,
  fetchImpl: FetchImpl = fetch,
): Promise<EngineRelease> {
  let response: Response
  try {
    response = await fetchImpl(releaseUrl(channel), {
      headers: {Accept: 'application/vnd.github+json', 'User-Agent': USER_AGENT},
    })
  } catch (error) {
    throw new EngineError('network', error instanceof Error ? error.message : String(error))
  }
  if (!response.ok) throw new EngineError('network', `GitHub returned ${response.status}`)
  let parsed: unknown
  try {
    parsed = await response.json()
  } catch {
    throw new EngineError('network', 'GitHub returned invalid JSON')
  }
  if (!isRecord(parsed) || typeof parsed.tag_name !== 'string' || !Array.isArray(parsed.assets)) {
    throw new EngineError('network', 'GitHub release is missing tag_name or assets')
  }
  const assets: EngineAsset[] = []
  for (const entry of parsed.assets) {
    const asset = asAsset(entry)
    if (asset) assets.push(asset)
  }
  return {channel, tag: parsed.tag_name, assets}
}

export type EngineVersionResult = {
  code: number | null
  stdout: string
  stderr: string
}

function runVersion(binary: string): Promise<EngineVersionResult> {
  return new Promise(resolve => {
    let child: ChildProcess
    try {
      child = spawn(binary, ['--version'], {stdio: ['ignore', 'pipe', 'pipe']})
    } catch (error) {
      resolve({code: null, stdout: '', stderr: error instanceof Error ? error.message : String(error)})
      return
    }
    let stdout = ''
    let stderr = ''
    const killTimer = setTimeout(() => child.kill(), VERSION_TIMEOUT_MS)
    killTimer.unref()
    child.stdout?.on('data', chunk => (stdout += chunk))
    child.stderr?.on('data', chunk => (stderr += chunk))
    child.on('error', error => {
      clearTimeout(killTimer)
      resolve({code: null, stdout, stderr: error.message})
    })
    child.on('close', code => {
      clearTimeout(killTimer)
      resolve({code, stdout, stderr})
    })
  })
}

/** First line of `--version`, or undefined when the binary cannot answer. */
export async function engineVersion(binary: string): Promise<string | undefined> {
  const result = await runVersion(binary)
  if (result.code !== 0) return undefined
  const version = result.stdout.trim().split(/\r?\n/, 1)[0]?.trim()
  return version || undefined
}

async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** GNU-style SHA2-256SUMS: `<hex>  <name>`, two spaces or one space + `*`. */
export function parseChecksums(raw: string): Map<string, string> {
  const sums = new Map<string, string>()
  for (const line of raw.split(/\r?\n/)) {
    const match = /^([a-f0-9]{64})\s+\*?(.+)$/i.exec(line.trim())
    if (match) sums.set(match[2]!.trim(), match[1]!.toLowerCase())
  }
  return sums
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let value = n
    for (let bit = 0; bit < 8; bit++) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[n] = value >>> 0
  }
  return table
})()

function crc32(data: Buffer): number {
  let value = 0xffffffff
  for (const byte of data) value = CRC_TABLE[(value ^ byte) & 0xff]! ^ (value >>> 8)
  return (value ^ 0xffffffff) >>> 0
}

/**
 * Extract one regular file from a zip in memory. The release zip is small
 * enough for the one platform that needs it, and parsing it here avoids a
 * runtime dependency on `unzip`, which Termux and Windows do not guarantee.
 */
export function extractZipBinary(zip: Buffer): Buffer {
  let eocd = -1
  for (let offset = zip.length - 22; offset >= Math.max(0, zip.length - 65_557); offset--) {
    if (zip.readUInt32LE(offset) === 0x06054b50) {
      eocd = offset
      break
    }
  }
  if (eocd < 0) throw new EngineError('checksum', 'zip has no end-of-central-directory')
  const entries = zip.readUInt16LE(eocd + 10)
  let offset = zip.readUInt32LE(eocd + 16)
  for (let index = 0; index < entries; index++) {
    if (zip.readUInt32LE(offset) !== 0x02014b50) {
      throw new EngineError('checksum', 'zip central directory is invalid')
    }
    const method = zip.readUInt16LE(offset + 10)
    const expectedCrc = zip.readUInt32LE(offset + 16)
    const compressedSize = zip.readUInt32LE(offset + 20)
    const uncompressedSize = zip.readUInt32LE(offset + 24)
    const nameLength = zip.readUInt16LE(offset + 28)
    const extraLength = zip.readUInt16LE(offset + 30)
    const commentLength = zip.readUInt16LE(offset + 32)
    const localOffset = zip.readUInt32LE(offset + 42)
    const name = zip.toString('utf8', offset + 46, offset + 46 + nameLength)
    const base = path.basename(name)
    // The armv7l zip stores the executable as `yt-dlp_linux_armv7l`, not
    // `yt-dlp`; accept any top-level yt-dlp* entry so the real archive works.
    const binaryEntry = name === base && !base.endsWith('.sig') && (base === 'yt-dlp' || base.startsWith('yt-dlp_'))
    if (binaryEntry) {
      if (zip.readUInt32LE(localOffset) !== 0x04034b50) {
        throw new EngineError('checksum', 'zip local header is invalid')
      }
      const localName = zip.readUInt16LE(localOffset + 26)
      const localExtra = zip.readUInt16LE(localOffset + 28)
      const start = localOffset + 30 + localName + localExtra
      const compressed = zip.subarray(start, start + compressedSize)
      let data: Buffer
      if (method === 0) data = Buffer.from(compressed)
      else if (method === 8) data = inflateRawSync(compressed)
      else throw new EngineError('checksum', `zip compression method ${method} is unsupported`)
      if (data.length !== uncompressedSize) {
        throw new EngineError('checksum', 'zip entry size does not match the archive')
      }
      if (crc32(data) !== expectedCrc) throw new EngineError('checksum', 'zip entry checksum failed')
      return data
    }
    offset += 46 + nameLength + extraLength + commentLength
  }
  throw new EngineError('checksum', 'zip does not contain yt-dlp')
}

class EngineError extends Error {
  constructor(
    public readonly code: 'network' | 'checksum' | 'health' | 'io' | 'asset',
    message: string,
  ) {
    super(message)
    this.name = 'EngineError'
  }
}

export type EngineUpdateResult =
  | {kind: 'updated'; channel: EngineChannel; tag: string; version: string; binary: string}
  | {kind: 'current'; channel: EngineChannel; tag: string; version: string; binary: string}
  | {kind: 'rejected'; channel: EngineChannel; tag: string; reason: string; binary?: string}
  | {kind: 'skipped'; reason: 'termux' | 'unsupported' | 'locked'; binary?: string}
  | {
      kind: 'failed'
      reason: 'network' | 'checksum' | 'health' | 'io' | 'asset' | 'aborted'
      message: string
      binary?: string
    }

export type UpdateEngineOptions = {
  channel?: EngineChannel
  signal?: AbortSignal
  onStatus?: (message: string) => void
  /** Test seam; production uses global fetch. */
  fetchImpl?: FetchImpl
  /** Test seam; 0 makes a busy lock fail immediately. */
  lockWaitMs?: number
  platform?: NodeJS.Platform
  arch?: string
}

type LockHandle = {release: () => Promise<void>}

async function acquireEngineLock(waitMs: number): Promise<LockHandle | undefined> {
  const lock = engineLockPath()
  await fs.mkdir(path.dirname(lock), {recursive: true, mode: 0o700})
  await fs.chmod(path.dirname(lock), 0o700).catch(() => {})
  const started = Date.now()
  for (;;) {
    try {
      const handle = await fs.open(lock, 'wx', 0o600)
      try {
        await handle.writeFile(`${JSON.stringify({pid: process.pid, startedAt: new Date().toISOString()})}\n`)
      } catch (error) {
        await handle.close().catch(() => {})
        await fs.rm(lock, {force: true}).catch(() => {})
        throw error
      }
      return {
        release: async () => {
          await handle.close().catch(() => {})
          await fs.rm(lock, {force: true}).catch(() => {})
        },
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      try {
        const stat = await fs.stat(lock)
        if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
          await fs.rm(lock, {force: true})
          continue
        }
      } catch {
        continue
      }
      if (Date.now() - started >= waitMs) return undefined
      await new Promise(resolve => setTimeout(resolve, LOCK_RETRY_MS))
    }
  }
}

async function fetchText(url: string, fetchImpl: FetchImpl): Promise<string> {
  let response: Response
  try {
    response = await fetchImpl(url, {headers: {'User-Agent': USER_AGENT}})
  } catch (error) {
    throw new EngineError('network', error instanceof Error ? error.message : String(error))
  }
  if (!response.ok) throw new EngineError('network', `download returned ${response.status}`)
  const text = await response.text()
  if (text.length > MAX_SUMS_BYTES) throw new EngineError('checksum', 'checksum file is too large')
  return text
}

async function downloadAsset(
  asset: EngineAsset,
  destination: string,
  fetchImpl: FetchImpl,
  signal?: AbortSignal,
): Promise<void> {
  let response: Response
  try {
    response = await fetchImpl(asset.url, {headers: {'User-Agent': USER_AGENT}, signal})
  } catch (error) {
    if (signal?.aborted) throw new EngineError('io', 'aborted')
    throw new EngineError('network', error instanceof Error ? error.message : String(error))
  }
  if (!response.ok || !response.body) {
    throw new EngineError('network', `download returned ${response.status}`)
  }
  try {
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(destination, {mode: 0o600}), {signal})
  } catch (error) {
    if (signal?.aborted) throw new EngineError('io', 'aborted')
    throw new EngineError('io', error instanceof Error ? error.message : String(error))
  }
  const stat = await fs.stat(destination)
  if (stat.size !== asset.size) {
    throw new EngineError('checksum', `downloaded ${stat.size} bytes, expected ${asset.size}`)
  }
}

async function stageBinary(
  release: EngineRelease,
  asset: EngineAsset,
  fetchImpl: FetchImpl,
  signal?: AbortSignal,
): Promise<{binary: string; sha256: string}> {
  const dir = engineBinDir()
  await fs.mkdir(dir, {recursive: true, mode: 0o700})
  await fs.chmod(dir, 0o700).catch(() => {})
  const nonce = `${process.pid}-${Date.now()}-${randomBytes(4).toString('hex')}`
  const extension = path.extname(engineBinaryPath())
  const staged = path.join(dir, `yt-dlp.new-${nonce}${extension}`)
  const download = path.join(dir, `yt-dlp.download-${nonce}`)
  let keepDownload = false
  try {
    const sumsAsset = release.assets.find(entry => entry.name === 'SHA2-256SUMS')
    if (!sumsAsset) throw new EngineError('asset', 'release has no SHA2-256SUMS')
    const sums = parseChecksums(await fetchText(sumsAsset.url, fetchImpl))
    const expected = sums.get(asset.name)
    if (!expected) throw new EngineError('checksum', `no checksum for ${asset.name}`)
    await downloadAsset(asset, download, fetchImpl, signal)
    const actual = await sha256File(download)
    if (actual !== expected) throw new EngineError('checksum', `checksum mismatch for ${asset.name}`)

    if (asset.name.endsWith('.zip')) {
      const binary = extractZipBinary(await fs.readFile(download))
      await fs.writeFile(staged, binary, {mode: 0o600})
      await fs.rm(download, {force: true})
    } else {
      await fs.rename(download, staged)
      keepDownload = true
    }
    await fs.chmod(staged, 0o755)
    return {binary: staged, sha256: actual}
  } catch (error) {
    if (!keepDownload) await fs.rm(download, {force: true}).catch(() => {})
    await fs.rm(staged, {force: true}).catch(() => {})
    throw error
  }
}

function rejectedFor(state: EngineState, tag: string, asset: string): RejectedTag | undefined {
  return state.rejected.find(entry => entry.tag === tag && entry.asset === asset)
}

function rememberRejected(state: EngineState, entry: RejectedTag): RejectedTag[] {
  return [...state.rejected.filter(item => !(item.tag === entry.tag && item.asset === entry.asset)), entry].slice(
    -MAX_REJECTED,
  )
}

export async function updateEngine(options: UpdateEngineOptions = {}): Promise<EngineUpdateResult> {
  if (isTermux()) return {kind: 'skipped', reason: 'termux'}
  const assetName = engineAssetName(options.platform, options.arch)
  if (!assetName) return {kind: 'skipped', reason: 'unsupported'}

  const lock = await acquireEngineLock(options.lockWaitMs ?? LOCK_WAIT_MS)
  if (!lock) return {kind: 'skipped', reason: 'locked', binary: engineBinaryPath()}
  try {
    const state = await loadEngineState()
    const channel = options.channel ?? state.channel
    const fetchImpl = options.fetchImpl ?? fetch
    const release = await fetchEngineRelease(channel, fetchImpl)
    const asset = release.assets.find(entry => entry.name === assetName)
    if (!asset) {
      return {kind: 'failed', reason: 'asset', message: `release has no asset ${assetName}`, binary: engineBinaryPath()}
    }

    const binary = engineBinaryPath()
    const current = await engineVersion(binary)
    if (current === release.tag) {
      await saveEngineState(state => {
        state.channel = channel
        state.tag = release.tag
        state.version = current
        state.asset = assetName
        state.updatedAt = new Date().toISOString()
      })
      return {kind: 'current', channel, tag: release.tag, version: current, binary}
    }

    const rejected = rejectedFor(state, release.tag, assetName)
    if (rejected) {
      return {kind: 'rejected', channel, tag: release.tag, reason: rejected.reason, binary: current ? binary : undefined}
    }

    options.onStatus?.(t('engine.downloading', {tag: release.tag}))
    const staged = await stageBinary(release, asset, fetchImpl, options.signal)
    let version = ''
    try {
      const health = await runVersion(staged.binary)
      version = health.code === 0 ? health.stdout.trim().split(/\r?\n/, 1)[0]?.trim() ?? '' : ''
      if (health.code !== 0 || version !== release.tag) {
        await fs.rm(staged.binary, {force: true}).catch(() => {})
        const reason = health.code !== 0
          ? `--version exited ${String(health.code)}`
          : `--version returned ${version || 'no output'}, expected ${release.tag}`
        await saveEngineState(state => {
          state.rejected = rememberRejected(state, {
            tag: release.tag,
            asset: assetName,
            reason,
            at: new Date().toISOString(),
          })
        })
        return {kind: 'rejected', channel, tag: release.tag, reason, binary: current ? binary : undefined}
      }

      await fs.rename(staged.binary, binary)
    } catch (error) {
      // A failed swap must not leave a staging binary behind.
      await fs.rm(staged.binary, {force: true}).catch(() => {})
      throw error
    }
    await saveEngineState(state => {
      state.channel = channel
      state.tag = release.tag
      state.version = version
      state.asset = assetName
      state.sha256 = staged.sha256
      state.updatedAt = new Date().toISOString()
      state.rejected = state.rejected.filter(entry => !(entry.tag === release.tag && entry.asset === assetName))
    })
    options.onStatus?.(t('engine.updated', {version}))
    return {kind: 'updated', channel, tag: release.tag, version, binary}
  } catch (error) {
    if (options.signal?.aborted) {
      return {kind: 'failed', reason: 'aborted', message: 'aborted', binary: engineBinaryPath()}
    }
    if (error instanceof EngineError) {
      return {kind: 'failed', reason: error.code, message: error.message, binary: engineBinaryPath()}
    }
    return {
      kind: 'failed',
      reason: 'io',
      message: error instanceof Error ? error.message : String(error),
      binary: engineBinaryPath(),
    }
  } finally {
    await lock.release()
  }
}

export type EngineStatus = {
  active?: {binary: string; source: 'path' | 'bundled'; version?: string}
  bundled: {binary: string; exists: boolean; version?: string}
  state: EngineState
}

export async function readEngineStatus(): Promise<EngineStatus> {
  const bundledBinary = engineBinaryPath()
  let bundledExists = true
  try {
    await fs.access(bundledBinary)
  } catch {
    bundledExists = false
  }
  const bundledVersion = bundledExists ? await engineVersion(bundledBinary) : undefined
  const pathVersion = await engineVersion('yt-dlp')
  const active = pathVersion
    ? {binary: 'yt-dlp', source: 'path' as const, version: pathVersion}
    : bundledVersion
      ? {binary: bundledBinary, source: 'bundled' as const, version: bundledVersion}
      : undefined
  return {
    ...(active ? {active} : {}),
    bundled: {binary: bundledBinary, exists: bundledExists, ...(bundledVersion ? {version: bundledVersion} : {})},
    state: await loadEngineState(),
  }
}
