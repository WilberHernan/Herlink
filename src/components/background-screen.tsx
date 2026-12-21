import {Box, Text} from 'ink'
import type {TrayEntry} from '../lib/tray.js'
import {BackgroundTray} from './background-tray.js'
import {useTheme} from '../theme.js'

/**
 * The `/fondo` screen: a place you visit to see what is still moving, instead
 * of a strip that has to share the home screen with the input and the keys.
 *
 * The page centres this block, so the first job lands in the middle and every
 * job that joins makes the block taller around it. That is the whole point of
 * the extraction: growth is a property of this list, not of the layout around
 * it — the home screen never moves again because a download started.
 */
export function BackgroundScreen({
  entries,
  width,
  limit,
  columns,
  title,
  subtitle,
  empty,
}: {
  entries: readonly TrayEntry[]
  width: number
  limit: number
  columns: number
  title: string
  subtitle: string
  empty: string
}) {
  const theme = useTheme()
  return (
    <Box flexDirection="column" width={width}>
      <Text bold color={theme.text}>
        {title}
      </Text>
      <Text> </Text>
      <Text color={theme.muted}>{subtitle}</Text>
      <Text> </Text>
      {entries.length > 0 ? (
        <BackgroundTray entries={entries} width={width} limit={limit} columns={columns} />
      ) : (
        <Box alignItems="center" width={width}>
          <Text color={theme.muted}>{empty}</Text>
        </Box>
      )}
    </Box>
  )
}
