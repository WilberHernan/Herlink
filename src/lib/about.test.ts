import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import test from 'node:test'
import {
  aboutBlocks,
  aboutDocWidth,
  aboutLimit,
  ABOUT_SIGNATURE_GAP,
  ABOUT_TOP_AIR,
  clampScroll,
  layoutAbout,
  repoLabel,
  REPO_URL,
  SIGNATURE_ART,
  SIGNATURE_ROWS,
  SIGNATURE_WIDTH,
  type AboutBlock,
} from './about.js'
import {platformLabels} from './platforms.js'

const WIDTH = 64

test('aboutDocWidth: a readable column, never a line across the pane', () => {
  assert.equal(aboutDocWidth(120), 64)
  assert.equal(aboutDocWidth(80), 64)
  assert.equal(aboutDocWidth(40), 34, 'the same column the input and lists use (columns - 6)')
  assert.equal(aboutDocWidth(24), 28, 'even a 24-column pane keeps a usable column')
})

test('aboutLimit: the window stays between six lines and twenty', () => {
  assert.equal(aboutLimit(24, true), 11)
  assert.equal(aboutLimit(60, false), 20)
  assert.equal(aboutLimit(10, true), 6)
})

test('aboutLimit: the page geometry adds up at the first full-header height', () => {
  // 36 rows is where a list screen shows the full header. The page is one
  // centred block, so its rows are exactly: air, signature, gap, document, air,
  // footer — and one row of slack, never a footer pushed off the last line.
  assert.equal(aboutLimit(36, false), 8)
  const rows = ABOUT_TOP_AIR + SIGNATURE_ROWS + ABOUT_SIGNATURE_GAP + aboutLimit(36, false) + 4 + 1
  assert.equal(rows, 35, '35 of the 36 rows, with one to spare')
})

test('the signature gap is a real margin, and it is not the top air', () => {
  // subtle, not floating: the mark sits in a band, with a little more air under
  // it than above, and the art never touches the top edge
  assert.equal(ABOUT_SIGNATURE_GAP, 5)
  assert.equal(ABOUT_TOP_AIR, 4)
  assert.ok(ABOUT_TOP_AIR >= 3, 'the art never touches the top edge')
  assert.ok(ABOUT_TOP_AIR < ABOUT_SIGNATURE_GAP, 'the margin below the mark is the bigger one')
})

test('the signature is the author art, byte for byte', () => {
  // the guard for a 40x13 braille drawing: an editor that trims trailing
  // U+2800 cells, turns them into spaces or re-wraps a row changes the bytes
  assert.equal(SIGNATURE_ART.length, 13)
  for (const [index, row] of SIGNATURE_ART.entries()) {
    assert.equal([...row].length, 40, `row ${index + 1} must be 40 columns`)
    for (const char of row) {
      const code = char.codePointAt(0) ?? 0
      assert.ok(code >= 0x2800 && code <= 0x28ff, `row ${index + 1} has U+${code.toString(16)} outside braille`)
    }
  }
  assert.equal(SIGNATURE_WIDTH, 40)
  const bytes = Buffer.from(`${SIGNATURE_ART.join('\n')}\n`, 'utf8')
  assert.equal(bytes.length, 1573)
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    '3d42c676d3c8ded966b96e3b6bd963dd491e7f2837ef2cffefd355ca748e34de',
  )
})

test('clampScroll: never negative, never past the last window', () => {
  assert.equal(clampScroll(-5, 40, 10), 0)
  assert.equal(clampScroll(25, 40, 10), 25, 'a valid offset is left alone')
  assert.equal(clampScroll(35, 40, 10), 30)
  assert.equal(clampScroll(99, 40, 10), 30)
  assert.equal(clampScroll(3, 5, 10), 0, 'a doc shorter than the window does not scroll')
})

test('repoLabel: what the document shows is the url without plumbing', () => {
  assert.equal(repoLabel(), 'github.com/WilberHernan/Herlink')
  assert.equal(repoLabel('https://example.com/x.git'), 'example.com/x')
  assert.match(REPO_URL, /^https:\/\//)
})

test('aboutBlocks(es): sections in reading order, sites from the real registry', () => {
  const blocks = aboutBlocks('es')
  const sections = blocks.filter(block => block.kind === 'section').map(block => block.text)
  assert.deepEqual(sections, ['MI FILOSOFÍA', 'CÓMO FUNCIONA', 'TECNOLOGÍAS', 'LO QUE DESCARGA', 'DÓNDE VIVE', 'AUTOR'])

  const sites = blocks.find(block => block.kind === 'sites')
  assert.ok(sites && sites.kind === 'sites')
  // the screen can never name a site detectPlatform does not know
  assert.deepEqual(sites.items, platformLabels())
  assert.ok(sites.items.includes('YouTube'))

  const repo = blocks.find(block => block.kind === 'fact' && block.label === 'repositorio')
  assert.ok(repo && repo.kind === 'fact')
  assert.equal(repo.value, 'github.com/WilberHernan/Herlink')
})

test('aboutBlocks(en): the same shape, translated', () => {
  const blocks = aboutBlocks('en')
  assert.deepEqual(
    blocks.filter(block => block.kind === 'section').map(block => block.text),
    ['MY PHILOSOPHY', 'HOW IT WORKS', 'TECHNOLOGY', 'WHAT IT DOWNLOADS', 'WHERE IT LIVES', 'THE AUTHOR'],
  )
  const license = blocks.find(block => block.kind === 'fact' && block.label === 'license')
  assert.ok(license && license.kind === 'fact')
  assert.equal(license.value, 'MIT')
})

test('layoutAbout: blocks separated by exactly one blank line, none at the edges', () => {
  const {lines} = layoutAbout(aboutBlocks('es'), WIDTH)
  assert.notEqual(lines[0]?.kind, 'gap', 'the document does not open with air')
  assert.notEqual(lines.at(-1)?.kind, 'gap', 'the document does not end with air')
  for (let i = 1; i < lines.length; i += 1) {
    assert.equal(
      lines[i]?.kind === 'gap' && lines[i - 1]?.kind === 'gap',
      false,
      `two blank lines in a row at index ${i}`,
    )
  }
})

test('layoutAbout: no line is wider than the column', () => {
  for (const locale of ['es', 'en'] as const) {
    for (const width of [28, 36, 48, 64]) {
      const {lines, labelWidth} = layoutAbout(aboutBlocks(locale), width)
      for (const line of lines) {
        if (line.kind === 'gap') continue
        const text =
          line.kind === 'fact' ? ' '.repeat(labelWidth) + '  ' + line.text : line.text
        assert.ok(text.length <= width, `${locale}@${width}: "${text}" is ${text.length} wide`)
      }
    }
  }
})

test('layoutAbout: consecutive facts form one table, not a stack of paragraphs', () => {
  const {lines, labelWidth} = layoutAbout(aboutBlocks('es'), WIDTH)
  const start = lines.findIndex(line => line.kind === 'fact')
  const facts: string[] = []
  for (const line of lines.slice(start)) {
    if (line.kind === 'gap') break
    facts.push(line.kind === 'fact' ? line.label : '')
  }
  assert.deepEqual(
    facts,
    ['lenguaje', 'interfaz', 'motor', 'audio y video', 'dónde corre'],
    'no blank line between facts',
  )
  assert.equal(labelWidth, 13, '"audio y video" sets the column width')
})

test('layoutAbout: a fact keeps its left edge when the value wraps to two lines', () => {
  const blocks: AboutBlock[] = [
    {kind: 'fact', label: 'estado', value: 'beta — el núcleo está estable, lo nuevo marcado'},
  ]
  const {lines} = layoutAbout(blocks, 40)
  const facts = lines.filter(line => line.kind === 'fact')
  assert.equal(facts.length, 2, 'two lines of value stay in the column')
  assert.equal(facts[0]?.kind === 'fact' && facts[0].label, 'estado')
  assert.equal(facts[1]?.kind === 'fact' && facts[1].label, '', 'continuation has no label')
})

test('layoutAbout: a value that needs more than two lines leaves the column', () => {
  const blocks: AboutBlock[] = [{kind: 'fact', label: 'estado', value: 'beta — '.repeat(20)}]
  const {lines} = layoutAbout(blocks, 40)
  assert.equal(lines.filter(line => line.kind === 'fact').length, 0, 'no row keeps the column arrangement')
  const labels = lines.filter(line => line.kind === 'factLabel').map(line => (line.kind === 'factLabel' ? line.text : ''))
  assert.deepEqual(labels, ['estado'], 'the label keeps its own line')
  const body = lines.filter(line => line.kind === 'body')
  assert.ok(body.length >= 3, 'the value reads as a paragraph under its label')
})

test('layoutAbout: in a narrow column the value moves under its label', () => {
  const blocks: AboutBlock[] = [{kind: 'fact', label: 'repositorio', value: 'github.com/WilberHernan/Herlink'}]
  const {lines} = layoutAbout(blocks, 28)
  // the value does not sit in a gutter the label no longer occupies: the label
  // drops to the prose spine and stops pretending to be a column
  assert.equal(lines.filter(line => line.kind === 'fact').length, 0)
  assert.deepEqual(
    lines.filter(line => line.kind === 'factLabel').map(line => (line.kind === 'factLabel' ? line.text : '')),
    ['repositorio'],
  )
  const body = lines.filter(line => line.kind === 'body').map(line => (line.kind === 'body' ? line.text : ''))
  assert.match(body.join(''), /^github/)
})

test('layoutAbout: a wrapped site list keeps the separator on the continuation', () => {
  const blocks: AboutBlock[] = [{kind: 'sites', items: ['Alpha', 'Bravo', 'Charlie', 'Delta']}]
  const {lines} = layoutAbout(blocks, 20)
  const sites = lines.filter(line => line.kind === 'sites').map(line => (line.kind === 'sites' ? line.text : ''))
  assert.ok(sites.length > 1, 'it wrapped')
  for (const line of sites.slice(1)) assert.match(line, /^· /, 'a continuation line reads as part of the same list')
})

test('layoutAbout: the facts share one shape — a long value sends them all to paragraphs', () => {
  const blocks: AboutBlock[] = [
    {kind: 'fact', label: 'licencia', value: 'MIT'},
    {kind: 'fact', label: 'estado', value: 'beta — '.repeat(20)},
  ]
  const {lines} = layoutAbout(blocks, 40)
  // no row pairs a label with a value beside it once one value cannot fit there
  assert.equal(lines.filter(line => line.kind === 'fact').length, 0, 'the column is dropped for every fact')
  assert.equal(lines.filter(line => line.kind === 'factLabel').length, 2, 'each label keeps a line of its own')
  assert.ok(lines.some(line => line.kind === 'body' && line.text === 'MIT'), 'MIT reads as a paragraph')
})
