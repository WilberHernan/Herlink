import {
  type EngineChannel,
  isEngineChannel,
  readEngineStatus,
  updateEngine,
  type EngineStatus,
  type UpdateEngineOptions,
} from './engine.js'
import {isLocale, setActiveLocale, t, type Locale} from './i18n.js'
import {isTermux} from './termux.js'

function usage(): string {
  return `herlink engine\n  ${t('engine.usage')}`
}

function parseChannel(argv: string[]): {channel?: EngineChannel; rest: string[]; error?: string} {
  const rest: string[] = []
  let channel: EngineChannel | undefined
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!
    if (arg === '--channel') {
      const value = argv[index + 1]
      if (!value) return {rest, error: t('engine.unknownChannel', {channel: ''})}
      if (!isEngineChannel(value)) return {rest, error: t('engine.unknownChannel', {channel: value})}
      channel = value
      index++
    } else if (arg.startsWith('--channel=')) {
      const value = arg.slice('--channel='.length)
      if (!isEngineChannel(value)) return {rest, error: t('engine.unknownChannel', {channel: value})}
      channel = value
    } else {
      rest.push(arg)
    }
  }
  return {channel, rest}
}

function statusLine(status: EngineStatus): string[] {
  const lines = [t('engine.status')]
  if (status.active) {
    const source = status.active.source === 'path' ? t('engine.sourcePath') : t('engine.sourceBundled')
    const version = status.active.version ? ` · ${t('engine.version', {version: status.active.version})}` : ''
    lines.push(`${t('engine.active')}: ${source} · ${status.active.binary}${version}`)
  } else {
    lines.push(`${t('engine.active')}: ${t('engine.none')}`)
  }
  const bundledVersion = status.bundled.version
    ? ` · ${t('engine.version', {version: status.bundled.version})}`
    : ` · ${t('engine.none')}`
  lines.push(`${t('engine.bundled')}: ${status.bundled.binary}${bundledVersion}`)
  const tag = status.state.tag ? ` · ${status.state.tag}` : ''
  const updated = status.state.updatedAt ? ` · ${t('engine.updatedAt', {at: status.state.updatedAt})}` : ''
  lines.push(`${t('engine.channel')}: ${status.state.channel}${tag}${updated}`)
  if (status.state.rejected.length > 0) {
    lines.push(t('engine.rejectedHeader'))
    for (const entry of status.state.rejected) {
      lines.push(t('engine.rejectedEntry', {tag: entry.tag, reason: entry.reason}))
    }
  }
  if (!isTermux() && status.active?.source !== 'path') lines.push(t('engine.updateHint'))
  return lines
}

export async function runEngineCommand(
  argv: string[],
  locale: Locale,
  options: UpdateEngineOptions = {},
): Promise<number> {
  const explicitLang = argv.find(arg => arg.startsWith('--lang='))?.slice('--lang='.length)
  if (explicitLang && isLocale(explicitLang)) setActiveLocale(explicitLang)
  else setActiveLocale(locale)

  const withoutLang = argv.filter(arg => !arg.startsWith('--lang='))
  const [command, ...tail] = withoutLang
  if (!command || command === '-h' || command === '--help' || command === 'help') {
    console.log(usage())
    return command ? 0 : 1
  }
  if (command === 'status') {
    if (tail.length > 0) {
      console.error(usage())
      return 1
    }
    const lines = statusLine(await readEngineStatus())
    for (const line of lines) console.log(line)
    return 0
  }
  if (command === 'update') {
    const parsed = parseChannel(tail)
    if (parsed.error) {
      console.error(parsed.error)
      console.error(usage())
      return 1
    }
    if (parsed.rest.length > 0) {
      console.error(usage())
      return 1
    }
    const result = await updateEngine({
      ...options,
      ...(parsed.channel ? {channel: parsed.channel} : {}),
      onStatus: message => console.error(message),
    })
    switch (result.kind) {
      case 'updated':
        console.log(t('engine.updated', {version: result.version}))
        return 0
      case 'current':
        console.log(t('engine.upToDate', {version: result.version}))
        return 0
      case 'rejected':
        console.error(t('engine.rejected', {tag: result.tag, reason: result.reason}))
        return 1
      case 'skipped':
        if (result.reason === 'termux') console.error(t('engine.skippedTermux'))
        else if (result.reason === 'unsupported') console.error(t('engine.skippedUnsupported'))
        else console.error(t('engine.skippedLocked'))
        return 1
      case 'failed':
        console.error(t('engine.failed', {reason: result.message}))
        return 1
    }
  }
  console.error(usage())
  return 1
}
