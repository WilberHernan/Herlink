import {Box, Text, useInput} from 'ink'
import {type AboutDoc, clampScroll} from '../lib/about.js'
import {useTheme} from '../theme.js'

/**
 * The about screen: the rose on top (the author's signature goes there once it
 * exists), then a document that scrolls inside the rows it is given.
 *
 * The text block is left-aligned inside a centred column on purpose. Centred
 * prose is what a poster does; a screen read top to bottom, section after
 * section, wants one straight left edge — the eye only has to travel down.
 *
 * Keys: ↑↓ / j k one line, PgUp/PgDn one window. Esc (back) and `o` (repo) are
 * owned by App's global handler, the same place every other screen's keys live.
 */
export function AboutScreen({
  doc,
  scroll,
  limit,
  width,
  docWidth,
  onScroll,
  isActive,
}: {
  doc: AboutDoc
  scroll: number
  limit: number
  width: number
  docWidth: number
  onScroll: (delta: number) => void
  isActive: boolean
}) {
  const theme = useTheme()
  // clamp here as well as in App: the document can be shorter than the last
  // offset the user reached (a language switch re-wraps the copy), and the
  // window must never render past the end
  const top = clampScroll(scroll, doc.lines.length, limit)
  const visible = doc.lines.slice(top, top + limit)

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
        {visible.map((line, index) => {
          if (line.kind === 'gap') return <Text key={index}> </Text>
          if (line.kind === 'section') {
            return (
              <Text key={index} bold color={theme.emphasized} wrap="truncate">
                {line.text}
              </Text>
            )
          }
          if (line.kind === 'fact') {
            return (
              <Text key={index} color={theme.text} wrap="truncate">
                {/* an empty label on a wrapped fact is a blank gutter, not a
                    missing column: the value keeps its left edge */}
                <Text color={theme.muted}>{(line.label || '').padEnd(doc.labelWidth)}  </Text>
                {line.text}
              </Text>
            )
          }
          // body and sites: the same ink. Sites are not a different kind of
          // fact, they are the same paragraph with a shorter rhythm.
          return (
            <Text key={index} color={theme.text}>
              {line.text}
            </Text>
          )
        })}
      </Box>
    </Box>
  )
}
