import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {normalizeThemeMode, type ThemeMode} from '../theme.js'
import {isLocale, t, type Locale} from './i18n.js'

/**
 * Persistent herlink settings (REQ-031).
 *
 * Separate from templates.json on purpose: templates are argument LISTS the user
 * assembles per download, this is herlink's own configuration. Keeping them apart
 * means a broken template never costs the user their settings, and vice versa.
 *
 * Read at call time, never at module load, so tests can point HOME elsewhere —
 * the convention termux.ts, clipboard.ts, history.ts and extra-args.ts follow.
 */
export function configFilePath(): string {
  if (process.platform === 'win32') {
    const base = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming')
    return path.join(base, 'herlink', 'config.json')
  }
  return path.join(os.homedir(), '.config', 'herlink', 'config.json')
}

export type HerlinkConfig = {
  /** Filename pattern without the extension; see filename-template.ts. */
  filenameTemplate?: string
  /** User agent kept next to the cookie jar so both match the same browser. */
  userAgent?: string
  /**
   * Interface language chosen in the palette. Absent means Spanish (herlink's
   * default), so an existing config keeps behaving exactly as before.
   */
  language?: Locale
  /** 2.6: hold the run on cellular/tethered links. Absent means off. */
  wifiOnly?: boolean
  /**
   * Command that opens a finished file when the user presses `o` (extra
   * arguments ride along, the file path goes last). Absent means the
   * system opener for the platform.
   */
  player?: string
  /**
   * Interface theme chosen in the palette. Absent means 'warm', the matte
   * charcoal palette herlink ships with; --theme still wins for a single run.
   */
  theme?: ThemeMode
  /**
   * Last app version whose first-run / what's-new panel was dismissed. Absent
   * means the panel has never been shown; a different value means an upgrade.
   */
  seenVersion?: string
  /**
   * Cobalt instance used as a fallback extractor for Facebook links (REQ-041).
   *
   * Optional and off until a token is supplied: the public instance rejects
   * unauthenticated requests, so herlink does not call it speculatively. See
   * facebook.ts for the measurement behind that.
   */
  cobalt?: {instance?: string; token?: string}
}

export async function loadConfig(): Promise<{config: HerlinkConfig} | {error: string}> {
  const file = configFilePath()
  let raw: string
  try {
    raw = await fs.readFile(file, 'utf8')
  } catch {
    // no config yet is the normal state, not a failure
    return {config: {}}
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    return {error: t('config.invalidJson', {file, error: error instanceof Error ? error.message : String(error)})}
  }
  return parseConfig(parsed, file)
}

/**
 * Validate a config-shaped value read from any source (config.json or a
 * backup). Keeping the rules here means a restored backup cannot smuggle in a
 * field the normal loader would reject.
 */
export function parseConfig(value: unknown, file: string): {config: HerlinkConfig} | {error: string} {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return {error: t('config.notObject', {file})}
  }
  const {filenameTemplate, cobalt, language, theme, wifiOnly, userAgent, seenVersion, player} =
    value as Record<string, unknown>
  if (filenameTemplate !== undefined && typeof filenameTemplate !== 'string') {
    return {error: t('config.filenameTemplateType', {file})}
  }
  if (userAgent !== undefined && typeof userAgent !== 'string') {
    return {error: t('config.userAgentType', {file})}
  }
  if (seenVersion !== undefined && typeof seenVersion !== 'string') {
    return {error: t('config.seenVersionType', {file})}
  }
  if (wifiOnly !== undefined && typeof wifiOnly !== 'boolean') {
    return {error: t('config.wifiOnlyType', {file})}
  }
  if (player !== undefined && typeof player !== 'string') {
    return {error: t('config.playerType', {file})}
  }
  if (language !== undefined && !isLocale(language)) {
    return {error: t('config.languageType', {file})}
  }
  // 'auto' is the legacy name of 'warm'; normalize instead of rejecting it
  const parsedTheme = normalizeThemeMode(theme)
  if (theme !== undefined && parsedTheme === undefined) {
    return {error: t('config.themeType', {file})}
  }
  let parsedCobalt: {instance?: string; token?: string} | undefined
  if (cobalt !== undefined) {
    if (cobalt === null || typeof cobalt !== 'object' || Array.isArray(cobalt)) {
      return {error: t('config.cobaltType', {file})}
    }
    const {instance, token} = cobalt as Record<string, unknown>
    if (instance !== undefined && typeof instance !== 'string') {
      return {error: t('config.cobaltInstanceType', {file})}
    }
    if (token !== undefined && typeof token !== 'string') {
      return {error: t('config.cobaltTokenType', {file})}
    }
    parsedCobalt = {instance: instance as string | undefined, token: token as string | undefined}
  }
  return {
    config: {
      ...(filenameTemplate === undefined ? {} : {filenameTemplate: filenameTemplate as string}),
      ...(userAgent === undefined ? {} : {userAgent: userAgent as string}),
      ...(language === undefined ? {} : {language: language as Locale}),
      ...(parsedTheme === undefined ? {} : {theme: parsedTheme}),
      ...(wifiOnly === undefined ? {} : {wifiOnly: wifiOnly as boolean}),
      ...(player === undefined ? {} : {player: player as string}),
      ...(seenVersion === undefined ? {} : {seenVersion: seenVersion as string}),
      ...(parsedCobalt === undefined ? {} : {cobalt: parsedCobalt}),
    },
  }
}

/**
 * Merge `patch` into config.json without dropping the keys it does not name.
 *
 * The palette writes `language` here while the filename template and cobalt
 * settings may already be there; replacing the file wholesale would silently
 * lose them. Write-then-rename keeps a crash mid-write from leaving a truncated
 * config that the next startup cannot parse.
 */
export async function saveConfig(patch: Partial<HerlinkConfig>): Promise<void> {
  const file = configFilePath()
  let current: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(await fs.readFile(file, 'utf8'))
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      current = parsed as Record<string, unknown>
    }
  } catch {
    // missing or unparsable config: the patch becomes the new file
  }
  const next = {...current, ...patch}
  await fs.mkdir(path.dirname(file), {recursive: true, mode: 0o700})
  const tmp = `${file}.${process.pid}-${Date.now()}.tmp`
  await fs.writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, {encoding: 'utf8', mode: 0o600})
  await fs.rename(tmp, file)
  await fs.chmod(file, 0o600).catch(() => {})
}
