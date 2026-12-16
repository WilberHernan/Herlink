import {spawn} from 'node:child_process'
import {
  canAutoUpdate,
  checkAppUpdate,
  detectInstallMethod,
  updateCommand,
  updateSteps,
  type FetchLike,
  type InstallMethod,
} from './app-update.js'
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

export type ExecStep = (command: string, args: string[]) => Promise<void>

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

const defaultExec: ExecStep = (command, args) => {
  const spec = execInvocation(command, args)
  return new Promise((resolve, reject) => {
    const child = spawn(spec.command, spec.args, {stdio: 'inherit', windowsHide: true})
    child.once('error', reject)
    child.once('exit', code => {
      if (code === 0) resolve()
      else reject(new Error(`${command} exited ${code ?? 1}`))
    })
  })
}

export type UpdateCliOptions = {
  currentVersion: string
  fetchImpl?: FetchLike
  nowMs?: () => number
  cachePath?: string
  connection?: ConnectionKind
  online?: boolean
  installMethod?: InstallMethod
  exec?: ExecStep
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

  if (!apply) {
    if (planned !== undefined) console.log(t('update.applyHint'))
    return 0
  }
  if (!canAutoUpdate(method)) {
    console.error(t('update.methodUnknown'))
    return 1
  }

  const exec = options.exec ?? defaultExec
  try {
    for (const step of updateSteps(method, result.release.version)) {
      await exec(step.command, step.args)
    }
  } catch (error) {
    console.error(t('update.applyFailed', {reason: error instanceof Error ? error.message : String(error)}))
    return 1
  }
  console.log(t('update.applyDone'))
  return 0
}
