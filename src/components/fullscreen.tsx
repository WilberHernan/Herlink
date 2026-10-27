import type {ReactNode} from 'react'
import {Box, useWindowSize} from 'ink'
import {useTheme} from '../theme.js'

/**
 * The app's frame. Everything is centred vertically, About included: the page
 * used to be anchored to the top so its signature read like a letterhead, but
 * on a tall terminal that left the whole block hugging the ceiling with a void
 * under it — it read as misplaced next to every other screen, which all sit in
 * the middle. The block carries its own air above the mark and its own gap
 * above the keys, so centring it centres the page, not just its art.
 */
export function FullScreen({children}: {children: ReactNode}) {
  const theme = useTheme()
  const {columns, rows} = useWindowSize()

  return (
    <Box
      width={columns}
      height={rows - 1}
      flexDirection="column"
      alignItems="center"
      justifyContent="center"
      backgroundColor={theme.background}
    >
      {/* single wrapper so centering leftover lands on ONE node: when the
          leftover is odd, yoga gives every direct child a *.5 y-position and
          rounds each one independently — spacer rows collapse into their
          neighbors while extra blanks open up elsewhere */}
      <Box flexDirection="column" alignItems="center" flexShrink={0} justifyContent="center">
        {children}
      </Box>
    </Box>
  )
}
