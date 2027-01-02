import {layoutAbout, type AboutBlock} from './about.js'
import {hints, t, type HintScreen, type Locale} from './i18n.js'

/**
 * The shortcuts document (9.6): `?` from anywhere, the way lazygit, OpenCode
 * and Textual all do it. The rows come from the same hint table the footers
 * render (`hints()`), so the help can never list a key a screen does not
 * have or hide one it does — the footer is the contract, this is its index.
 *
 * One document, one spine (the about screen's, literally: same layout, same
 * left edge), grouped by place the way a person looks for keys: anywhere
 * first, then each screen in the order they meet them.
 */

const GROUP_KEYS: Array<[Parameters<typeof t>[0] | undefined, HintScreen[]]> = [
  [undefined, ['input']],
  ['help.home', ['input']],
  // Search is a mode of the home input, but its ↵/↑↓ meanings are its own; a
  // separate group keeps those facts from being deduped against the home keys.
  ['help.search', ['search']],
  ['help.downloads', ['downloads', 'picker']],
  ['help.entries', ['entries']],
  ['help.done', ['done']],
  ['help.lists', ['history', 'files']],
  ['help.background', ['background']],
  ['help.update', ['update']],
]

const SCREEN_KEYS: Partial<Record<HintScreen, string>> = {
  history: 'history',
  files: 'downloads',
  background: 'background',
}

const SCREEN_TOKEN_ES: Partial<Record<HintScreen, string>> = {
  history: 'historial',
  files: 'descargas',
  background: 'fondo',
}

export function helpBlocks(locale: Locale): AboutBlock[] {
  const label = (key: Parameters<typeof t>[0]) => t(key, undefined, locale)
  const all = hints(locale)
  const blocks: AboutBlock[] = [{kind: 'section', text: label('help.title')}]

  // The everywhere group: the keys every screen shares, read off the input
  // screen (its rows are the shared contract plus its own Enter/^g).
  const shared: Array<[string, string]> = [
    ['?', label('hint.help')],
    ['^c', label('hint.exit')],
    ['esc', label('hint.back')],
  ]
  blocks.push(
    {kind: 'section', text: label('help.always')},
    ...shared.map(([key, text]): AboutBlock => ({kind: 'fact', label: key, value: text})),
  )

  for (const [groupKey, screens] of GROUP_KEYS) {
    if (groupKey === undefined) continue
    blocks.push({kind: 'section', text: label(groupKey)})
    const seen = new Set<string>()
    for (const screen of screens) {
      for (const [key, text] of all[screen]) {
        if (key === '?' || key === '^c' || key === 'esc') continue
        if (seen.has(key)) continue
        seen.add(key)
        blocks.push({kind: 'fact', label: key, value: text})
      }
    }
    if (screens.length === 1) {
      const screen = screens[0]!
      const token = SCREEN_KEYS[screen]
      if (token) {
        blocks.push({
          kind: 'fact',
          label: '/',
          value:
            locale === 'es'
              ? `abrir con /${SCREEN_TOKEN_ES[screen] ?? token}`
              : `open with /${token}`,
        })
      }
    }
  }

  blocks.push({kind: 'body', text: label('help.footer')})
  return blocks
}

export function layoutHelp(locale: Locale, width: number) {
  return layoutAbout(helpBlocks(locale), width)
}
