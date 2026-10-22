import assert from 'node:assert/strict'
import test from 'node:test'
import {
  aboutBlocks,
  aboutDocWidth,
  aboutLimit,
  clampScroll,
  layoutAbout,
  repoLabel,
  REPO_URL,
  type AboutBlock,
} from './about.js'
import {platformLabels} from './platforms.js'

const WIDTH = 64

test('aboutDocWidth: a readable column, never a line across the pane', () => {
  assert.equal(aboutDocWidth(120), 64)
  assert.equal(aboutDocWidth(80), 64)
  assert.equal(aboutDocWidth(40), 36)
  assert.equal(aboutDocWidth(24), 28, 'even a 24-column pane keeps a usable column')
})

test('aboutLimit: the window stays between six lines and twenty', () => {
  assert.equal(aboutLimit(24, true), 11)
  assert.equal(aboutLimit(60, false), 20)
  assert.equal(aboutLimit(10, true), 6)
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
  assert.deepEqual(sections, ['POR QUÉ EXISTE', 'CÓMO ESTÁ HECHO', 'QUÉ PUEDE BAJAR', 'DÓNDE ESTÁ'])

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
    ['WHY IT EXISTS', 'WHAT IT IS MADE OF', 'WHAT IT CAN DOWNLOAD', 'WHERE IT LIVES'],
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
  assert.deepEqual(facts, ['lenguaje', 'interfaz', 'motor', 'audio y video'], 'no blank line between facts')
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
  const facts = lines.filter(line => line.kind === 'fact')
  assert.equal(facts.length, 1, 'only the label row keeps the column arrangement')
  const body = lines.filter(line => line.kind === 'body')
  assert.ok(body.length >= 3, 'the value reads as a paragraph under its label')
})

test('layoutAbout: in a narrow column the value moves under its label', () => {
  const blocks: AboutBlock[] = [{kind: 'fact', label: 'repositorio', value: 'github.com/WilberHernan/Herlink'}]
  const {lines} = layoutAbout(blocks, 28)
  const facts = lines.filter(line => line.kind === 'fact')
  assert.equal(facts[0]?.kind === 'fact' && facts[0].label, 'repositorio')
  assert.equal(facts[0]?.kind === 'fact' && facts[0].text, '')
  // the value does not sit in a gutter the label no longer occupies
  assert.equal(facts.length, 1)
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
  for (const line of lines) {
    if (line.kind !== 'fact') continue
    assert.equal(line.text, '', 'label row only')
  }
  assert.ok(lines.some(line => line.kind === 'body' && line.text === 'MIT'), 'MIT reads as a paragraph')
})
