import assert from 'node:assert/strict'
import test from 'node:test'
import type {ItemStateStatus} from '../lib/queue.js'

const entry = (id: string, status: ItemStateStatus, title: string) => ({
  id,
  url: `https://example.com/${id}`,
  title,
  status,
})

// renderToString, ANSI stripped: the question is which cells land where, not
// the colour. Nothing here needs a pty.
const renderScreen = async (entries: ReturnType<typeof entry>[], columns = 64): Promise<string> => {
  const previousForceColor = process.env.FORCE_COLOR
  const previousNoColor = process.env.NO_COLOR
  process.env.FORCE_COLOR = '3'
  delete process.env.NO_COLOR
  try {
    const [{default: React}, {renderToString}, {BackgroundScreen}, {ThemeProvider}] = await Promise.all([
      import('react'),
      import('ink'),
      import('./background-screen.js'),
      import('../theme.js'),
    ])
    const frame = renderToString(
      React.createElement(
        ThemeProvider,
        {
          mode: 'warm',
          children: React.createElement(BackgroundScreen, {
            entries,
            width: columns,
            limit: 12,
            columns,
            title: 'Segundo plano',
            subtitle: 'lo que sigue bajando',
            empty: 'No hay nada bajando en segundo plano.',
          }),
        },
      ),
    )
    // eslint-disable-next-line no-control-regex
    return frame.replace(/\u001B\[[0-9;]*m/g, '')
  } finally {
    if (previousForceColor === undefined) delete process.env.FORCE_COLOR
    else process.env.FORCE_COLOR = previousForceColor
    if (previousNoColor === undefined) delete process.env.NO_COLOR
    else process.env.NO_COLOR = previousNoColor
  }
}

const lines = (frame: string): string[] => frame.split('\n').map(line => line.replace(/\s+$/, ''))

// Rows align their columns across the block (that is the tray's job), so a new
// job may re-space an old row but never rewrites what it says. Compare what
// each row means, not where its padding landed.
const cells = (line: string): string => line.trim().replace(/\s+/g, ' ')

test('the empty screen says so once, under the heading', async () => {
  const out = lines(await renderScreen([]))
  const titleAt = out.findIndex(line => line.includes('Segundo plano'))
  const emptyAt = out.findIndex(line => line.includes('No hay nada bajando'))
  assert.notEqual(titleAt, -1, 'the heading names the screen')
  assert.notEqual(emptyAt, -1, 'an empty screen explains itself instead of showing nothing')
  assert.ok(emptyAt > titleAt, 'the explanation sits under the heading')
})

test('jobs stack in order, one row each, so the block grows instead of the page moving', async () => {
  const one = lines(await renderScreen([entry('a', 'downloading', 'Uno')]))
  const two = lines(
    await renderScreen([
      entry('a', 'downloading', 'Uno'),
      entry('b', 'queued', 'Dos'),
    ]),
  )
  assert.equal(one.length + 1, two.length, 'one more job is exactly one more row')
  const firstInTwo = two.findIndex(line => line.includes('Uno'))
  const secondInTwo = two.findIndex(line => line.includes('Dos'))
  assert.ok(firstInTwo < secondInTwo, 'the list keeps the queue order')
  // A job that joins must never reword an existing row: the page only grows,
  // it is never re-laid. Every line the single-job block had survives verbatim,
  // and the block scores one more line than before.
  const inTwo = new Set(two.filter(candidate => candidate !== '').map(cells))
  for (const line of one.filter(candidate => candidate !== '')) {
    assert.ok(inTwo.has(cells(line)), `existing row must survive unchanged: ${cells(line)}`)
  }
  assert.equal(two.at(-1)?.includes('Dos'), true, 'the newest job closes the block')
  assert.equal(two.some(line => line.includes('No hay nada bajando')), false, 'jobs replace the empty note')
})
