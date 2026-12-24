import {spawn, spawnSync, type ChildProcess} from 'node:child_process'
import {accessSync, constants, existsSync} from 'node:fs'
import path from 'node:path'

/**
 * Opening a URL without pretending it worked.
 *
 * There is no portable "open this in a browser" on a terminal, so the app tries
 * the platform's own opener and reports failure instead of exiting quietly.
 *
 * Termux: `termux-open-url` is the sanctioned way, and it is a thin wrapper
 * around `am start --user <id> -a android.intent.action.VIEW -d <url>` — which
 * is why that exact command is the fallback when termux-tools is not installed.
 * Desktop: `xdg-open` (freedesktop), `open` (macOS), `cmd /c start` (Windows).
 */
export type OpenCommand = [string, ...string[]]

export function openUrlCommands(
  url: string,
  options: {platform: NodeJS.Platform; termux: boolean},
): OpenCommand[] {
  if (options.termux) {
    return [
      ['termux-open-url', url],
      ['am', 'start', '--user', '0', '-a', 'android.intent.action.VIEW', '-d', url],
    ]
  }
  if (options.platform === 'darwin') return [['open', url]]
  if (options.platform === 'win32') return [['cmd', '/c', 'start', '', url]]
  return [['xdg-open', url]]
}

export type OpenResult = {ok: true} | {ok: false; reason: string}

/**
 * I open files with the same platform openers as URLs. On Termux,
 * `termux-open` is the file opener (termux-open-url is its URL cousin) and
 * the am VIEW intent wants a file:// URI where a URL wants the bare string.
 */
export function openFileCommands(
  filePath: string,
  options: {platform: NodeJS.Platform; termux: boolean},
): OpenCommand[] {
  if (options.termux) {
    return [
      ['termux-open', filePath],
      ['am', 'start', '--user', '0', '-a', 'android.intent.action.VIEW', '-d', `file://${filePath}`],
    ]
  }
  if (options.platform === 'darwin') return [['open', filePath]]
  if (options.platform === 'win32') return [['cmd', '/c', 'start', '', filePath]]
  return [['xdg-open', filePath]]
}

/** Try each candidate in order; the first one that exits cleanly wins. */
function tryOpen(commands: OpenCommand[], run: typeof spawnSync): OpenResult {
  let reason = 'no opener found'
  for (const [command, ...args] of commands) {
    // An opener that hangs must not freeze the TUI: it only has to hand the
    // target over, it does not own the session.
    const result = run(command, args, {stdio: 'ignore', timeout: 4000, windowsHide: true})
    if (!result.error) return {ok: true}
    reason = result.error.message
  }
  return {ok: false, reason}
}

export function openUrl(
  url: string,
  options: {platform?: NodeJS.Platform; termux?: boolean; run?: typeof spawnSync} = {},
): OpenResult {
  return tryOpen(
    openUrlCommands(url, {
      platform: options.platform ?? process.platform,
      termux: options.termux ?? false,
    }),
    options.run ?? spawnSync,
  )
}

/** Split a configured player command into argv, honoring simple quoting. */
export function splitPlayerCommand(player: string): string[] {
  const parts: string[] = []
  let current = ''
  let quote: string | undefined
  let escaped = false
  let started = false
  const chars = [...player]
  for (let index = 0; index < chars.length; index++) {
    const ch = chars[index]!
    if (escaped) {
      current += ch
      escaped = false
      started = true
      continue
    }
    if (ch === '\\' && quote === '"') {
      // inside double quotes a backslash only escapes ", \, $ and ` (shell
      // rules); before anything else it stays literal, so Windows paths
      // like "C:\Program Files\mpv" survive intact
      const next = chars[index + 1]
      if (next === '"' || next === '\\' || next === '$' || next === '`') {
        escaped = true
      } else {
        current += ch
        started = true
      }
      continue
    }
    if (quote !== undefined) {
      if (ch === quote) quote = undefined
      else current += ch
      started = true
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      started = true
      continue
    }
    if (ch === ' ' || ch === '\t') {
      if (started) {
        parts.push(current)
        current = ''
        started = false
      }
      continue
    }
    current += ch
    started = true
  }
  if (started) parts.push(current)
  return parts
}

function executableExistsSync(command: string): boolean {
  const candidates = [command]
  if (process.platform === 'win32' && !/\.(exe|cmd|bat)$/i.test(command)) {
    candidates.push(`${command}.exe`, `${command}.cmd`)
  }
  for (const candidate of candidates) {
    if (candidate.includes('/') || candidate.includes('\\')) {
      try {
        accessSync(candidate, constants.X_OK)
        return true
      } catch {
        continue
      }
    }
    for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
      if (dir && existsSync(path.join(dir, candidate))) return true
    }
  }
  return false
}

/** Open a downloaded file with the system player/viewer. Same honesty as openUrl. */
export function openFile(
  filePath: string,
  options: {
    platform?: NodeJS.Platform
    termux?: boolean
    run?: typeof spawnSync
    player?: string
    spawnDetached?: typeof spawn
  } = {},
): OpenResult {
  if (options.player) return openWithPlayer(filePath, options.player, options.spawnDetached ?? spawn)
  return tryOpen(
    openFileCommands(filePath, {
      platform: options.platform ?? process.platform,
      termux: options.termux ?? false,
    }),
    options.run ?? spawnSync,
  )
}

/**
 * I spawn the configured player detached: a real video player owns the
 * screen for longer than this TUI should freeze for, so I only confirm
 * the binary exists (synchronously, so the failure notice still works)
 * and then let go.
 */
function openWithPlayer(
  filePath: string,
  player: string,
  spawnDetached: typeof spawn,
): OpenResult {
  const [command, ...preArgs] = splitPlayerCommand(player)
  if (command === undefined) return {ok: false, reason: 'no player command'}
  if (!executableExistsSync(command)) return {ok: false, reason: `player not found: ${command}`}
  try {
    const child: ChildProcess = spawnDetached(command, [...preArgs, filePath], {
      stdio: 'ignore',
      detached: true,
      windowsHide: false,
    })
    child.unref()
    return {ok: true}
  } catch (error) {
    return {ok: false, reason: error instanceof Error ? error.message : String(error)}
  }
}
