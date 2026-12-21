import {t, type Locale} from './i18n.js'
import {wrapText} from './format.js'
import {platformLabels} from './platforms.js'

/**
 * The about screen's document model.
 *
 * Kept out of the component for one reason: the interesting decisions here are
 * about words and columns, not about React. A wrapped line that overflows the
 * block, a fact table that stops aligning at 40 columns, a scroll offset that
 * runs past the end — all of it is testable as pure text before ink draws
 * anything.
 *
 * The signature above this document is the author's own art (SIGNATURE_ART),
 * and it lives on this screen only — every other screen keeps the product
 * logo. It is the letterhead of the page, not navigation.
 */
export const REPO_URL = 'https://github.com/WilberHernan/Herlink'

/** `github.com/WilberHernan/Herlink` — what the document shows. */
export const repoLabel = (url: string = REPO_URL): string =>
  url.replace(/^https?:\/\//, '').replace(/\.git$/, '')

export type AboutBlock =
  | {kind: 'section'; text: string}
  | {kind: 'body'; text: string}
  | {kind: 'fact'; label: string; value: string}
  | {kind: 'sites'; items: string[]}

export type AboutLine =
  | {kind: 'gap'}
  | {kind: 'section'; text: string}
  | {kind: 'body'; text: string}
  | {kind: 'fact'; label: string; text: string}
  | {kind: 'factLabel'; text: string}
  | {kind: 'sites'; text: string}

export type AboutDoc = {lines: AboutLine[]; labelWidth: number}

/** The document's column: wide enough to read, never a line across a 4K pane. */
// the same column the input and the lists use (boxWidth in app.tsx), so every
// screen's left edge lands on one spine instead of each screen inventing one
export const aboutDocWidth = (columns: number): number => Math.max(28, Math.min(64, columns - 6))

/**
 * Rows the document window can hold. The chrome is the logo plus the footer:
 * the same budget the list screens use, minus the title block they carry and
 * the confirm line they need.
 */
export const aboutLimit = (termRows: number, compactHeader: boolean): number =>
  // The page is centred as one block, so the full header's cost is every row
  // above the document and below it: the air above the mark, the 13-row
  // signature, the signature gap, the air before the footer and the footer
  // itself. The compact header costs less because it has no art.
  //   1 + 13 + 8 + doc + 4 + 1  ->  doc = rows - 27, plus one row of slack so a
  //   rounding never pushes the footer off the last line.
  Math.max(6, Math.min(20, termRows - (compactHeader ? 13 : 28)))

/**
 * Rows of air between the signature and the document. A signature is a
 * letterhead: the first line of the text belongs to the page below it, not to
 * the mark above it.
 *
 * Five, not eight. Eight was the first answer to "there is no space between the
 * signature and the text", and it overcorrected: the block then floated with a
 * void under the footer. What reads as elegant is not the largest possible
 * margin, it is a margin that is clearly bigger than the one above the mark and
 * no bigger than it needs to be.
 */
export const ABOUT_SIGNATURE_GAP = 5

/**
 * Rows of air above the signature. Since the whole page is centred, this is no
 * longer the thing that keeps the mark off the ceiling — it is the block's own
 * top padding, matched by the gap above the keys so the document sits between
 * two equal margins.
 */
export const ABOUT_TOP_AIR = 4

/** A scroll offset that can be shown: never negative, never past the end. */
export const clampScroll = (scroll: number, total: number, limit: number): number =>
  Math.max(0, Math.min(scroll, Math.max(0, total - limit)))

/** Section titles are the only caps in the document; keep the label column tight. */
const labelWidthFor = (blocks: AboutBlock[]): number =>
  Math.min(
    14,
    blocks.reduce((widest, block) => (block.kind === 'fact' ? Math.max(widest, block.label.length) : widest), 0),
  )

/**
 * Wrap, then hard-break anything still too long (a URL is one token). The
 * document may not spill out of its column: in a 28-column pane a repo url
 * either breaks or draws over the border, and breaking is the lesser evil.
 */
function wrapColumn(text: string, width: number): string[] {
  return wrapText(text, width).flatMap(line => {
    if (line.length <= width) return [line]
    const chunks: string[] = []
    for (let i = 0; i < line.length; i += width) chunks.push(line.slice(i, i + width))
    return chunks
  })
}

const factFitsColumn = (value: string, valueWidth: number): boolean =>
  !value.split(/\s+/).some(word => word.length > valueWidth) && wrapColumn(value, valueWidth).length <= 2

/** Pack ` · `-joined items into lines that never break an item in half. */
function packItems(items: string[], width: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const item of items) {
    if (!line) line = item
    else if (line.length + 3 + item.length <= width) line += ` · ${item}`
    else {
      lines.push(line)
      line = item
    }
  }
  if (line) lines.push(line)
  // A wrapped list must look wrapped: a continuation line that starts with bare
  // words reads as a new row. The hanging separator says "same list" without
  // eating a column from the first item.
  return lines.map((text, index) => (index === 0 ? text : `· ${text}`))
}

export function layoutAbout(blocks: AboutBlock[], width: number): AboutDoc {
  const labelWidth = labelWidthFor(blocks)
  const lines: AboutLine[] = []
  // One blank line BETWEEN blocks — never inside one. A paragraph is a block:
  // its wrapped lines stay together, or the text reads as a list of sentences.
  // One shape for every fact in the document. A table where one row is a
  // paragraph and the next is two columns reads as a mistake, not as a layout:
  // either the column works for all of them or none of them use it.
  const valueWidth = width - labelWidth - 2
  const tableMode =
    valueWidth >= 16 &&
    blocks.every(block => block.kind !== 'fact' || factFitsColumn(block.value, valueWidth))

  let previousKind: AboutBlock['kind'] | undefined
  const add = (blockLines: AboutLine[], kind: AboutBlock['kind']) => {
    if (blockLines.length === 0) return
    // consecutive facts are a table, not a stack of paragraphs: the aligned
    // label column is what separates them
    // consecutive facts stay tight only while they are a table; as paragraphs
    // they need the same air every other block gets
    const tight = tableMode && previousKind === 'fact' && kind === 'fact'
    if (lines.length > 0 && !tight) lines.push({kind: 'gap'})
    lines.push(...blockLines)
    previousKind = kind
  }

  for (const block of blocks) {
    if (block.kind === 'section') {
      add([{kind: 'section', text: block.text}], 'section')
    } else if (block.kind === 'body') {
      add(wrapColumn(block.text, width).map((text): AboutLine => ({kind: 'body', text})), 'body')
    } else if (block.kind === 'sites') {
      add(packItems(block.items, width).map((text): AboutLine => ({kind: 'sites', text})), 'sites')
    } else if (tableMode) {
      // a fact is a two-column row only while the value column is worth having:
      // at least 16 cells, no word longer than the column (a repo url broken in
      // half is worse than a label above it), and at most two lines of value
      add(
        wrapColumn(block.value, width - labelWidth - 2).map((text, index): AboutLine => ({
          kind: 'fact',
          label: index === 0 ? block.label : '',
          text,
        })),
        'fact',
      )
    } else {
      // in a narrow pane the value moves under its label instead of beside it.
      // Those lines are body lines, not indented continuations: there is no
      // gutter to align to once the label has the row to itself.
      // the label becomes its own line, left-aligned like the prose: a label
      // right-aligned over a value that no longer sits beside it points at a
      // gutter that is not there
      add(
        [
          {kind: 'factLabel', text: block.label},
          ...wrapColumn(block.value, width).map((text): AboutLine => ({kind: 'body', text})),
        ],
        'fact',
      )
    }
  }
  // the trailing gap belongs to the layout, not to the content
  while (lines.length > 0 && lines.at(-1)?.kind === 'gap') lines.pop()
  return {lines, labelWidth}
}

/**
 * The document for one locale. The supported-site list comes from the same
 * registry the picker uses, so the screen can never name a site the app does
 * not recognise.
 */
export function aboutBlocks(locale: Locale): AboutBlock[] {
  const label = (key: Parameters<typeof t>[0]) => t(key, undefined, locale)
  return [
    {kind: 'section', text: label('about.ideaTitle')},
    {kind: 'body', text: label('about.ideaBody1')},
    {kind: 'section', text: label('about.howTitle')},
    {kind: 'body', text: label('about.howBody1')},
    {kind: 'body', text: label('about.howBody2')},
    {kind: 'section', text: label('about.piecesTitle')},
    {kind: 'fact', label: label('about.factLanguage'), value: label('about.valueLanguage')},
    {kind: 'fact', label: label('about.factUi'), value: label('about.valueUi')},
    {kind: 'fact', label: label('about.factEngine'), value: label('about.valueEngine')},
    {kind: 'fact', label: label('about.factMedia'), value: label('about.valueMedia')},
    {kind: 'fact', label: label('about.factRuntime'), value: label('about.valueRuntime')},
    {kind: 'section', text: label('about.sitesTitle')},
    {kind: 'sites', items: platformLabels()},
    {kind: 'body', text: label('about.sitesNote')},
    {kind: 'section', text: label('about.whereTitle')},
    {kind: 'fact', label: label('about.factRepo'), value: repoLabel()},
    {kind: 'fact', label: label('about.factLicense'), value: label('about.valueLicense')},
    {kind: 'fact', label: label('about.factState'), value: label('about.valueState')},
    {kind: 'section', text: label('about.signatureTitle')},
    {kind: 'body', text: label('about.signatureBody')},
  ]
}

/**
 * The author's signature, as braille art — 40 columns x 13 rows, copied
 * byte-for-byte from the artist's file. It is the about screen's header, and
 * the only place it appears: every other screen keeps the product logo.
 *
 * Never hand-edit it. The empty cells are U+2800 BRAILLE PATTERN BLANK, part of
 * the drawing rather than padding, so an editor that turns them into spaces,
 * trims the trailing cells of a row or re-wraps one has corrupted the art. The
 * byte-for-byte test below is the guard: it fails before a corrupted signature
 * can ship.
 */
export const SIGNATURE_ART: readonly string[] = [
  '⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⡴⡇⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀',
  '⠀⠀⠀⠀⢠⡆⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⡼⠀⡇⣀⣀⠤⠤⠔⠒⠒⠂⠉⠁⠁⠀',
  '⠀⠀⠀⠀⠸⡇⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢀⣀⡠⠤⣶⠓⢹⠉⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀',
  '⠀⠀⠀⠀⠀⡇⠀⠀⠀⢸⠀⠀⠀⠀⠀⠀⠀⠀⠐⠛⢛⢒⡒⢲⠧⡀⡸⠠⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀',
  '⠀⠀⠀⠀⠀⡇⠀⠀⠀⢸⠀⠀⠀⡀⠀⣀⣤⢀⣞⣦⠾⠃⣓⠯⠄⢳⡇⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀',
  '⠀⠀⠀⠀⠀⡇⠀⠀⠀⢸⠀⣾⢪⢻⡶⢟⣘⠯⠝⠒⠉⠁⠎⠀⠀⠸⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀',
  '⠀⠀⠀⠀⠀⡇⠀⠀⠀⢸⢈⡳⠧⠒⠊⠁⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀',
  '⠀⠀⠀⠀⠀⣇⣠⠤⠒⢹⠁⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀',
  '⢀⣀⣤⡶⠮⡧⣀⣀⠀⢸⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀',
  '⠉⠀⠀⠀⠀⠃⠀⠈⢳⢸⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀',
  '⠀⠀⠀⠀⠀⠀⠀⠀⠈⣾⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀',
  '⠀⠀⠀⠀⠀⠀⠀⠀⠀⣿⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀',
  '⠀⠀⠀⠀⠀⠀⠀⠀⠀⡏⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀',
]

export const SIGNATURE_ROWS = SIGNATURE_ART.length

export const SIGNATURE_WIDTH = Math.max(...SIGNATURE_ART.map(row => row.length))
