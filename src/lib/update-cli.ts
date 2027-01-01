import {spawn} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {
  canAutoUpdate,
  checkAppUpdate,
  detectInstallMethod,
  installRootFor,
  parseVersion,
  updateCommand,
  updateSteps,
  type FetchLike,
  type InstallMethod,
  type PortableAsset,
} from './app-update.js'
import {applyPortableUpdate, type BinaryFetch} from './portable-update.js'
import {loadConfig} from './config.js'
import {isLocale, setActiveLocale, t, type Locale} from './i18n.js'
import type {ConnectionKind} from './network.js'
import {methodLabel} from './update-view.js'

/**
 * `herlink update` — the CLI twin of `/update` (Phase 5.5).
 *
 * It checks releases/latest, then shows the install-method-aware command. With
 * `--apply` it runs the same safe steps explicitly, without a shell on Linux,
 * Termux and macOS: `git pull --ff-only`, `npm install`, `npm run build` for a
 * checkout, or `npm i -g herlink@<version>` for a global install. An install it
 * cannot recognise is only ever described, never changed.
 */

export type ExecStep = (command: string, args: string[], cwd?: string) => Promise<void>

// Every update step is a fixed command plus a parsed X.Y.Z version, so a token
// with whitespace or shell syntax is a programming error, never user input.
const SAFE_TOKEN = /^[A-Za-z0-9@._-]+$/

/**
 * How one step is spawned. Linux, Termux and macOS run the command directly
 * with no shell. Windows npm is a `.cmd` shim and Node refuses to spawn
 * `.cmd`/`.bat` without a shell, so there the whitelisted tokens go through
 * cmd.exe as one line — nothing a shell could interpret reaches it.
 */
export function execInvocation(
  command: string,
  args: string[],
  platform: NodeJS.Platform = process.platform,
  comspec: string = process.env.ComSpec ?? 'cmd.exe',
): {command: string; args: string[]} {
  if (!SAFE_TOKEN.test(command) || !args.every(arg => SAFE_TOKEN.test(arg))) {
    throw new Error(`unsafe update step: ${[command, ...args].join(' ')}`)
  }
  if (platform !== 'win32') return {command, args}
  return {command: comspec, args: ['/d', '/s', '/c', [command, ...args].join(' ')]}
}

/** Steps run with inherited stdio so the user watches real output. `cwd` is
 * the install root: a git pull from anywhere else is not a git repository. */
export function makeExec(cwd?: string): ExecStep {
  return (command, args) => {
    const spec = execInvocation(command, args)
    return new Promise((resolve, reject) => {
      const child = spawn(spec.command, spec.args, {
        stdio: 'inherit',
        windowsHide: true,
        ...(cwd ? {cwd} : {}),
      })
      child.once('error', reject)
      child.once('exit', code => {
        if (code === 0) resolve()
        else reject(new Error(`${command} exited ${code ?? 1}`))
      })
    })
  }
}

const defaultExec: ExecStep = makeExec()

export type UpdateCliOptions = {
  currentVersion: string
  fetchImpl?: FetchLike
  nowMs?: () => number
  cachePath?: string
  connection?: ConnectionKind
  online?: boolean
  installMethod?: InstallMethod
  installRootDir?: (method: InstallMethod) => string | undefined
  exec?: ExecStep
  portableFetch?: BinaryFetch
  platform?: NodeJS.Platform
}

function usage(): string {
  return t('update.usage')
}

export async function runUpdateCommand(
  argv: string[],
  locale: Locale,
  options: UpdateCliOptions,
): Promise<number> {
  const explicitLang = argv.find(arg => arg.startsWith('--lang='))?.slice('--lang='.length)
  if (explicitLang && isLocale(explicitLang)) setActiveLocale(explicitLang)
  else setActiveLocale(locale)

  let apply = false
  const rest: string[] = []
  for (const arg of argv) {
    if (arg === '--apply') apply = true
    else if (arg.startsWith('--lang=')) continue
    else rest.push(arg)
  }
  const [command] = rest
  if (command === '-h' || command === '--help' || command === 'help') {
    console.log(usage())
    return 0
  }
  if (command !== undefined) {
    console.error(usage())
    return 1
  }

  const loaded = await loadConfig()
  const wifiOnly = 'config' in loaded ? loaded.config.wifiOnly : undefined
  const result = await checkAppUpdate({
    currentVersion: options.currentVersion,
    wifiOnly,
    // the command is explicit: answer from GitHub, not from a day-old cache
    force: true,
    ...(options.fetchImpl ? {fetchImpl: options.fetchImpl} : {}),
    ...(options.nowMs ? {nowMs: options.nowMs} : {}),
    ...(options.cachePath ? {cachePath: options.cachePath} : {}),
    ...(options.connection ? {connection: options.connection} : {}),
    ...(options.online === undefined ? {} : {online: options.online}),
  })

  if (result.kind === 'skipped') {
    console.error(t(`update.skipped.${result.reason}`))
    return result.reason === 'failed' ? 1 : 0
  }
  if (result.kind === 'current') {
    console.log(t('update.current', {version: options.currentVersion}))
    return 0
  }

  const method = options.installMethod ?? detectInstallMethod()
  const planned = updateCommand(method, result.release.version, options.platform)
  console.log(t('update.available', {version: result.release.version}))
  console.log(t('update.method', {method: methodLabel(method)}))
  if (planned === undefined) {
    console.log(t('update.commandUnknown'))
  } else {
    const [first, ...rest] = planned.split('\n')
    console.log(t('update.command', {command: first}))
    for (const line of rest) console.log(line)
  }

  // Annotated boolean on purpose: the type predicate would narrow portable
  // away here, yet a portable install without a verifiable asset is exactly
  // the case this branch must still name honestly.
  const auto: boolean = canAutoUpdate(method, result.release, options.platform)
  if (!apply) {
    if (auto) console.log(t('update.applyHint'))
    return 0
  }
  if (!auto) {
    // A recognised manager-owned install (scoop, winget) is not "unknown":
    // it updates through its manager, whose command is already on screen.
    console.error(
      t(
        method === 'scoop' || method === 'winget' || method === 'portable'
          ? 'update.applyUnsupported'
          : 'update.methodUnknown',
      ),
    )
    return 1
  }

  const root = options.installRootDir ? options.installRootDir(method) : installRootFor(method)
  if (method === 'portable') {
    const applied = await applyUpdateInPlace(
      {method, version: result.release.version, root, portable: result.release.portable},
      {portableFetch: options.portableFetch},
    )
    if (!applied.ok) {
      console.error(t('update.applyFailed', {reason: `${applied.step}: ${applied.reason}`}))
      return 1
    }
    console.log(t('update.applyDone'))
    return 0
  }

  if (method !== 'git' && method !== 'npm-global') return 1
  const exec = options.exec ?? defaultExec
  try {
    for (const step of updateSteps(method, result.release.version)) {
      await exec(step.command, step.args, root)
    }
  } catch (error) {
    console.error(t('update.applyFailed', {reason: error instanceof Error ? error.message : String(error)}))
    return 1
  }
  console.log(t('update.applyDone'))
  return 0
}

export type ApplyUpdatePlan = {
  method: 'git' | 'npm-global' | 'portable'
  version: string
  root?: string
  /** The verified release asset; only a portable plan carries it. */
  portable?: PortableAsset
}

export type ApplyUpdateResult =
  | {ok: true; version: string}
  | {ok: false; step: string; reason: string}

/**
 * Runs a confirmed update in place (9.1): the same whitelisted steps
 * `herlink update --apply` runs, in the install root, stopping at the first
 * failure so a half-applied tree is reported as exactly that. The TUI path
 * calls this after the screen has exited; the CLI path keeps its own loop.
 */
export async function applyUpdateInPlace(
  plan: ApplyUpdatePlan,
  options: {exec?: ExecStep; log?: (line: string) => void; portableFetch?: BinaryFetch} = {},
): Promise<ApplyUpdateResult> {
  const log = options.log ?? ((line: string) => console.log(line))
  if (plan.method === 'portable') {
    if (!plan.root || !plan.portable) {
      return {
        ok: false,
        step: 'portable update',
        reason: 'the portable plan is missing its install root or its verified release asset',
      }
    }
    return applyPortableUpdate({
      asset: plan.portable,
      version: plan.version,
      root: plan.root,
      ...(options.portableFetch ? {fetchBinary: options.portableFetch} : {}),
      onPhase: phase =>
        log(
          t(
            phase === 'downloading'
              ? 'update.portable.downloading'
              : phase === 'verifying'
                ? 'update.portable.verifying'
                : phase === 'installing'
                  ? 'update.portable.installing'
                  : 'update.portable.exeKept',
          ),
        ),
    })
  }
  const exec = options.exec ?? makeExec(plan.root)
  for (const step of updateSteps(plan.method, plan.version)) {
    const display = [step.command, ...step.args].join(' ')
    log(t('update.applyStep', {command: display}))
    try {
      await exec(step.command, step.args, plan.root)
    } catch (error) {
      return {ok: false, step: display, reason: error instanceof Error ? error.message : String(error)}
    }
  }
  let version = plan.version
  if (plan.method === 'git' && plan.root) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(plan.root, 'package.json'), 'utf8')) as {version?: unknown}
      const parsed = typeof pkg.version === 'string' ? parseVersion(pkg.version) : undefined
      if (parsed) version = `${parsed.major}.${parsed.minor}.${parsed.patch}`
    } catch {
      // the steps succeeded; the target version stands if the manifest is unreadable
    }
  }
  return {ok: true, version}
}

type RelaunchSpawn = (
  command: string,
  args: string[],
  options: {stdio: 'inherit'; detached: boolean; windowsHide: boolean},
) => {unref: () => void}

/**
 * Starts a fresh herlink with the given argv and lets this process go. The
 * caller strips positional URLs first: relaunching the original launch
 * command verbatim would download the same links a second time.
 */
export function relaunchSelf(
  args: string[],
  spawnImpl: RelaunchSpawn = spawn as unknown as RelaunchSpawn,
  cliPath: string = process.argv[1] ?? '',
): boolean {
  try {
    let target = cliPath
    try {
      target = fs.realpathSync(cliPath)
    } catch {
      // keep the unresolved path; spawn will surface the failure as a throw
    }
    const child = spawnImpl(process.execPath, [target, ...args], {
      stdio: 'inherit',
      detached: true,
      windowsHide: false,
    })
    child.unref()
    return true
  } catch {
    return false
  }
}
