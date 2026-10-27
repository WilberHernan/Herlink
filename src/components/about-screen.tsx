import {Box, Text, useInput} from 'ink'
import {type AboutDoc, clampScroll, SIGNATURE_ART} from '../lib/about.js'
import {useTheme} from '../theme.js'

/**
 * The about screen: the author's signature on top, then a document that scrolls
 * inside the rows it is given.
 *
 * One spine: titles, prose and the site list all start on the same left edge
 * of a centred column. Centred prose is what a poster does, and a centred title
 * over left-aligned prose leaves the eye tracking two axes at once — the title
 * stops belonging to the text under it. Only the signature is centred, because
 * it is a mark, not a line of the document.
 *
 * Facts are the one place with a second axis: labels are right-aligned into the
 * gutter so every value starts in the same column. That column is the only
 * vertical line on the page that is not the left spine, and it earns its place
 * by making four rows read as one table.
 *
 * Keys: ↑↓ / j k one line, PgUp/PgDn one window. Esc (back) and `o` (repo) are
 * owned by App's global handler, the same place every other screen's keys live.
 */
export function Signature() {
  const theme = useTheme()
  return (
    // flexShrink=0 — thirteen rows of art are not negotiable; without it yoga
    // crushes the signature before it takes a line from the document
    <Box flexDirection="column" flexShrink={0} alignItems="center">
      {SIGNATURE_ART.map((row, index) => (
        <Text key={index} color={theme.text}>
          {row}
        </Text>
      ))}
    </Box>
  )
}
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
          if (line.kind === 'factLabel') {
            return (
              <Text key={index} color={theme.muted} wrap="truncate">
                {line.text}
              </Text>
            )
          }
          if (line.kind === 'fact') {
            return (
              <Text key={index} color={theme.text} wrap="truncate">
                {/* right-aligned labels: a short label ends where a long one
                    does, so the values form one column. An empty label on a
                    wrapped fact is that same blank gutter, not a missing cell */}
                <Text color={theme.muted}>{(line.label || '').padStart(doc.labelWidth)}  </Text>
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
