import {Box, Text} from 'ink'
import {truncate} from '../lib/format.js'
import type {Command} from '../lib/commands.js'
import {t} from '../lib/i18n.js'
import {useTheme} from '../theme.js'

/**
 * Slot height the menu deploys into: one command row per registry entry plus
 * one blank line above and below. The air is not decoration — with the rows
 * touching the input row and the footer, the list read as part of the URL line
 * instead of as a menu. The slot is reserved even while the menu is closed, so
 * opening it never moves the input. A registry entry past the slice would be
 * invisible, so the palette test fails instead of hiding one; /update made the
 * seventh row.
 */
export const COMMAND_ROWS = 7
export const COMMAND_SLOT_ROWS = COMMAND_ROWS + 2

/** Two-cell marker, then the name in a fixed column so descriptions align.
 *  Four cells of air after the longest name (/historial) keep the label and
 *  its description readable as two fields instead of one run-on line. */
const NAME_COLUMN = 14
const MARKER_WIDTH = 2

export function CommandMenu({
  commands,
  selectedIndex,
  width,
  updateAvailable = false,
}: {
  commands: Command[]
  selectedIndex: number
  width: number
  /** a newer release exists: the /update row earns a warning dot */
  updateAvailable?: boolean
}) {
  const theme = useTheme()

  if (commands.length === 0) {
    return (
      <Box width={width} height={1} overflow="hidden">
        <Text color={theme.muted}>{t('ui.noMatches')}</Text>
      </Box>
    )
  }

  const baseDescriptionWidth = Math.max(0, width - MARKER_WIDTH - NAME_COLUMN)
  return (
    <Box flexDirection="column" width={width}>
      {commands.slice(0, COMMAND_ROWS).map((command, index) => {
        const isSelected = index === selectedIndex
        const badge = updateAvailable && command.screen === 'update'
        const descriptionWidth = Math.max(0, baseDescriptionWidth - (badge ? 2 : 0))
        const description = descriptionWidth > 0 ? truncate(command.description, descriptionWidth) : ''
        return (
          <Box key={command.name} width={width} height={1} overflow="hidden">
            <Text color={theme.accent}>{isSelected ? '▸ ' : '  '}</Text>
            <Text
              bold={isSelected}
              color={isSelected ? theme.text : theme.muted}
              backgroundColor={isSelected ? theme.selection : undefined}
            >
              {command.name.padEnd(NAME_COLUMN)}
            </Text>
            {badge ? (
              <Text color={theme.warning} backgroundColor={isSelected ? theme.selection : undefined}>
                {'● '}
              </Text>
            ) : null}
            {description ? (
              <Text color={theme.muted} backgroundColor={isSelected ? theme.selection : undefined}>
                {description}
              </Text>
            ) : null}
          </Box>
        )
      })}
    </Box>
  )
}

/**
 * One option of a palette submenu (theme, language). `current` marks the value
 * in effect, so the list doubles as an answer to "which one am I on?".
 */
export type PaletteChoice = {
  value: string
  label: string
  current: boolean
}

/**
 * Submenu that replaces the command list in the same slot: the theme or the
 * language options, with the live one marked. Same geometry as CommandMenu so
 * opening a submenu never moves the input row or the footer.
 */
export function ChoiceMenu({
  choices,
  selectedIndex,
  width,
}: {
  choices: readonly PaletteChoice[]
  selectedIndex: number
  width: number
}) {
  const theme = useTheme()
  return (
    <Box flexDirection="column" width={width}>
      {choices.slice(0, COMMAND_ROWS).map((choice, index) => {
        const isSelected = index === selectedIndex
        return (
          <Box key={choice.value} width={width} height={1} overflow="hidden">
            <Text color={theme.accent}>{isSelected ? '▸ ' : '  '}</Text>
            <Text
              bold={isSelected}
              color={isSelected ? theme.text : theme.muted}
              backgroundColor={isSelected ? theme.selection : undefined}
            >
              {choice.label.padEnd(NAME_COLUMN)}
            </Text>
            {choice.current ? (
              <Text color={theme.muted} backgroundColor={isSelected ? theme.selection : undefined}>
                {`· ${t('cmd.current')}`}
              </Text>
            ) : null}
          </Box>
        )
      })}
    </Box>
  )
}
