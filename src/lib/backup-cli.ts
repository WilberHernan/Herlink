import {
  applyBackup,
  collectBackup,
  parseBackupArgs,
  readBackupFile,
  summarizeBackup,
  writeBackupFile,
  type BackupParseError,
} from './backup.js'
import {configFilePath} from './config.js'
import {failedFilePath} from './failed.js'
import {historyFilePath} from './history.js'
import {queueFilePath} from './queue-store.js'
import {setActiveLocale, t, type Locale, type MessageKey} from './i18n.js'

/**
 * `herlink backup` is its own small CLI: it never loads Ink, the probes or the
 * queue UI. Export and restore are plain file operations, and restore is
 * read-only unless the user passes --apply.
 */
const ERROR_KEYS: Record<BackupParseError, MessageKey> = {
  noCommand: 'backup.noCommand',
  unknownCommand: 'backup.unknownCommand',
  missingFile: 'backup.missingFile',
  extraArgs: 'backup.extraArgs',
  unknownOption: 'backup.unknownOption',
  applyOnlyRestore: 'backup.applyOnlyRestore',
  invalidLang: 'backup.invalidLang',
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function counts(backup: Parameters<typeof summarizeBackup>[0]): Record<string, number> {
  const summary = summarizeBackup(backup)
  return {
    config: summary.configKeys,
    history: summary.history,
    failed: summary.failed,
    queue: summary.queue,
    subscriptions: summary.subscriptions,
  }
}

function targetFiles(): string {
  return [configFilePath(), historyFilePath(), failedFilePath(), queueFilePath()].join(', ')
}

export async function runBackupCommand(argv: string[], locale: Locale): Promise<number> {
  const parsed = parseBackupArgs(argv)
  setActiveLocale(parsed.lang ?? locale)

  if (argv.includes('-h') || argv.includes('--help')) {
    console.log(t('backup.usage'))
    return 0
  }
  if (parsed.error) {
    console.error(`herlink backup: ${t(ERROR_KEYS[parsed.error])}\n${t('backup.usage')}`)
    return 1
  }

  const file = parsed.file!
  if (parsed.command === 'export') {
    const collected = await collectBackup()
    if ('error' in collected) {
      console.error(`herlink backup: ${collected.error}`)
      return 1
    }
    try {
      await writeBackupFile(file, collected.backup)
    } catch (error) {
      console.error(`herlink backup: ${t('backup.writeFailed', {error: message(error)})}`)
      return 1
    }
    console.log(t('backup.exported', {file}))
    console.log(t('backup.counts', counts(collected.backup)))
    return 0
  }

  let backup
  try {
    backup = await readBackupFile(file)
  } catch (error) {
    console.error(`herlink backup: ${t('backup.readFailed', {error: message(error)})}`)
    return 1
  }

  console.log(t('backup.preview', {version: backup.schemaVersion, createdAt: backup.createdAt}))
  console.log(t('backup.counts', counts(backup)))
  console.log(t('backup.targets', {files: targetFiles()}))
  if (!parsed.apply) {
    console.log(t('backup.restoreHint'))
    return 0
  }

  try {
    await applyBackup(backup)
  } catch (error) {
    console.error(`herlink backup: ${t('backup.writeFailed', {error: message(error)})}`)
    return 1
  }
  console.log(t('backup.restored'))
  return 0
}
