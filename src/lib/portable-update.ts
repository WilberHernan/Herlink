import {createHash} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {inflateRawSync} from 'node:zlib'
import {parseVersion, type PortableAsset} from './app-update.js'

/**
 * Applying the portable Windows update (9.9).
 *
 * The release zip is the whole install: `dist/`, `node_modules/`, the
 * manifest, and the two launchers. I download it, check it against the
 * SHA-256 digest GitHub published for the asset, extract it with my own
 * reader that refuses anything a hostile archive would try (traversal,
 * absolute paths, symlinks, zip bombs, lying CRCs), confirm the staged tree
 * really is the version I asked for, and only then swap files into the
 * install root — with a full mirror of the old files kept until the swap
 * completes, so any failure lands back on the working install.
 */

export type BinaryFetch = (
  url: string,
  init?: {headers?: Record<string, string>; signal?: AbortSignal},
) => Promise<{ok: boolean; status: number; arrayBuffer: () => Promise<ArrayBuffer>}>

export type PortablePhase = 'downloading' | 'verifying' | 'installing' | 'exeKept'

export type PortableApplyResult =
  | {ok: true; version: string}
  | {ok: false; step: string; reason: string}

const DOWNLOAD_TIMEOUT_MS = 120_000
// A release zip is a few megabytes; these caps exist so a decompression bomb
// is refused by arithmetic before it is refused by a full disk.
const MAX_ENTRIES = 20_000
const MAX_ENTRY_BYTES = 256 * 1024 * 1024
const MAX_TOTAL_BYTES = 512 * 1024 * 1024

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

export function crc32(data: Buffer): number {
  let crc = 0xffffffff
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

export function sha256Hex(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

type ZipEntry = {
  name: string
  method: number
  crc: number
  compressedSize: number
  uncompressedSize: number
  externalAttrs: number
  localOffset: number
}

function failZip(reason: string): never {
  throw new Error(`invalid portable zip: ${reason}`)
}

function readU16(buf: Buffer, at: number, what: string): number {
  if (at < 0 || at + 2 > buf.length) failZip(`${what} runs past the archive`)
  return buf.readUInt16LE(at)
}

function readU32(buf: Buffer, at: number, what: string): number {
  if (at < 0 || at + 4 > buf.length) failZip(`${what} runs past the archive`)
  return buf.readUInt32LE(at)
}

function centralDirectory(buf: Buffer): ZipEntry[] {
  // The end-of-central-directory record sits at the very end, optionally
  // followed by a comment of at most 64 KiB.
  const scanFrom = Math.max(0, buf.length - (65_536 + 22))
  let eocd = -1
  for (let at = buf.length - 22; at >= scanFrom; at--) {
    if (buf.readUInt32LE(at) === 0x06054b50) {
      eocd = at
      break
    }
  }
  if (eocd < 0) failZip('no end-of-central-directory record')
  const count = readU16(buf, eocd + 10, 'entry count')
  const directorySize = readU32(buf, eocd + 12, 'central directory size')
  const directoryOffset = readU32(buf, eocd + 16, 'central directory offset')
  if (count > MAX_ENTRIES) failZip(`too many entries (${count})`)
  if (directoryOffset > buf.length || directorySize > buf.length) {
    failZip('central directory points outside the archive')
  }

  const entries: ZipEntry[] = []
  let at = directoryOffset
  for (let i = 0; i < count; i++) {
    if (readU32(buf, at, 'central directory') !== 0x02014b50) failZip('corrupt central directory')
    const method = readU16(buf, at + 10, 'entry method')
    const crc = readU32(buf, at + 16, 'entry crc')
    const compressedSize = readU32(buf, at + 20, 'entry compressed size')
    const uncompressedSize = readU32(buf, at + 24, 'entry uncompressed size')
    const nameLength = readU16(buf, at + 28, 'entry name length')
    const extraLength = readU16(buf, at + 30, 'entry extra length')
    const commentLength = readU16(buf, at + 32, 'entry comment length')
    const externalAttrs = readU32(buf, at + 38, 'entry attributes')
    const localOffset = readU32(buf, at + 42, 'entry local header offset')
    const nameStart = at + 46
    if (nameStart + nameLength > buf.length) failZip('entry name runs past the archive')
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      failZip('zip64 entries are not supported')
    }
    entries.push({
      name: buf.toString('utf8', nameStart, nameStart + nameLength),
      method,
      crc,
      compressedSize,
      uncompressedSize,
      externalAttrs,
      localOffset,
    })
    at = nameStart + nameLength + extraLength + commentLength
  }
  return entries
}

/** One entry name, proven to stay inside the destination directory. */
function safeTarget(destDir: string, name: string): {target: string; directory: boolean} {
  if (name.includes('\\') || name.includes('\0')) failZip(`unsafe entry name ${JSON.stringify(name)}`)
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) failZip(`absolute entry name ${JSON.stringify(name)}`)
  const directory = name.endsWith('/')
  const parts = name.split('/').filter(part => part !== '' && part !== '.')
  if (parts.length === 0) failZip('empty entry name')
  if (parts.some(part => part === '..')) failZip(`entry escapes the install: ${JSON.stringify(name)}`)
  const root = path.resolve(destDir)
  const target = path.resolve(root, ...parts)
  if (target !== root && !target.startsWith(root + path.sep)) {
    failZip(`entry escapes the install: ${JSON.stringify(name)}`)
  }
  return {target, directory}
}

function entryData(buf: Buffer, entry: ZipEntry): Buffer {
  const at = entry.localOffset
  if (readU32(buf, at, 'local header') !== 0x04034b50) failZip('corrupt local header')
  const nameLength = readU16(buf, at + 26, 'local name length')
  const extraLength = readU16(buf, at + 28, 'local extra length')
  const start = at + 30 + nameLength + extraLength
  const end = start + entry.compressedSize
  if (start > buf.length || end > buf.length) failZip('entry data runs past the archive')
  const compressed = buf.subarray(start, end)
  let data: Buffer
  if (entry.method === 0) {
    data = Buffer.from(compressed)
  } else if (entry.method === 8) {
    try {
      data = inflateRawSync(compressed)
    } catch {
      failZip(`entry ${JSON.stringify(entry.name)} does not inflate`)
    }
  } else {
    failZip(`entry ${JSON.stringify(entry.name)} uses unsupported compression ${entry.method}`)
  }
  if (data.length !== entry.uncompressedSize) {
    failZip(`entry ${JSON.stringify(entry.name)} has the wrong size`)
  }
  if (crc32(data) !== entry.crc) failZip(`entry ${JSON.stringify(entry.name)} fails its CRC`)
  return data
}

/**
 * Extracts a release zip into `destDir`, refusing traversal, absolute or
 * drive paths, symlinks, oversized entries and anything whose CRC or size
 * does not match the central directory. I read the archive myself instead
 * of shelling to a system unzip: what gets written is exactly what was
 * checked, on every platform, with no external tool to trust.
 */
export function extractZipSafely(buffer: Buffer, destDir: string): void {
  const entries = centralDirectory(buffer)
  let total = 0
  for (const entry of entries) {
    if (entry.uncompressedSize > MAX_ENTRY_BYTES) {
      failZip(`entry ${JSON.stringify(entry.name)} is too large`)
    }
    total += entry.uncompressedSize
    if (total > MAX_TOTAL_BYTES) failZip('the archive expands past the size limit')
    // A symlink in an install zip is never legitimate: the unix mode in the
    // external attributes says so even where the host would follow it.
    const unixMode = entry.externalAttrs >>> 16
    if ((unixMode & 0o170000) === 0o120000) failZip(`entry ${JSON.stringify(entry.name)} is a symlink`)
  }
  fs.mkdirSync(destDir, {recursive: true})
  for (const entry of entries) {
    const {target, directory} = safeTarget(destDir, entry.name)
    if (directory) {
      fs.mkdirSync(target, {recursive: true})
      continue
    }
    const data = entryData(buffer, entry)
    fs.mkdirSync(path.dirname(target), {recursive: true})
    const unixMode = entry.externalAttrs >>> 16
    const mode = (unixMode & 0o170000) !== 0 && (unixMode & 0o777) !== 0 ? unixMode & 0o777 : 0o644
    fs.writeFileSync(target, data, {mode})
  }
}

/**
 * Locates the install inside extracted contents and proves it is the
 * version asked for: herlink's manifest, the exact version, and a built
 * CLI. The release workflow zips one top folder (`herlink/`), so both the
 * flat and the nested shape are accepted — nothing else is.
 */
export function validateStagedPortable(extractDir: string, expectedVersion: string): string {
  const expected = parseVersion(expectedVersion)
  if (!expected) throw new Error(`invalid target version ${JSON.stringify(expectedVersion)}`)
  for (const root of [extractDir, path.join(extractDir, 'herlink')]) {
    const manifest = path.join(root, 'package.json')
    if (!fs.existsSync(manifest) || !fs.existsSync(path.join(root, 'dist', 'cli.js'))) continue
    let pkg: {name?: unknown; version?: unknown}
    try {
      pkg = JSON.parse(fs.readFileSync(manifest, 'utf8')) as {name?: unknown; version?: unknown}
    } catch {
      continue
    }
    if (pkg.name !== 'herlink' || typeof pkg.version !== 'string') continue
    const staged = parseVersion(pkg.version)
    if (staged && staged.major === expected.major && staged.minor === expected.minor && staged.patch === expected.patch) {
      return root
    }
    throw new Error(
      `staged package is version ${typeof pkg.version === 'string' ? pkg.version : 'unknown'}, expected ${expectedVersion}`,
    )
  }
  throw new Error('the archive does not contain a herlink install')
}

// The files a portable install consists of. Anything else already inside the
// install folder belongs to the user and stays exactly where it is.
const INSTALL_ENTRIES = ['dist', 'node_modules', 'package.json', 'LICENSE', 'herlink.cmd', 'herlink.exe']

function errorCode(error: unknown): string {
  return error !== null && typeof error === 'object' && 'code' in error
    ? String((error as {code?: unknown}).code ?? '')
    : ''
}

/**
 * Swaps the staged install into `installRoot`. Every replaced entry is first
 * mirrored into a sibling backup; a failure anywhere restores the mirror, so
 * the install is never left half new. The one file I cannot always replace
 * is `herlink.exe` itself while it is the running launcher: Windows locks a
 * running executable, and the launcher is a version-blind doorway to
 * `dist/cli.js`, so keeping the old one is safe and honest — I say so via
 * the `exeKept` phase instead of pretending.
 */
export function swapPortableInstall(
  stagedRoot: string,
  installRoot: string,
  onPhase?: (phase: PortablePhase) => void,
  platform: NodeJS.Platform = process.platform,
): void {
  const backupDir = path.join(
    path.dirname(installRoot),
    `.herlink-backup-${process.pid}-${Date.now()}`,
  )
  fs.mkdirSync(backupDir, {recursive: true})
  const backedUp: string[] = []
  const added: string[] = []
  try {
    for (const entry of INSTALL_ENTRIES) {
      const source = path.join(stagedRoot, entry)
      if (!fs.existsSync(source)) continue
      const dest = path.join(installRoot, entry)
      const backup = path.join(backupDir, entry)
      try {
        // Move the old entry out of the way before copying the new one in, so a
        // failed copy can be undone by moving the backup back. Same-volume renames
        // keep this cheap and avoid rm-then-cp partial states.
        if (fs.existsSync(dest)) {
          fs.renameSync(dest, backup)
          backedUp.push(entry)
        } else {
          added.push(entry)
        }
        fs.cpSync(source, dest, {recursive: true})
      } catch (error) {
        const lockedExe =
          entry === 'herlink.exe' &&
          platform === 'win32' &&
          ['EBUSY', 'EPERM', 'EACCES'].includes(errorCode(error))
        if (!lockedExe) throw error
        // The running launcher owns this file on Windows. Leave the old one in
        // place (it is only a doorway to dist/cli.js, which was just updated).
        if (fs.existsSync(backup) && !fs.existsSync(dest)) {
          fs.renameSync(backup, dest)
          const at = backedUp.indexOf(entry)
          if (at >= 0) backedUp.splice(at, 1)
        }
        onPhase?.('exeKept')
      }
    }
  } catch (error) {
    // Roll back every moved entry and drop any new entry that had no backup.
    // Best effort per entry: the original failure is the honest report.
    for (const entry of added) {
      try {
        fs.rmSync(path.join(installRoot, entry), {recursive: true, force: true})
      } catch {
        // keep whatever is there
      }
    }
    for (const entry of backedUp) {
      const dest = path.join(installRoot, entry)
      const backup = path.join(backupDir, entry)
      try {
        if (fs.existsSync(dest)) fs.rmSync(dest, {recursive: true, force: true})
        if (fs.existsSync(backup)) fs.renameSync(backup, dest)
      } catch {
        // keep whatever is there
      }
    }
    fs.rmSync(backupDir, {recursive: true, force: true})
    throw error
  }
  fs.rmSync(backupDir, {recursive: true, force: true})
}

/**
 * Download → verify → extract → validate → swap, stopping at the first
 * failure with the step named. Staging lives beside the install so the swap
 * is same-volume, and is always cleaned up.
 */
export async function applyPortableUpdate(options: {
  asset: PortableAsset
  version: string
  root: string
  fetchBinary?: BinaryFetch
  onPhase?: (phase: PortablePhase) => void
  platform?: NodeJS.Platform
}): Promise<PortableApplyResult> {
  const fetchBinary = options.fetchBinary ?? (fetch as BinaryFetch)
  const staging = fs.mkdtempSync(path.join(path.dirname(options.root), '.herlink-update-'))
  try {
    options.onPhase?.('downloading')
    let buffer: Buffer
    try {
      const response = await fetchBinary(options.asset.url, {
        headers: {'User-Agent': 'herlink-app-update'},
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      })
      if (!response.ok) throw new Error(`download returned ${response.status}`)
      buffer = Buffer.from(await response.arrayBuffer())
    } catch (error) {
      return {
        ok: false,
        step: 'download portable zip',
        reason: error instanceof Error ? error.message : String(error),
      }
    }

    options.onPhase?.('verifying')
    let stagedRoot: string
    try {
      if (sha256Hex(buffer) !== options.asset.sha256.toLowerCase()) {
        throw new Error('the downloaded zip does not match the release digest')
      }
      const extractDir = path.join(staging, 'extracted')
      extractZipSafely(buffer, extractDir)
      stagedRoot = validateStagedPortable(extractDir, options.version)
    } catch (error) {
      return {
        ok: false,
        step: 'verify portable zip',
        reason: error instanceof Error ? error.message : String(error),
      }
    }

    options.onPhase?.('installing')
    try {
      swapPortableInstall(stagedRoot, options.root, options.onPhase, options.platform)
    } catch (error) {
      return {
        ok: false,
        step: 'install portable files',
        reason: error instanceof Error ? error.message : String(error),
      }
    }
    return {ok: true, version: options.version}
  } finally {
    fs.rmSync(staging, {recursive: true, force: true})
  }
}
