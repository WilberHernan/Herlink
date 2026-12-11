import {randomBytes} from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

/**
 * Storage safety (Phase 3.2). Every check takes its filesystem operations as
 * injectable dependencies: the TUI and the scriptable path share the same
 * decisions, and the tests can simulate a full or read-only disk without
 * touching the real one.
 */

/** Floor for a batch preflight; the real download size is unknown until probe. */
export const MIN_FREE_BYTES = 256 * 1024 * 1024

export interface StorageDeps {
  statfs?: (dir: string) => Promise<{bsize: number; bavail: number}>
  mkdir?: (dir: string, options: {recursive: true}) => Promise<unknown>
  writeFile?: (file: string, data: string) => Promise<void>
  unlink?: (file: string) => Promise<void>
  realpath?: (target: string) => Promise<string>
  randomId?: () => string
}

export type StorageIssue = 'notWritable' | 'lowSpace'

export interface StorageResult {
  dir: string
  realPath: string
  availableBytes: number
  usedFallback: boolean
  issue?: StorageIssue
}

export interface PrepareOptions {
  requiredBytes?: number
  /** An explicit -o must never be silently replaced (REQ-004). */
  allowFallback?: boolean
  home?: string
  deps?: StorageDeps
}

/** bavail, not bfree: reserved blocks are not available to the download. */
export async function availableBytes(dir: string, deps: StorageDeps = {}): Promise<number> {
  const statfs = deps.statfs ?? fs.statfs
  const {bsize, bavail} = await statfs(dir)
  return bsize * bavail
}

/**
 * A real write probe, not just access(W_OK): root bypasses mode bits, and a
 * mounted read-only directory can still report W_OK. The probe file is removed
 * even when the write fails, so a failed check leaves no debris behind.
 */
export async function isWritable(dir: string, deps: StorageDeps = {}): Promise<boolean> {
  const mkdir = deps.mkdir ?? fs.mkdir
  const writeFile = deps.writeFile ?? fs.writeFile
  const unlink = deps.unlink ?? fs.unlink
  const randomId = deps.randomId ?? (() => randomBytes(6).toString('hex'))
  const probe = path.join(dir, `.herlink-probe-${process.pid}-${randomId()}`)
  try {
    await mkdir(dir, {recursive: true})
    await writeFile(probe, '')
    return true
  } catch {
    return false
  } finally {
    try {
      await unlink(probe)
    } catch {
      // Best effort: a leftover probe is harmless, a failed write is not.
    }
  }
}

/** Canonical path for reporting; keep the input when the target is not there. */
export async function realPathOf(target: string, deps: StorageDeps = {}): Promise<string> {
  const realpath = deps.realpath ?? fs.realpath
  try {
    return await realpath(target)
  } catch {
    return target
  }
}

/** Last-resort destinations, all under the user's home. */
export function fallbackDirs(home = os.homedir()): string[] {
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local')
    return [path.join(home, 'Downloads'), path.join(local, 'herlink', 'downloads')]
  }
  return [path.join(home, 'Downloads'), path.join(home, '.cache', 'herlink', 'downloads')]
}

/**
 * Pick the first candidate that is writable and has enough free space. A
 * fallback is reported through `usedFallback` so the caller can say where the
 * files actually went instead of failing silently.
 */
export async function prepareStorageDir(
  preferred: string,
  options: PrepareOptions = {},
): Promise<StorageResult> {
  const deps = options.deps ?? {}
  const required = options.requiredBytes ?? MIN_FREE_BYTES
  const candidates =
    options.allowFallback === false ? [preferred] : [preferred, ...fallbackDirs(options.home)]
  let fallback: StorageResult | undefined

  for (const dir of new Set(candidates)) {
    const writable = await isWritable(dir, deps)
    let bytes = 0
    if (writable) {
      try {
        bytes = await availableBytes(dir, deps)
      } catch {
        bytes = 0
      }
    }
    const issue: StorageIssue | undefined = !writable
      ? 'notWritable'
      : bytes < required
        ? 'lowSpace'
        : undefined
    const result: StorageResult = {
      dir,
      realPath: await realPathOf(dir, deps),
      availableBytes: bytes,
      usedFallback: fallback !== undefined,
      ...(issue ? {issue} : {}),
    }
    if (!issue) return result
    fallback = result
  }

  // The set always contains at least the preferred directory.
  return fallback!
}
