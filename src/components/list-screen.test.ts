import assert from 'node:assert/strict'
import test from 'node:test'

const stripAnsi = (text: string) => text.replace(/\u001B\[[0-9;]*m/g, '')

type ListItem = {key?: string; label: string; value: number}

async function renderList(options: {
  items: ListItem[]
  selectedIndex?: number
  emptyText?: string
  termRows?: number
  compactHeader?: boolean
}): Promise<string> {
  const previousForceColor = process.env.FORCE_COLOR
  const previousNoColor = process.env.NO_COLOR
  process.env.FORCE_COLOR = '3'
  delete process.env.NO_COLOR
  try {
    const [{default: React}, {renderToString}, {ListScreen}, {ThemeProvider}] = await Promise.all([
      import('react'),
      import('ink'),
      import('./list-screen.js'),
      import('../theme.js'),
    ])
    return stripAnsi(
      renderToString(
        React.createElement(
          ThemeProvider,
          {
            mode: 'auto',
            children: React.createElement(ListScreen, {
              title: 'Historial',
              subtitle: 'tus últimas URLs, de la más nueva a la más vieja',
              items: options.items,
              selectedIndex: options.selectedIndex ?? 0,
              onActiveIndexChange: () => {},
              emptyText: options.emptyText ?? 'Todavía no hay URLs en el historial.',
              termRows: options.termRows ?? 40,
              width: 60,
              compactHeader: options.compactHeader ?? false,
            }),
          },
        ),
      ),
    )
  } finally {
    if (previousForceColor === undefined) delete process.env.FORCE_COLOR
    else process.env.FORCE_COLOR = previousForceColor
    if (previousNoColor === undefined) delete process.env.NO_COLOR
    else process.env.NO_COLOR = previousNoColor
  }
}

const ITEMS: ListItem[] = [
  {key: 'https://a.example/v', label: 'https://a.example/v', value: 0},
  {key: 'https://b.example/v', label: 'https://b.example/v', value: 1},
  {key: 'https://c.example/v', label: 'https://c.example/v', value: 2},
]

test('ListScreen renders the title, subtitle and every row', async () => {
  const frame = await renderList({items: ITEMS})
  assert.match(frame, /Historial/)
  assert.match(frame, /tus últimas URLs/)
  for (const item of ITEMS) assert.match(frame, new RegExp(item.label.replaceAll('.', '\\.')))
})

test('ListScreen renders the selected row label', async () => {
  const frame = await renderList({items: ITEMS, selectedIndex: 1})
  const lines = frame.split('\n')
  assert.ok(lines.some(line => line.includes('https://b.example/v')), 'the selected label must be shown')
})

test('ListScreen shows the empty text when there are no items', async () => {
  const frame = await renderList({items: [], emptyText: 'Todavía no hay URLs en el historial.'})
  assert.match(frame, /Todavía no hay URLs en el historial\./)
  assert.equal(frame.includes('https://a.example/v'), false)
})

test('ListScreen renders a long list through its scroll window', async () => {
  const long: ListItem[] = Array.from({length: 30}, (_, index) => ({
    key: String(index),
    label: `fila ${index}`,
    value: index,
  }))
  const frame = await renderList({items: long, termRows: 40})
  assert.match(frame, /fila 0/)
  assert.equal(frame.includes('fila 29'), false, 'the window only shows the first page')
})

test('listLimit grows with the terminal and stays within [4, 24]', async () => {
  const {listLimit} = await import('./list-screen.js')
  assert.equal(listLimit(20, true), 4)
  assert.equal(listLimit(24, true), 8)
  assert.equal(listLimit(40, true), 24)
  assert.equal(listLimit(80, true), 24)
  assert.equal(listLimit(36, false), 5)
  assert.equal(listLimit(40, false), 9)
  assert.equal(listLimit(60, false), 24)
})
