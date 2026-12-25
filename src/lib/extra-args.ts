import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import {type MessageKey, t} from './i18n.js'

/**
 * Minimal extra-argument passthrough: hand yt-dlp flags herlink does not model.
 *
 * Two entry points, deliberately small:
 *  - `--arg <value>`  repeatable, appended verbatim, for one-off flags
 *  - `--template <n>` a named arg list from ~/.config/herlink/templates.json
 *
 * Why a file and not a flag that takes a whole string: yt-dlp arguments carry
 * values with spaces and quotes, and shell-splitting a user string is how
 * injection bugs and mystery failures are born. A JSON array keeps every element
 * exactly as written.
 *
 * Read at call time, never at module load, so tests can point HOME elsewhere
 * (the convention termux.ts, clipboard.ts and history.ts all follow).
 */
export function templatesFilePath(): string {
  if (process.platform === 'win32') {
    const base = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming')
    return path.join(base, 'herlink', 'templates.json')
  }
  return path.join(os.homedir(), '.config', 'herlink', 'templates.json')
}

export type Templates = Record<string, string[]>

/**
 * Load the template file. A missing file is not an error: it only means the user
 * has not created any, and `--template` is optional. Malformed content IS an
 * error, because silently ignoring a broken config is how a user ends up
 * wondering why their template "does nothing".
 */
export async function loadTemplates(): Promise<{templates: Templates} | {error: string}> {
  const file = templatesFilePath()
  let raw: string
  try {
    raw = await fs.readFile(file, 'utf8')
  } catch {
    return {templates: {}}
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    return {
      error: t('args.templatesInvalidJson', {file, reason: error instanceof Error ? error.message : String(error)}),
    }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {error: t('extra.templatesNotObject', {file})}
  }
  const templates: Templates = {}
  for (const [name, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
      return {error: t('extra.templateNotList', {file, name})}
    }
    templates[name] = value as string[]
  }
  return {templates}
}

/**
 * Validate a user-supplied extra argument.
 *
 * A raw argv element is never shell-interpreted, so the only real hazards are
 * confusing yt-dlp's positional parsing (a bare token becomes another URL) and
 * options that would silently undo herlink's own behaviour. Both are worth a
 * parse-time error; silently losing a download to a typo is the failure mode
 * this whole feature has to avoid.
 */
const DANGEROUS_EXTRA = new Map<string, MessageKey>([
  ['-o', 'extra.block.output'],
  ['--output', 'extra.block.output'],
  // P1: the four entries below were NOT blocked at first and each one is a
  // bypass of a rule above or beside it. Audited by passing each one through
  // validateExtraArg, not by reading this list.
  ['-P', 'extra.block.paths'],
  ['--paths', 'extra.block.paths'],
  // outtmpl and -o write the SAME dest, and the later occurrence wins, so
  // --output-template silently replaces herlink's naming too
  ['--output-template', 'extra.block.outputTemplate'],
  // the widest bypass of all: a different config file can set any option at all
  ['--config-location', 'extra.block.configLocation'],
  ['--config-locations', 'extra.block.configLocation'],
  ['-i', 'extra.block.ignoreErrors'],
  ['--ignore-errors', 'extra.block.breakErrors'],
  ['--abort-on-error', 'extra.block.abortOnError'],
  ['--no-abort-on-error', 'extra.block.noAbortOnError'],
  ['--playlist-start', 'extra.block.playlistWindow'],
  ['--playlist-end', 'extra.block.playlistWindow'],
  ['--playlist-items', 'extra.block.playlistWindow'],
  ['--print', 'extra.block.print'],
  ['--progress-template', 'extra.block.progressTemplate'],
  ['--no-quiet', 'extra.block.noQuiet'],
  // REQ-032: herlink owns the downloader choice now that --aria2c exists, and
  // an override would skip the availability check AND the "no live progress"
  // notice that comes with an external downloader — the user would get neither
  // the hint about installing aria2c nor the warning that the bar freezes.
  ['--downloader', 'extra.block.downloader'],
  ['--external-downloader', 'extra.block.downloader'],
  ['--downloader-args', 'extra.block.downloaderArgs'],
  ['--external-downloader-args', 'extra.block.downloaderArgs'],
  // 3.4: sections are validated at parse and change the downloader choice, so
  // a raw passthrough would skip both checks and fail deep inside yt-dlp.
  ['--download-sections', 'extra.block.sections'],
  ['--force-keyframes-at-cuts', 'extra.block.sections'],
  ['--no-force-keyframes-at-cuts', 'extra.block.sections'],
  // Security: command execution and arbitrary file read/write hooks must never
  // be injected through passthrough args or templates.
  ['--exec', 'extra.block.exec'],
  ['--exec-before-download', 'extra.block.exec'],
  ['--exec-after-move', 'extra.block.exec'],
  ['--batch-file', 'extra.block.batchFile'],
  ['-a', 'extra.block.batchFile'],
  ['--load-info-json', 'extra.block.loadInfoJson'],
  ['--print-to-file', 'extra.block.printToFile'],
  ['--netrc', 'extra.block.netrc'],
  ['--netrc-location', 'extra.block.netrc'],
  ['--netrc-cmd', 'extra.block.netrc'],
  ['--plugin-dirs', 'extra.block.pluginDirs'],
  ['--ffmpeg-location', 'extra.block.ffmpegLocation'],
])

function blockedExtraReason(flag: string): MessageKey | undefined {
  const direct = DANGEROUS_EXTRA.get(flag)
  if (direct) return direct
  // yt-dlp exec hooks accept phase/action forms such as --exec-before-download.
  if (flag === '--exec' || flag.startsWith('--exec-')) return 'extra.block.exec'
  return undefined
}

export function validateExtraArg(value: string): {value: string} | {error: string} {
  if (value === '') return {error: t('args.argNeedsValue')}
  // One --arg is exactly one argv element, and it must start with a dash.
  // A bare token after the url would be read by yt-dlp as a SECOND url, which
  // is the confusing way to lose a download. An option that takes its own value
  // therefore uses the `=` form — optparse supports --opt=value natively, so
  // "--arg --user-agent=Mozilla/5.0" arrives as one element with nothing to
  // guess. Templates are the escape hatch for lists that need separate tokens.
  if (!value.startsWith('-')) {
    return {error: t('extra.argNeedsDash', {value})}
  }
  const flag = value.split('=')[0]!
  const conflict = blockedExtraReason(flag)
  if (conflict) return {error: t('extra.argBlocked', {flag, reason: t(conflict)})}
  return {value}
}

/**
 * Validate the argument list of a selected template.
 *
 * Templates are lists, not single elements, so a bare token is legal there
 * ("-f", "bestaudio" is the normal shape) and validateExtraArg does not apply.
 * The blocklist check does: a template is a file the user can edit by hand and
 * come back to, and a blocked option sitting in it is exactly the silent
 * surprise this feature must not have. Only dash-prefixed elements are checked.
 */
export function validateTemplateArgs(name: string, args: string[]): {args: string[]} | {error: string} {
  for (const element of args) {
    if (!element.startsWith('-')) continue // a value, not an option
    const flag = element.split('=')[0]!
    const conflict = blockedExtraReason(flag)
    if (conflict) {
      return {error: t('extra.templateUsesBlocked', {name, flag, reason: t(conflict)})}
    }
  }
  return {args}
}

/**
 * Resolve the final extra-argument list: template first, then --arg.
 *
 * Order matters and is deliberate — yt-dlp's optparse lets a later occurrence
 * win for store-style options, so an explicit --arg can override what a
 * template set, which is the useful relationship. herlink's own flags are
 * emitted before either, so a template can never silently rewrite the resume,
 * retry or playlist behaviour this app depends on.
 */
export function resolveExtraArgs(template: string[] | undefined, args: string[] | undefined): string[] {
  return [...(template ?? []), ...(args ?? [])]
}
