import {createRequire} from 'node:module'
import {parseArgs} from './lib/args.js'
import {setActiveLocale, t} from './lib/i18n.js'

// read at runtime from the shipped package.json so npm version bumps
// can't drift from a hardcoded constant
const VERSION: string = createRequire(import.meta.url)('../package.json').version

const rawArgs = process.argv.slice(2)
// `retry`, `engine`, `doctor`, `search`, `backup` and `update` are subcommands,
// not URLs: strip the word before parseArgs would reject it, and let each mode
// own the rest.
const retryMode = rawArgs[0] === 'retry'
const engineMode = rawArgs[0] === 'engine'
const doctorMode = rawArgs[0] === 'doctor'
const searchMode = rawArgs[0] === 'search'
const backupMode = rawArgs[0] === 'backup'
const updateMode = rawArgs[0] === 'update'
const completionsMode = rawArgs[0] === 'completions'
const watchMode = rawArgs[0] === 'watch'
const args = await parseArgs(
  engineMode || doctorMode || backupMode || updateMode || completionsMode || watchMode
    ? []
    : retryMode || searchMode
      ? rawArgs.slice(1)
      : rawArgs,
  {search: searchMode},
)
// parseArgs already set the active locale for its own errors; re-assert it here
// so the lib layer and the TUI speak the language --lang/config asked for.
setActiveLocale(args.language)

if (args.error) {
  console.error(`herlink: ${args.error}\n${t('cli.helpHint')}`)
  process.exit(1)
}

if (engineMode) {
  // engine management is a small CLI of its own; it never loads the TUI
  const {runEngineCommand} = await import('./lib/engine-cli.js')
  process.exit(await runEngineCommand(rawArgs.slice(1), args.language))
}

if (backupMode) {
  // backup is a plain file operation too; it never loads the TUI
  const {runBackupCommand} = await import('./lib/backup-cli.js')
  process.exit(await runBackupCommand(rawArgs.slice(1), args.language))
}

if (updateMode) {
  // 5.5: the CLI equivalent of /update. It checks and prints the exact command;
  // --apply runs the safe steps, never a shell.
  const {runUpdateCommand} = await import('./lib/update-cli.js')
  process.exit(await runUpdateCommand(rawArgs.slice(1), args.language, {currentVersion: VERSION}))
}

if (doctorMode) {
  const doctorArgv = rawArgs.slice(1)
  const explicitLang = doctorArgv.find(arg => arg.startsWith('--lang='))?.slice('--lang='.length)
    ?? (doctorArgv.includes('--lang') ? doctorArgv[doctorArgv.indexOf('--lang') + 1] : undefined)
  const {isLocale} = await import('./lib/i18n.js')
  const locale = explicitLang && isLocale(explicitLang) ? explicitLang : args.language
  setActiveLocale(locale)
  const {collectDoctorReport} = await import('./lib/doctor.js')
  const report = await collectDoctorReport(locale, VERSION)
  for (const line of report.lines) console.log(line)
  process.exit(0)
}

if (watchMode) {
  const {runWatchCommand} = await import('./lib/watch-cli.js')
  process.exit(await runWatchCommand(rawArgs.slice(1), args.language))
}

if (completionsMode) {
  // I print the script instead of shipping files to keep in sync: generated
  // from the parser's own inventory (see lib/completions.ts), it is current
  // the moment it is printed
  const {completionScript} = await import('./lib/completions.js')
  const script = completionScript(rawArgs[1] ?? '')
  if (!script) {
    console.error(`herlink: ${t('cli.completionsUsage')}`)
    process.exit(1)
  }
  process.stdout.write(script)
  process.exit(0)
}

if (args.help) {
  // the help text is only paid for when it is printed
  const {helpText} = await import('./lib/help.js')
  console.log(helpText(args.language))
  process.exit(0)
}

if (args.version) {
  console.log(VERSION)
  process.exit(0)
}

// REQ-030: print the user's own templates, so --template is discoverable
// without opening the JSON file
if (args.templates) {
  for (const [name, values] of Object.entries(args.templates)) {
    console.log(`${name}\t${values.join(' ')}`)
  }
  process.exit(0)
}

// REQ-031: what is actually in effect, so a user whose template is being
// ignored gets an answer instead of a guess
if (args.config) {
  const {configFilePath} = await import('./lib/config.js')
  const shown = args.filenameTemplate ?? args.config.filenameTemplate
  console.log(
    shown
      ? `filenameTemplate\t${shown}\t(${args.filenameTemplateSource ?? configFilePath()})`
      : t('cli.defaultName'),
  )
  process.exit(0)
}

// Ink, the probes and the queue are only paid for by a run that needs them.
// `--version` and `--help` answer without loading the TUI.
const {run} = await import('./run.js')
await run(args, retryMode, searchMode, VERSION)
