import fsSync from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {checkOnline, connectionKind, networkGate, type ConnectionKind} from './network.js'

/**
 * Herlink's own update check (Phase 5.5).
 *
 * GitHub Releases are the source of truth for the app version: a tag `vX.Y.Z`
 * is a released version, and `releases/latest` is the one check. It answers one question —
 * "is there a newer normal release?" — and hands back a plan the user can
 * approve. The startup path calls it in the background; the CLI calls it when
 * `herlink update` is asked for explicitly.
 */

export const APP_REPO = 'WilberHernan/Herlink'
export const LATEST_RELEASE_URL = `https://api.github.com/repos/${APP_REPO}/releases/latest`
// I check at most once an hour: often enough that a release keepsake shows up the same
// morning instead of the next day, rare enough that GitHub's rate limit never notices
export const APP_UPDATE_TTL_MS = 60 * 60 * 1000
const RELEASE_TIMEOUT_MS = 5_000
const USER_AGENT = 'herlink-app-update'

export function appUpdateCachePath(): string {
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local')
    return path.join(base, 'herlink', 'state', 'update-check.json')
  }
  return path.join(os.homedir(), '.local', 'state', 'herlink', 'update-check.json')
}

export type Version = {major: number; minor: number; patch: number}

/** Strict `X.Y.Z`, with the release's leading `v` allowed. No prerelease suffix. */
export function parseVersion(value: string): Version | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(value.trim())
  if (!match) return undefined
  return {major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3])}
}

/** True only when `candidate` is a higher release than `current`. Invalid input is never "newer". */
export function isNewerVersion(candidate: string, current: string): boolean {
  const next = parseVersion(candidate)
  const old = parseVersion(current)
  if (!next || !old) return false
  if (next.major !== old.major) return next.major > old.major
  if (next.minor !== old.minor) return next.minor > old.minor
  return next.patch > old.patch
}

export type LatestRelease = {tag: string; version: string; url: string}

export type UpdateCache =
  | {schemaVersion: 1; checkedAt: string; kind: 'release'; release: LatestRelease}
  | {schemaVersion: 1; checkedAt: string; kind: 'none'}
  | {schemaVersion: 1; checkedAt: string; kind: 'failed'; reason: string}

export function parseUpdateCache(value: unknown): UpdateCache | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  if (raw.schemaVersion !== 1 || typeof raw.checkedAt !== 'string') return undefined
  if (Number.isNaN(Date.parse(raw.checkedAt))) return undefined
  if (raw.kind === 'none') return {schemaVersion: 1, checkedAt: raw.checkedAt, kind: 'none'}
  if (raw.kind === 'failed') {
    return {
      schemaVersion: 1,
      checkedAt: raw.checkedAt,
      kind: 'failed',
      reason: typeof raw.reason === 'string' ? raw.reason : 'failed',
    }
  }
  if (raw.kind === 'release' && raw.release !== null && typeof raw.release === 'object') {
    const release = raw.release as Record<string, unknown>
    if (
      typeof release.tag === 'string' &&
      typeof release.version === 'string' &&
      typeof release.url === 'string' &&
      parseVersion(release.version)
    ) {
      return {
        schemaVersion: 1,
        checkedAt: raw.checkedAt,
        kind: 'release',
        release: {tag: release.tag, version: release.version, url: release.url},
      }
    }
  }
  return undefined
}

export async function loadUpdateCache(file: string = appUpdateCachePath()): Promise<UpdateCache | undefined> {
  let raw: string
  try {
    raw = await fs.readFile(file, 'utf8')
  } catch {
    return undefined
  }
  try {
    return parseUpdateCache(JSON.parse(raw))
  } catch {
    return undefined
  }
}

export async function saveUpdateCache(
  cache: UpdateCache,
  file: string = appUpdateCachePath(),
): Promise<void> {
  await fs.mkdir(path.dirname(file), {recursive: true, mode: 0o700})
  const tmp = `${file}.${process.pid}-${Date.now()}.tmp`
  await fs.writeFile(tmp, `${JSON.stringify(cache, null, 2)}\n`, {encoding: 'utf8', mode: 0o600})
  await fs.rename(tmp, file)
  await fs.chmod(file, 0o600).catch(() => {})
}

export type FetchLike = (
  url: string,
  init?: {headers?: Record<string, string>; signal?: AbortSignal},
) => Promise<{ok: boolean; status: number; json: () => Promise<unknown>}>

/**
 * The latest normal release. A draft, prerelease or unparsable tag is not a
 * candidate: herlink only checks the channel the maintainer publishes as a
 * stable release. A failed request throws so the caller can cache the failure.
 * This module only checks and plans; applying an update lives in update-cli
 * and runs solely after the user asks for it.
 * A 404 is not a failure: GitHub answers it when there is no publicly visible
 * release (or the repository is private), and there is then nothing to compare.
 */
export async function fetchLatestRelease(fetchImpl: FetchLike = fetch): Promise<LatestRelease | undefined> {
  const response = await fetchImpl(LATEST_RELEASE_URL, {
    headers: {'User-Agent': USER_AGENT, Accept: 'application/vnd.github+json'},
    signal: AbortSignal.timeout(RELEASE_TIMEOUT_MS),
  })
  if (response.status === 404) return undefined
  if (!response.ok) throw new Error(`releases/latest returned ${response.status}`)
  const body = await response.json()
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return undefined
  const raw = body as Record<string, unknown>
  if (raw.draft === true || raw.prerelease === true) return undefined
  if (typeof raw.tag_name !== 'string') return undefined
  const version = parseVersion(raw.tag_name)
  if (!version) return undefined
  return {
    tag: raw.tag_name,
    version: `${version.major}.${version.minor}.${version.patch}`,
    url: typeof raw.html_url === 'string' ? raw.html_url : `https://github.com/${APP_REPO}/releases`,
  }
}

export type CheckResult =
  | {kind: 'available'; release: LatestRelease}
  | {kind: 'current'}
  | {kind: 'skipped'; reason: 'no-update' | 'offline' | 'wifi-only' | 'failed'}

export type CheckOptions = {
  currentVersion: string
  noUpdate?: boolean
  wifiOnly?: boolean
  cachePath?: string
  fetchImpl?: FetchLike
  nowMs?: () => number
  /**
   * Bypass the fresh cache and ask GitHub again. Used by the explicit `/update`
   * screen and `herlink update`, where the user asked for an answer now and an
   * hour-old result is not one.
   */
  force?: boolean
  /** Injected network facts: a run that already checked does not check again. */
  connection?: ConnectionKind
  online?: boolean
  loadCache?: (file: string) => Promise<UpdateCache | undefined>
  saveCache?: (cache: UpdateCache, file: string) => Promise<void>
}

/**
 * One bounded, non-fatal check. A fresh cache answers without touching the
 * network; a held connection is never cached, so the next run can retry as
 * soon as it is back. Nothing here throws — a broken endpoint is news nobody
 * needs at startup.
 */
export async function checkAppUpdate(options: CheckOptions): Promise<CheckResult> {
  if (options.noUpdate) return {kind: 'skipped', reason: 'no-update'}
  const file = options.cachePath ?? appUpdateCachePath()
  const now = (options.nowMs ?? Date.now)()
  const load = options.loadCache ?? loadUpdateCache
  const save = options.saveCache ?? saveUpdateCache
  // A forced check reads nothing: the answer on disk is exactly what the user
  // is asking to replace.
  const cached = options.force ? undefined : await load(file)
  if (cached && Number.isFinite(now - Date.parse(cached.checkedAt)) && now - Date.parse(cached.checkedAt) < APP_UPDATE_TTL_MS) {
    if (cached.kind === 'release') {
      return isNewerVersion(cached.release.version, options.currentVersion)
        ? {kind: 'available', release: cached.release}
        : {kind: 'current'}
    }
    if (cached.kind === 'none') return {kind: 'current'}
    // a failed check is never served fresh: the usual cause (no signal where
    // the user stands) fixes itself fast, so the next run asks again instead
    // of repeating "failed" for the rest of the TTL
  }

  const kind = options.connection ?? (await connectionKind())
  const online = options.online ?? (await checkOnline())
  const gate = networkGate(options.wifiOnly ?? false, kind, online)
  if (gate.blocked) {
    return {kind: 'skipped', reason: gate.reason === 'offline' ? 'offline' : 'wifi-only'}
  }

  try {
    const release = await fetchLatestRelease(options.fetchImpl ?? fetch)
    await save(
      release
        ? {schemaVersion: 1, checkedAt: new Date(now).toISOString(), kind: 'release', release}
        : {schemaVersion: 1, checkedAt: new Date(now).toISOString(), kind: 'none'},
      file,
    )
    if (!release) return {kind: 'current'}
    return isNewerVersion(release.version, options.currentVersion)
      ? {kind: 'available', release}
      : {kind: 'current'}
  } catch (error) {
    await save(
      {
        schemaVersion: 1,
        checkedAt: new Date(now).toISOString(),
        kind: 'failed',
        reason: error instanceof Error ? error.message : String(error),
      },
      file,
    ).catch(() => {})
    return {kind: 'skipped', reason: 'failed'}
  }
}

export type InstallMethod = 'git' | 'npm-global' | 'unknown'

function isHerlinkCheckout(dir: string): boolean {
  try {
    if (!fsSync.existsSync(path.join(dir, '.git'))) return false
    const pkg = JSON.parse(fsSync.readFileSync(path.join(dir, 'package.json'), 'utf8')) as {name?: unknown}
    return pkg.name === 'herlink'
  } catch {
    // not a checkout, or an unreadable one: never guess
    return false
  }
}

function realPathOrSelf(file: string): string {
  if (file === '') return ''
  try {
    return fsSync.realpathSync(file)
  } catch {
    return file
  }
}

/**
 * Where this herlink came from. A git checkout owns its sources and can update
 * them in place; a global npm install owns its package; anything else is left
 * alone and only gets instructions the user can follow.
 *
 * The bin shim hides where the code lives: `npm link` puts a symlink in the
 * global bin that resolves into the checkout, and a global install resolves
 * into `node_modules/herlink`. Resolve the script first and walk up to its
 * package root, so running `herlink update` from the home directory still
 * recognises the documented `git clone` + `npm link` install.
 */
function installCandidates(cliPath: string): string[] {
  const candidates = cliPath ? [realPathOrSelf(cliPath), cliPath] : []
  // npm link puts two symlinks in the chain: bin -> ../lib/node_modules/herlink
  // -> the checkout. When the full path cannot be resolved (or argv[1] stops
  // at the bin shim), resolving the package-link segment alone still lands
  // the walk inside the checkout.
  for (const candidate of [...candidates]) {
    const parts = candidate.split(path.sep)
    const at = parts.findIndex(segment => segment === 'node_modules')
    if (at >= 0 && parts[at + 1] === 'herlink') {
      const pkgDir = parts.slice(0, at + 2).join(path.sep) || path.sep
      const resolved = realPathOrSelf(pkgDir)
      candidates.push(path.join(resolved, 'dist', 'cli.js'))
    }
  }
  return candidates
}

function checkoutRoot(candidates: string[]): string | undefined {
  for (const candidate of candidates) {
    let dir = path.dirname(path.resolve(candidate))
    for (;;) {
      if (isHerlinkCheckout(dir)) return dir
      const parent = path.dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }
  return undefined
}

export function detectInstallMethod(
  cwd: string = process.cwd(),
  cliPath: string = process.argv[1] ?? '',
): InstallMethod {
  const candidates = installCandidates(cliPath)
  if (checkoutRoot(candidates)) return 'git'
  if (
    candidates.some(candidate =>
      /(^|[\\/])node_modules[\\/]herlink[\\/]/.test(path.normalize(candidate)),
    )
  ) {
    return 'npm-global'
  }
  return isHerlinkCheckout(cwd) ? 'git' : 'unknown'
}

/**
 * The directory an in-place update's steps must run in. A git update only
 * makes sense inside the checkout — `git pull` from the user's home directory
 * fails as "not a git repository" — so the root is resolved from the running
 * script, never assumed from the process cwd. npm steps are cwd-free; the
 * package directory is returned anyway so every step shares one cwd rule.
 */
export function installRootFor(
  method: InstallMethod,
  cwd: string = process.cwd(),
  cliPath: string = process.argv[1] ?? '',
): string | undefined {
  const candidates = installCandidates(cliPath)
  const root = checkoutRoot(candidates)
  if (root) return root
  if (method === 'npm-global') {
    for (const candidate of candidates) {
      const parts = candidate.split(path.sep)
      const at = parts.findIndex(segment => segment === 'node_modules')
      if (at >= 0 && parts[at + 1] === 'herlink') {
        return realPathOrSelf(parts.slice(0, at + 2).join(path.sep) || path.sep)
      }
    }
  }
  return method === 'git' && isHerlinkCheckout(cwd) ? path.resolve(cwd) : undefined
}

export const npmUpdateCommand = (version: string): string => `npm i -g herlink@${version}`

/**
 * Herlink is not published on npm yet, so I never hand out the npm command:
 * it would only 404 (measured on a real Termux device). An npm-shaped
 * install gets the manual path until the maintainer publishes — flip this
 * in the release that first publishes to npm.
 */
export const HERLINK_ON_NPM = false

/**
 * No guessed command for an unknown install: it is told how to update by hand.
 *
 * Windows PowerShell 5.1 (the default on Windows 10/11) has no `&&`, so there
 * the steps print one per line; every shell accepts separate commands.
 */
export function updateCommand(
  method: InstallMethod,
  version: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (method === 'unknown' || (method === 'npm-global' && !HERLINK_ON_NPM)) return undefined
  const lines = updateSteps(method, version).map(step => [step.command, ...step.args].join(' '))
  return platform === 'win32' ? lines.join('\n') : lines.join(' && ')
}

/** Explicit steps for `herlink update --apply`. No shell on POSIX, no implicit trust. */
export function updateSteps(
  method: 'git' | 'npm-global',
  version: string,
): Array<{command: string; args: string[]}> {
  return method === 'git'
    ? [
        {command: 'git', args: ['pull', '--ff-only']},
        {command: 'npm', args: ['install']},
        {command: 'npm', args: ['run', 'build']},
      ]
    : [{command: 'npm', args: ['i', '-g', `herlink@${version}`]}]
}

export function canAutoUpdate(method: InstallMethod): method is 'git' | 'npm-global' {
  return method === 'git' || (method === 'npm-global' && HERLINK_ON_NPM)
}
