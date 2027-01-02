import assert from 'node:assert/strict'
import test from 'node:test'
import {hints} from './i18n.js'
import {helpBlocks, layoutHelp} from './help-doc.js'

test('help document is built from the same rows the footers render (9.6)', () => {
  const blocks = helpBlocks('es')
  const facts = blocks.filter(b => b.kind === 'fact').map(b => `${(b as {label: string}).label} ${(b as {value: string}).value}`)
  // every footer key a screen offers appears in the document, in Spanish wording
  for (const screen of ['input', 'picker', 'downloads', 'done', 'search', 'history', 'files', 'background', 'entries'] as const) {
    // esc/^c say 'cancelar/salir' per screen but help lists the shared meaning
  for (const [key, text] of hints('es')[screen].filter(([key]) => key !== 'esc' && key !== '^c' && key !== '?')) {
      assert.ok(facts.some(f => f === `${key} ${text}`), `${screen}: [${key}] ${text} must be listed`)
    }
  }
})

test('help document groups by place and never duplicates a key inside a group', () => {
  const blocks = helpBlocks('en')
  const sections = blocks.filter(b => b.kind === 'section').map(b => (b as {text: string}).text)
  assert.deepEqual(sections, [
    'SHORTCUTS',
    'Anywhere',
    'Home',
    'Search',
    'Downloads',
    'Choosing videos from a list',
    'When done',
    'History and files',
    'In progress (background)',
    'Updates',
  ])
  const start = blocks.findIndex(b => b.kind === 'section' && b.text === 'Downloads')
  const end = blocks.findIndex((b, i) => i > start && b.kind === 'section')
  const downloadsFacts = blocks
    .slice(start, end === -1 ? undefined : end)
    .filter(b => b.kind === 'fact')
    .map(b => (b as {label: string}).label)
  assert.equal(new Set(downloadsFacts).size, downloadsFacts.length, 'no key twice inside Downloads')
})

test('help document wraps inside the column at the narrowest width', () => {
  for (const width of [36, 60]) {
    const doc = layoutHelp('es', width)
    for (const line of doc.lines) {
      if (line.kind === 'gap') continue
      assert.ok(line.text.length <= width, `"${line.text}" exceeds ${width}`)
    }
  }
})
