import {spawnSync} from 'node:child_process'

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

/** Open a downloaded file with the system player/viewer. Same honesty as openUrl. */
export function openFile(
  filePath: string,
  options: {platform?: NodeJS.Platform; termux?: boolean; run?: typeof spawnSync} = {},
): OpenResult {
  return tryOpen(
    openFileCommands(filePath, {
      platform: options.platform ?? process.platform,
      termux: options.termux ?? false,
    }),
    options.run ?? spawnSync,
  )
}
