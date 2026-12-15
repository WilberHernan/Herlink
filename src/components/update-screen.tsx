import {Box, Text, useInput} from 'ink'
import {clampScroll} from '../lib/about.js'
import type {UpdateLine, UpdateRole} from '../lib/update-view.js'
import {useTheme, type Theme} from '../theme.js'

/**
 * The update screen: a short document, not a list.
 *
 * It answers three questions in order — what am I running, is there something
 * newer, and how do I get it — then stops. Nothing here changes the running
 * checkout: `git pull` and `npm run build` would mutate the files the process
 * is reading, so the screen hands the exact command to the shell instead and
 * asks for a restart.
 *
 * It scrolls like the about page because the document can outgrow a 24-row
 * terminal once the command and the release URL wrap. Re-check (`r`), release
 * notes (`o`) and back (`esc`) live in App's global handler.
 */
function inkFor(theme: Theme, role: UpdateRole): string {
  if (role === 'title') return theme.emphasized
  return theme[role]
}

export function UpdateScreen({
  lines,
  scroll,
  limit,
  width,
  docWidth,
  onScroll,
  isActive,
}: {
  lines: UpdateLine[]
  scroll: number
  limit: number
  width: number
  docWidth: number
  onScroll: (delta: number) => void
  isActive: boolean
}) {
  const theme = useTheme()
  // Clamp here as well as in App: a language switch re-wraps the copy and the
  // window must never render past the end of the new document.
  const top = clampScroll(scroll, lines.length, limit)
  const visible = lines.slice(top, top + limit)

  useInput(
    (_input, key) => {
      if (key.upArrow) onScroll(-1)
      else if (key.downArrow) onScroll(1)
      else if (key.pageUp) onScroll(-limit)
      else if (key.pageDown) onScroll(limit)
      else if (_input === 'k' || _input === 'K') onScroll(-1)
      else if (_input === 'j' || _input === 'J') onScroll(1)
    },
    {isActive},
  )

  return (
    <Box flexDirection="column" width={width} alignItems="center">
      <Box flexDirection="column" width={docWidth} alignItems="flex-start">
        {visible.map((line, index) => (
          <Text key={index} bold={line.bold} color={inkFor(theme, line.role)} wrap="truncate">
            {line.text || ' '}
          </Text>
        ))}
      </Box>
    </Box>
  )
}
