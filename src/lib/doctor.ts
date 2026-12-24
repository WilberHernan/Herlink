import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {configFilePath, loadConfig} from './config.js'
import {readEngineStatus} from './engine.js'
import {failedFilePath} from './failed.js'
import {logFilePath, readRecentErrors} from './log.js'
import {queueFilePath} from './queue-store.js'
import {subscriptionsFilePath} from './subscriptions.js'
import {isTermux} from './termux.js'
import {findAria2c, findFfmpeg, listImpersonateTargets, resolveJsRuntime} from './ytdlp.js'
import {t, type Locale} from './i18n.js'

export type DoctorReport = {lines: string[]}

async function writableCheck(targetDir: string): Promise<boolean> {
  try {
    await fs.mkdir(targetDir, {recursive: true})
    const probe = path.join(targetDir, `.herlink-doctor-${process.pid}-${Date.now()}.tmp`)
    await fs.writeFile(probe, 'ok', 'utf8')
    await fs.rm(probe, {force: true})
    return true
  } catch {
    return false
  }
}

function yesNo(value: boolean): string {
  return value ? t('doctor.yes') : t('doctor.no')
}

// the version arrives from the entry point, which resolves package.json
// correctly in both the source tree and the bundle — a relative path from
// this file only works in one of them, and the bundled doctor used to crash
export async function collectDoctorReport(locale: Locale, version: string): Promise<DoctorReport> {
  void locale
  const engine = await readEngineStatus()
  const ffmpeg = await findFfmpeg()
  const configPath = configFilePath()
  const queuePath = queueFilePath()
  const failedPath = failedFilePath()
  const logPath = logFilePath()
  const stateDir = path.dirname(logPath)
  const configDir = path.dirname(configPath)
  const [configWritable, stateWritable, errors] = await Promise.all([
    writableCheck(configDir),
    writableCheck(stateDir),
    readRecentErrors(10),
  ])

  const lines: string[] = []
  lines.push(t('doctor.title'))
  lines.push(`${t('doctor.herlink')}: ${version}`)
  lines.push(`${t('doctor.node')}: ${process.version}`)
  lines.push(`${t('doctor.platform')}: ${process.platform} ${process.arch}${isTermux() ? ' (termux)' : ''}`)
  lines.push(`${t('doctor.home')}: ${os.homedir()}`)

  if (engine.active) {
    const source = engine.active.source === 'path' ? t('engine.sourcePath') : t('engine.sourceBundled')
    lines.push(`${t('doctor.ytdlp')}: ${source} · ${engine.active.binary}${engine.active.version ? ` · ${engine.active.version}` : ''}`)
  } else {
    lines.push(`${t('doctor.ytdlp')}: ${t('doctor.missing')}`)
  }
  lines.push(`${t('doctor.ytdlpBundled')}: ${engine.bundled.binary}${engine.bundled.version ? ` · ${engine.bundled.version}` : engine.bundled.exists ? '' : ` · ${t('doctor.missing')}`}`)

  if (ffmpeg.available) {
    lines.push(`${t('doctor.ffmpeg')}: ${ffmpeg.location ?? 'PATH'}`)
  } else {
    lines.push(`${t('doctor.ffmpeg')}: ${t('doctor.missing')}`)
  }

  const jsRuntime = await resolveJsRuntime(engine.active?.binary ?? 'yt-dlp')
  lines.push(
    `${t('doctor.jsRuntime')}: ${
      jsRuntime.kind === 'deno'
        ? t('doctor.jsDeno')
        : jsRuntime.arg
          ? t('doctor.jsNode', {version: process.version})
          : t('doctor.jsNone')
    }`,
  )
  const loadedConfig = await loadConfig()
  const configuredPlayer = 'config' in loadedConfig ? loadedConfig.config.player : undefined
  const impersonateTargets = await listImpersonateTargets(engine.active?.binary ?? 'yt-dlp')
  lines.push(
    `${t('doctor.impersonate')}: ${
      impersonateTargets.length > 0
        ? t('doctor.impersonateHas', {count: impersonateTargets.length})
        : t('doctor.impersonateNone')
    }`,
  )
  lines.push(`${t('doctor.player')}: ${configuredPlayer?.trim() ? configuredPlayer : t('doctor.playerDefault')}`)
  const aria2c = await findAria2c()
  lines.push(`${t('doctor.aria2c')}: ${yesNo(aria2c.available)}`)

  lines.push(`${t('doctor.config')}: ${configPath}`)
  lines.push(`${t('doctor.queue')}: ${queuePath}`)
  lines.push(`${t('doctor.failed')}: ${failedPath}`)
  lines.push(`${t('doctor.subscriptions')}: ${subscriptionsFilePath()}`)
  lines.push(`${t('doctor.log')}: ${logPath}`)
  lines.push(`${t('doctor.configWritable')}: ${yesNo(configWritable)}`)
  lines.push(`${t('doctor.stateWritable')}: ${yesNo(stateWritable)}`)

  lines.push(`${t('doctor.recentErrors')}: ${errors.length}`)
  for (const entry of errors.slice(-10)) {
    lines.push(`- ${entry.at} ${entry.message}`)
  }
  return {lines}
}
