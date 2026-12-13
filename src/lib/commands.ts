import {getActiveLocale, t, type Locale} from './i18n.js'

export type CommandScreen = 'history' | 'files' | 'background' | 'about'

export type Command = {
  name: string
  label: string
  description: string
  /** Screen opened by the command; palette menus leave it undefined. */
  screen?: CommandScreen
  /**
   * Submenu opened in place of the command list. The palette stays inside the
   * input screen, so choosing a theme or a language never costs the URL the
   * user already typed.
   */
  menu?: 'theme' | 'language'
  /**
   * An action runs in place instead of opening a screen or a chooser. `/update`
   * prints the exact, install-method-aware command instead of changing code
   * behind the user's back.
   */
  action?: 'update'
  /**
   * Tokens other than the visible label that still match. `/historial` keeps
   * working after switching to English (and `/history` before switching), so a
   * muscle-memory command never dead-ends on a language change.
   */
  aliases?: readonly string[]
}

/**
 * The palette registry for one locale. Rebuilt per call instead of cached: the
 * app is a single process, the list is four entries, and a module-level cache
 * would freeze whatever locale happened to be active at import time.
 */
export function commands(locale: Locale = getActiveLocale()): readonly Command[] {
  const label = (key: Parameters<typeof t>[0]) => t(key, undefined, locale)
  const history: Command = {
    name: locale === 'en' ? '/history' : '/historial',
    label: label('cmd.history'),
    description: label('cmd.historyDescription'),
    screen: 'history',
    aliases: [locale === 'en' ? '/historial' : '/history'],
  }
  const files: Command = {
    name: locale === 'en' ? '/downloads' : '/descargas',
    label: label('cmd.files'),
    description: label('cmd.filesDescription'),
    screen: 'files',
    aliases: [locale === 'en' ? '/descargas' : '/downloads'],
  }
  const background: Command = {
    name: locale === 'en' ? '/background' : '/fondo',
    label: label('cmd.background'),
    description: label('cmd.backgroundDescription'),
    screen: 'background',
    aliases: [locale === 'en' ? '/fondo' : '/background'],
  }
  const theme: Command = {
    name: locale === 'en' ? '/theme' : '/tema',
    label: label('cmd.theme'),
    description: label('cmd.themeDescription'),
    menu: 'theme',
    aliases: [locale === 'en' ? '/tema' : '/theme'],
  }
  const language: Command = {
    name: locale === 'en' ? '/language' : '/idioma',
    label: label('cmd.language'),
    description: label('cmd.languageDescription'),
    menu: 'language',
    aliases: [locale === 'en' ? '/idioma' : '/language'],
  }
  const update: Command = {
    name: '/update',
    label: label('cmd.update'),
    description: label('cmd.updateDescription'),
    action: 'update',
    aliases: ['/actualizar'],
  }
  const about: Command = {
    name: locale === 'en' ? '/about' : '/acerca',
    label: label('cmd.about'),
    description: label('cmd.aboutDescription'),
    screen: 'about',
    aliases: [locale === 'en' ? '/acerca' : '/about'],
  }
  return [history, files, background, theme, language, update, about]
}

/** Spanish registry, kept as the default export shape tests and callers know. */
export const COMMANDS: readonly Command[] = commands('es')

/** A leading slash with no whitespace — "/" alone is a valid command query. */
export function isCommandQuery(value: string): boolean {
  return value.startsWith('/') && !/\s/.test(value)
}

/**
 * Commands whose name, label, or alias matches the typed query. A single
 * character keeps prefix matching (so /h stays tight); two or more characters
 * also match anywhere inside the name, label, or alias, so the palette works as
 * a small settings search. The order is the registry order, never the match
 * order, so the menu does not reshuffle while typing.
 */
export function matchCommands(value: string, locale: Locale = getActiveLocale()): Command[] {
  if (!isCommandQuery(value)) return []
  const query = value.slice(1).toLowerCase()
  return commands(locale).filter(command => {
    const name = command.name.slice(1).toLowerCase()
    const label = command.label.toLowerCase()
    const aliases = (command.aliases ?? []).map(alias => alias.slice(1).toLowerCase())
    const tokens = [name, label, ...aliases]
    const prefix = tokens.some(token => token.startsWith(query))
    if (prefix) return true
    // Substring search kicks in at 2+ chars to avoid noisy single-letter hits.
    return query.length >= 2 && tokens.some(token => token.includes(query))
  })
}

/** One ↑/↓ step with wrap-around; count === 0 has nowhere to move. */
export function nextCommandIndex(index: number, delta: -1 | 1, count: number): number {
  if (count === 0) return 0
  const current = Math.min(Math.max(0, index), count - 1)
  return (current + delta + count) % count
}

/** Keep a controlled index inside the current match list. */
export function clampCommandIndex(index: number, count: number): number {
  if (count === 0) return 0
  return Math.min(Math.max(0, index), count - 1)
}
