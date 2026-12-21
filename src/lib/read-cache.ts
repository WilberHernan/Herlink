import {createHash, randomBytes} from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

/**
 * 2.3 Read cache.
 *
 * The probe (`yt-dlp -J`) is the slow part of a queue: it extracts formats,
 * titles and the signed media URLs. Those URLs expire, which is why the probe
 * result was never reused. The metadata itself is still useful: `--load-info-json`
 * can replay it, and yt-dlp falls back to the webpage URL when a signed URL has
 * expired (YoutubeDL.download_with_info_file catches DownloadError and
 * ReExtractInfo).
 *
 * The cache is deliberately small and disposable:
 *  - one raw JSON file per identity, written atomically with 0600
 *  - TTL 1h, because a signed URL is the only part that must expire
 *  - key covers URL, engine binary, cookies and every extra argument, so a
 *    proxy, impersonation target or extractor arg never reuses another run's
 *    metadata
 */
export const READ_CACHE_TTL_MS = 60 * 60 * 1000

export type ReadCacheIdentity = {
  url: string
  ytdlp: string
  cookies?: string
  cookiesFromBrowser?: string
  userAgent?: string
  extraArgs?: string[]
  noUpdate?: boolean
  jsRuntime?: string
  impersonate?: string
}

export function readCacheDir(): string {
  if (process.env.HERLINK_READ_CACHE_DIR) return process.env.HERLINK_READ_CACHE_DIR
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local')
    return path.join(base, 'herlink', 'cache', 'read')
  }
  return path.join(os.homedir(), '.cache', 'herlink', 'read')
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

/** Resolve `yt-dlp` on PATH so two different installs never share engine identity. */
async function resolveExecutable(command: string): Promise<string> {
  if (path.isAbsolute(command) || command.includes(path.sep)) return command
  const names = process.platform === 'win32' && !command.toLowerCase().endsWith('.exe')
    ? [command, `${command}.exe`]
    : [command]
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (dir === '') continue
    for (const name of names) {
      const candidate = path.join(dir, name)
      try {
        await fs.access(candidate, fs.constants.X_OK)
        return candidate
      } catch {
        // keep looking
      }
    }
  }
  return command
}

/**
 * Cheap engine stamp: path, size and mtime.
 *
 * `yt-dlp --version` takes ~0.85s on Termux, which is too much to pay before
 * every probe. A replaced binary changes its size or mtime, and the raw JSON
 * also carries yt-dlp's own `_version` object, so the cache is still stamped
 * with the engine that produced it without spawning a second process.
 */
async function engineIdentity(command: string): Promise<string> {
  const resolved = await resolveExecutable(command)
  try {
    const stat = await fs.stat(resolved)
    return `${resolved}:${stat.size}:${stat.mtimeMs}`
  } catch {
    return resolved
  }
}

async function cookieIdentity(file: string | undefined): Promise<string> {
  if (!file) return 'none'
  try {
    const raw = await fs.readFile(file)
    return `${raw.length}:${digest(raw.toString('utf8'))}`
  } catch {
    return `unreadable:${file}`
  }
}

/**
 * Collect `--cookies FILE` / `--cookies-from-browser VALUE` from raw extra
 * args. They are not blocked, and a template file can use the two-token form.
 * The raw list alone would miss the cookie file's content.
 */
function extraCookieInputs(args: string[] | undefined): {files: string[]; browsers: string[]} {
  const files: string[] = []
  const browsers: string[] = []
  const values = (flag: string): string[] => {
    const out: string[] = []
    for (let i = 0; i < (args?.length ?? 0); i++) {
      const arg = args![i]!
      if (arg === flag && args![i + 1] !== undefined) out.push(args![++i]!)
      else if (arg.startsWith(`${flag}=`)) out.push(arg.slice(flag.length + 1))
    }
    return out
  }
  files.push(...values('--cookies'))
  browsers.push(...values('--cookies-from-browser'))
  return {files, browsers}
}

/** Stable identity for one probe result. */
export async function readCacheKey(identity: ReadCacheIdentity): Promise<string> {
  const extraCookies = extraCookieInputs(identity.extraArgs)
  const material = JSON.stringify({
    version: 1,
    url: identity.url,
    engine: await engineIdentity(identity.ytdlp),
    cookies: await cookieIdentity(identity.cookies),
    cookiesFromBrowser: identity.cookiesFromBrowser ?? null,
    userAgent: identity.userAgent ?? null,
    extraCookieFiles: await Promise.all(extraCookies.files.map(cookieIdentity)),
    extraCookieBrowsers: extraCookies.browsers,
    extraArgs: identity.extraArgs ?? [],
    noUpdate: identity.noUpdate ?? false,
    jsRuntime: identity.jsRuntime ?? null,
    impersonate: identity.impersonate ?? null,
  })
  return digest(material)
}

function cachePath(key: string): string {
  return path.join(readCacheDir(), `herlink-info-${key}.json`)
}

function isCacheable(raw: string): boolean {
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
  } catch {
    return false
  }
}

/**
 * Return the raw cached `-J` output, or undefined on miss/expiry/corruption.
 * Expired or unparsable entries are removed so the next probe can rewrite them.
 */
export async function readCache(key: string, now = Date.now()): Promise<{path: string; raw: string} | undefined> {
  const file = cachePath(key)
  try {
    const stat = await fs.stat(file)
    if (now - stat.mtimeMs > READ_CACHE_TTL_MS) {
      await fs.rm(file, {force: true})
      return undefined
    }
    const raw = await fs.readFile(file, 'utf8')
    if (!isCacheable(raw)) {
      await fs.rm(file, {force: true})
      return undefined
    }
    return {path: file, raw}
  } catch {
    return undefined
  }
}

/** Atomically publish a cache entry. Returns the stable path used by the queue. */
export async function writeCache(key: string, raw: string): Promise<string> {
  const dir = readCacheDir()
  await fs.mkdir(dir, {recursive: true, mode: 0o700})
  await fs.chmod(dir, 0o700).catch(() => {})
  const file = cachePath(key)
  const tmp = path.join(
    dir,
    `.${path.basename(file)}.${process.pid}-${Date.now()}-${randomBytes(4).toString('hex')}.tmp`,
  )
  try {
    await fs.writeFile(tmp, raw, {mode: 0o600})
    await fs.rename(tmp, file)
    return file
  } catch (error) {
    await fs.rm(tmp, {force: true}).catch(() => {})
    throw error
  }
}

/** Test-only cleanup. */
export async function clearReadCache(): Promise<void> {
  await fs.rm(readCacheDir(), {recursive: true, force: true})
}
