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

/**
 * `herlink update` — the CLI twin of `/update` (Phase 5.5).
 *
 * It checks releases/latest, then shows the install-method-aware command. With
 * `--apply` it runs the same safe steps explicitly, never through a shell:
 * `git pull --ff-only`, `npm install`, `npm run build` for a checkout, or
 * `npm i -g herlink@<version>` for a global install. An install it cannot
 * recognise is only ever described, never changed.
 */

export type ExecStep = (command: string, args: string[]) => Promise<void>

const defaultExec: ExecStep = (command, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, {stdio: 'inherit', windowsHide: true})
    child.once('error', reject)
    child.once('exit', code => {
      if (code === 0) resolve()
      else reject(new Error(`${command} exited ${code ?? 1}`))
    })
  })

export type UpdateCliOptions = {
  currentVersion: string
  fetchImpl?: FetchLike
  nowMs?: () => number
  cachePath?: string
  connection?: ConnectionKind
  online?: boolean
  installMethod?: InstallMethod
  exec?: ExecStep
}

function usage(): string {
  return t('update.usage')
}

function methodLabel(method: InstallMethod): string {
  if (method === 'git') return t('update.method.git')
  if (method === 'npm-global') return t('update.method.npmGlobal')
  return t('update.method.unknown')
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
  const planned = updateCommand(method, result.release.version)
  console.log(t('update.available', {version: result.release.version}))
  console.log(t('update.method', {method: methodLabel(method)}))
  console.log(
    method === 'unknown'
      ? t('update.commandUnknown', {command: planned})
      : t('update.command', {command: planned}),
  )

  if (!apply) {
    console.log(t('update.applyHint'))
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
