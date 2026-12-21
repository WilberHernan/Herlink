import {Box, Text} from 'ink'
import {ScrollableList, type ItemProps} from './scrollable-list.js'
import {useTheme} from '../theme.js'

export type ListItem = {key?: string; label: string; value: number}

/**
 * Visible rows for a list screen. With the rose the chrome claims ~32 lines;
 * with the compact wordmark it claims ~17. 24 is the most a browse list needs
 * before scrolling stops being useful, and 4 keeps a list usable in a short
 * terminal.
 */
export const listLimit = (termRows: number, compactHeader: boolean): number =>
  Math.max(4, Math.min(24, termRows - (compactHeader ? 17 : 32)))

/** Copy of ChoiceIndicator: one blank cell so rows share the picker's rhythm. */
function ListIndicator() {
  return (
    <Box marginRight={1}>
      <Text> </Text>
    </Box>
  )
}

function ListRow({isSelected, label}: ItemProps) {
  const theme = useTheme()
  return (
    <Text
      bold={isSelected}
      color={isSelected ? theme.text : theme.muted}
      backgroundColor={isSelected ? theme.selection : undefined}
    >
      {label}
    </Text>
  )
}

/**
 * A titled list that fills the space between the logo and the footer. The
 * keys belong to ScrollableList (arrows, j/k, 1-9, Enter); Esc goes back to
 * the input through App, which also owns the screen switch.
 */
export function ListScreen({
  title,
  subtitle,
  items,
  selectedIndex,
  onActiveIndexChange,
  onSelect,
  emptyText,
  termRows,
  width,
  compactHeader,
}: {
  title: string
  subtitle: string
  items: ListItem[]
  selectedIndex: number
  onActiveIndexChange: (index: number) => void
  onSelect?: (item: ListItem) => void
  emptyText: string
  termRows: number
  width: number
  compactHeader: boolean
}) {
  const theme = useTheme()
  return (
    // one left spine: title, subtitle and rows all start at the same edge,
    // the way the about document already worked — centring the title over
    // left-aligned rows put three axes on one screen
    <Box flexDirection="column" width={width}>
      <Text bold color={theme.text}>
        {title}
      </Text>
      {/* The picker pairs its bold title with a blank line before the muted
          meta line; the list header follows the same rhythm so the caption
          never reads as a second line of the title. */}
      <Text> </Text>
      <Text color={theme.muted}>{subtitle}</Text>
      <Text> </Text>
      {items.length === 0 ? (
        <Box alignItems="center" width={width}>
          <Text color={theme.muted}>{emptyText}</Text>
        </Box>
      ) : (
        <Box flexDirection="column" width={width}>
          <ScrollableList
            items={items}
            limit={listLimit(termRows, compactHeader)}
            selectedIndex={selectedIndex}
            onActiveIndexChange={onActiveIndexChange}
            onSelect={onSelect}
            indicatorComponent={ListIndicator}
            itemComponent={ListRow}
          />
        </Box>
      )}
    </Box>
  )
}
