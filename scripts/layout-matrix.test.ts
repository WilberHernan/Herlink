import assert from 'node:assert/strict'
import test from 'node:test'
import {
  analyzePane,
  expectedFooter,
  LAYOUT_SIZES,
  newSessionEnvArgs,
  paneCaptureArgs,
  type PaneSize,
} from './layout-matrix.js'

const paneFor = (size: PaneSize, footer: string): string[] => {
  const blank = ' '.repeat(size.width)
  const lines = Array.from({length: size.height - 1}, () => blank)
  const indent = ' '.repeat(Math.max(0, Math.floor((size.width - footer.length) / 2)))
  lines.push(indent + footer)
  return lines
}

test('the matrix covers the four agreed terminal sizes', () => {
  assert.deepEqual(LAYOUT_SIZES, [
    {width: 40, height: 24},
    {width: 60, height: 24},
    {width: 84, height: 30},
    {width: 84, height: 44},
  ])
})

test('capture asks for the visible line range of each pane', () => {
  assert.deepEqual(paneCaptureArgs(LAYOUT_SIZES[0]!, 'pane'), [
    '-a', '-q', '-p', '-S', '0', '-E', '23', '-t', 'pane',
  ])
})

// The TUI switches to the alternate screen at startup, so the normal screen is
// blank and a plain capture reads as "footer is missing". -a reads the screen
// the app actually draws on; -q keeps a pane without one from erroring, and the
// fallback keeps a build that never switches (or a plain shell) capturable.
test('capture prefers the alternate screen and can fall back to the normal one', () => {
  assert.deepEqual(paneCaptureArgs(LAYOUT_SIZES[0]!, 'pane', false), [
    '-p', '-S', '0', '-E', '23', '-t', 'pane',
  ])
})

test('each pane gets an isolated home so saved history cannot change the footer', () => {
  assert.deepEqual(newSessionEnvArgs('/tmp/herlink-home'), [
    '-e', 'TERM=xterm-256color', '-e', 'HOME=/tmp/herlink-home',
  ])
})

test('the input footer keeps its three keys at 40 columns', () => {
  assert.equal(expectedFooter(40), '↵ descargar  ·  ^g buscar  ·  ^c salir')
})

test('fitShortcuts still drops the quit hint before it drops a primary action', () => {
  assert.equal(expectedFooter(30), '↵ descargar  ·  ^g buscar')
})

test('every size accepts a pane whose footer is on one line and inside the width', () => {
  for (const size of LAYOUT_SIZES) {
    assert.deepEqual(analyzePane(paneFor(size, expectedFooter(size.width)), size, expectedFooter(size.width)), [])
  }
})

test('a line wider than the pane is overflow, even when the footer is correct', () => {
  const size = LAYOUT_SIZES[0]!
  const lines = paneFor(size, expectedFooter(size.width))
  lines[2] = 'x'.repeat(size.width + 1)
  const issues = analyzePane(lines, size, expectedFooter(size.width))
  assert.ok(issues.some(issue => issue.includes('overflow')), issues.join('; '))
})

test('a pane without a footer fails', () => {
  const size = LAYOUT_SIZES[0]!
  const lines = Array.from({length: size.height}, () => ' '.repeat(size.width))
  const issues = analyzePane(lines, size, expectedFooter(size.width))
  assert.ok(issues.some(issue => issue.includes('footer')), issues.join('; '))
})

test('a wrapped footer fails instead of being accepted as two shorter lines', () => {
  const size = LAYOUT_SIZES[0]!
  const lines = paneFor(size, expectedFooter(size.width))
  lines[size.height - 2] = '↵ descargar'
  lines[size.height - 1] = '^g buscar  ·  ^c salir'
  const issues = analyzePane(lines, size, expectedFooter(size.width))
  assert.ok(issues.some(issue => issue.includes('footer')), issues.join('; '))
})

test('a footer missing one of its keys fails', () => {
  const size = LAYOUT_SIZES[0]!
  const footer = '↵ descargar  ·  ^c salir'
  const issues = analyzePane(paneFor(size, footer), size, expectedFooter(size.width))
  assert.ok(issues.some(issue => issue.includes('^g buscar')), issues.join('; '))
})
