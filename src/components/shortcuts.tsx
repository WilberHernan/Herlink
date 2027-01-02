import type {ReactNode} from 'react'
import {Box, Text} from 'ink'
import {useTheme} from '../theme.js'

const SEP = '  ·  '

/** Columns a row needs: `key label`, keys and labels separated by one space. */
const rowWidth = ([key, label]: [string, string]): number => key.length + 1 + label.length

/** Columns the joined line needs, including the separators. */
export const shortcutsWidth = (items: Array<[string, string]>, leading = 0): number =>
  items.reduce((sum, row) => sum + rowWidth(row), 0) +
  SEP.length * Math.max(0, items.length - 1) +
  (leading > 0 ? leading + SEP.length : 0)

/**
 * Drop rows until the footer fits on ONE line, in this order:
 *
 *  0. The `?` help row first of all (9.6): it points at a document, never at
 *     an action on this screen, so it must never displace a real key. At
 *     phone width the help stays one press away; it just stops advertising.
 *  1. Convenience rows next (recall, scroll, pause): anything that is not the
 *     first row, `↵`, `esc` or `^c`. Those four are the screen's contract —
 *     its primary action, its confirm, its way back and its exit — and at
 *     phone width they are exactly what a first-time user is looking for.
 *  2. Then `^c`: quitting is the one binding every terminal user knows
 *     without being told, so it gives way before `esc` does.
 *  3. Then `esc`, and only then anything else.
 *
 * A wrapped footer would push the whole centered block down a line, so fitting
 * is not cosmetic: it is what keeps the layout stable at 40 columns. Two rows
 * are the floor: the primary action never disappears.
 */
export function fitShortcuts(
  items: Array<[string, string]>,
  maxWidth: number | undefined,
  leading = 0,
  /**
   * Keys whose row is part of this screen's core contract even when it is not
   * the first row. Search's ↑↓ is the case: browsing the matches is the action,
   * so at phone width it must not be sacrificed as a mere convenience.
   */
  protectKeys: readonly string[] = [],
): Array<[string, string]> {
  if (!maxWidth) return items
  let rows = [...items]
  const dropAt = (index: number) => {
    rows = [...rows.slice(0, index), ...rows.slice(index + 1)]
  }
  while (rows.length > 2 && shortcutsWidth(rows, leading) > maxWidth) {
    const help = rows.findIndex(row => row[0] === '?')
    if (help !== -1) {
      dropAt(help)
      continue
    }
    const convenience = rows.findIndex(
      (row, index) =>
        index > 0 &&
        row[0] !== '↵' &&
        row[0] !== 'esc' &&
        row[0] !== '^c' &&
        !protectKeys.includes(row[0]),
    )
    if (convenience !== -1) {
      dropAt(convenience)
      continue
    }
    const quit = rows.findIndex(row => row[0] === '^c')
    if (quit > 0) {
      dropAt(quit)
      continue
    }
    const back = rows.findIndex(row => row[0] === 'esc')
    if (back > 0) {
      dropAt(back)
      continue
    }
    dropAt(1)
  }
  return rows
}

/**
 * Discreet footer: one line of shortcuts.
 * Keys render in plain `text` (no chips), labels in `muted`, joined by
 * `  ·  ` in `border`. The `${key} ${label}` substring is kept intact so the
 * click-map keeps matching (e.g. `↵ descargar`, `^c salir`). `leading` renders
 * before the items, joined by the same separator.
 */
export function Shortcuts({
  items,
  leading,
}: {
  items: Array<[string, string]>
  leading?: ReactNode
}) {
  const theme = useTheme()
  return (
    <Box flexDirection="column" alignItems="center">
      <Box>
        <Text>
          {leading ? (
            <>
              {leading}
              <Text color={theme.border}>{SEP}</Text>
            </>
          ) : null}
          {items.map(([key, label], index) => (
            <Text key={`${key}-${label}`}>
              {index > 0 ? <Text color={theme.border}>{SEP}</Text> : null}
              <Text color={theme.text}>{key}</Text>
              <Text color={theme.muted}> {label}</Text>
            </Text>
          ))}
        </Text>
      </Box>
    </Box>
  )
}
