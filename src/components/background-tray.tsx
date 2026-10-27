import {Box, Text} from 'ink'
import {truncate} from '../lib/format.js'
import {
  TRAY_BAR_COLUMNS,
  TRAY_BAR_WIDTH,
  trayMore,
  trayRows,
  trayWidths,
  type TrayEntry,
  type TrayTone,
} from '../lib/tray.js'
import {ProgressBar} from './progress-bar.js'
import {useTheme} from '../theme.js'

/**
 * The background jobs, as one centred block inside the page. Each row is the
 * same width as its siblings, so the bars line up under each other, and the
 * block as a whole is centred by the parent instead of stretching to the box
 * edge — a bar pinned to column 0 under a centred logo reads as a second,
 * unrelated column. Its only job is to keep background work visible and
 * honest: a job that is moving shows its bar, a job that ended shows a mark.
 *
 * It never announces a path and never opens a screen. Completion is a ✓, not
 * a dialog; with five files in flight, five dialogs would be the bug.
 */
export function BackgroundTray({
  entries,
  width,
  limit,
  columns,
}: {
  entries: readonly TrayEntry[]
  width: number
  limit: number
  columns: number
}) {
  const theme = useTheme()
  const {rows, hidden} = trayRows(entries, limit)
  const w = trayWidths(Math.min(width, columns))
  if (rows.length === 0 && hidden === 0) return null

  const tailColor = (tone: TrayTone): string => {
    if (tone === 'done') return theme.success
    if (tone === 'failed') return theme.error
    return theme.muted
  }
  const labelColor = (tone: TrayTone): string => (tone === 'queued' ? theme.muted : theme.text)

  // the rows share one width so the bars align under each other, but the width
  // is the widest thing actually shown, not the widest thing the terminal could
  // hold: padding every label out to the column limit leaves a trail of blank
  // cells that pushes the visible block off centre.
  const labels = rows.map(row => truncate(row.label, w.label))
  const labelW = labels.reduce((max, label) => Math.max(max, label.length), 0)
  const tails = w.meta > 0 ? rows.map(row => truncate(row.tail, w.meta)) : []
  const metaW = tails.reduce((max, tail) => Math.max(max, tail.length), 0)
  const detailW = rows.reduce((max, row) => (row.detail ? Math.max(max, truncate(row.detail, w.label).length) : max), 0)
  const groupWidth = Math.max(
    TRAY_BAR_COLUMNS + (labelW > 0 ? 2 + labelW : 0) + (metaW > 0 ? 2 + metaW : 0),
    detailW > 0 ? TRAY_BAR_COLUMNS + 2 + detailW : 0,
  )

  return (
    <Box flexDirection="column" width={groupWidth} alignItems="flex-start">
      {rows.map((row, index) => (
        <Box key={row.id} flexDirection="column">
          {/* The bar is the row's left anchor and it never leaves: 100% when the
              job is done, the fill it reached when it failed, empty while it
              waits. Removing it left a hole with a ✓ floating in front of the
              name — the shape of the row changed exactly when it mattered. */}
          <Text>
            <ProgressBar percent={row.percent} width={TRAY_BAR_WIDTH} />
            <Text color={labelColor(row.tone)}>
              {`  ${labels[index]?.padEnd(labelW) ?? ''}`}
            </Text>
            {w.meta > 0 && row.tail ? (
              <Text color={tailColor(row.tone)}>{`  ${(tails[index] ?? '').padStart(metaW)}`}</Text>
            ) : row.tail && (row.tone === 'done' || row.tone === 'failed') ? (
              <Text color={tailColor(row.tone)}>{` ${row.tail}`}</Text>
            ) : null}
          </Text>
          {row.detail ? (
            <Text color={theme.muted}>
              {' '.repeat(TRAY_BAR_COLUMNS + 2)}
              {truncate(row.detail, w.label)}
            </Text>
          ) : null}
        </Box>
      ))}
      {hidden > 0 ? <Text color={theme.muted}>{trayMore(hidden)}</Text> : null}
    </Box>
  )
}
