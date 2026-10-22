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
 *  1. `^c` goes first. Quitting is the one binding every terminal user knows
 *     without being told, and it is the same on every screen.
 *  2. Then the earliest middle row. The first row is the screen's primary
 *     action and always stays; the key-specific cancel/back rows outrank the
 *     convenience ones (recall, scroll) that sit beside them.
 *
 * A wrapped footer would push the whole centered block down a line, so fitting
 * is not cosmetic: it is what keeps the layout stable at 40 columns.
 */
export function fitShortcuts(
  items: Array<[string, string]>,
  maxWidth: number | undefined,
  leading = 0,
): Array<[string, string]> {
  if (!maxWidth) return items
  let rows = [...items]
  if (shortcutsWidth(rows, leading) > maxWidth && rows.length > 1 && rows.at(-1)?.[0] === '^c') {
    rows = rows.slice(0, -1)
  }
  while (rows.length > 2 && shortcutsWidth(rows, leading) > maxWidth) {
    rows = [rows[0]!, ...rows.slice(2)]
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
