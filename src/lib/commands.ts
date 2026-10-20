export type CommandScreen = 'history' | 'files'

export type Command = {
  name: string
  label: string
  description: string
  /** Screen opened by the command; palette actions leave it undefined. */
  screen?: CommandScreen
  /** In-place action: runs without leaving the input screen. */
  action?: 'cycle-theme'
}

export const COMMANDS: readonly Command[] = [
  {name: '/historial', label: 'historial', description: 'URLs descargadas anteriormente', screen: 'history'},
  {name: '/descargas', label: 'descargas', description: 'archivos guardados en disco', screen: 'files'},
  {name: '/tema', label: 'tema', description: 'alterna el tema de la interfaz', action: 'cycle-theme'},
]

/** A leading slash with no whitespace — "/" alone is a valid command query. */
export function isCommandQuery(value: string): boolean {
  return value.startsWith('/') && !/\s/.test(value)
}

/**
 * Commands whose label starts with the typed query. The order is the registry
 * order, never the match order, so the menu does not reshuffle while typing.
 */
export function matchCommands(value: string): Command[] {
  if (!isCommandQuery(value)) return []
  const query = value.slice(1).toLowerCase()
  return COMMANDS.filter(command => command.label.toLowerCase().startsWith(query))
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
