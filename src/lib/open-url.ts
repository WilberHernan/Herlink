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

/** Try each candidate in order; the first one that exits cleanly wins. */
export function openUrl(
  url: string,
  options: {platform?: NodeJS.Platform; termux?: boolean; run?: typeof spawnSync} = {},
): OpenResult {
  const run = options.run ?? spawnSync
  const commands = openUrlCommands(url, {
    platform: options.platform ?? process.platform,
    termux: options.termux ?? false,
  })
  let reason = 'no opener found'
  for (const [command, ...args] of commands) {
    // A browser that hangs must not freeze the TUI: the opener only has to
    // hand the URL over, it does not own the session.
    const result = run(command, args, {stdio: 'ignore', timeout: 4000, windowsHide: true})
    if (!result.error) return {ok: true}
    reason = result.error.message
  }
  return {ok: false, reason}
}
