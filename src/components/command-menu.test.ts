import assert from 'node:assert/strict'
import test from 'node:test'
import type {Command} from '../lib/commands.js'

const stripAnsi = (text: string) => text.replace(/\u001B\[[0-9;]*m/g, '')

const COMMANDS: Command[] = [
  {name: '/historial', label: 'historial', description: 'URLs descargadas anteriormente', screen: 'history'},
  {name: '/descargas', label: 'descargas', description: 'lo que ya bajaste y quedó guardado', screen: 'files'},
  {name: '/tema', label: 'tema', description: 'tema actual: auto', menu: 'theme'},
]

// Dynamic imports for the same reason as the done tests: a static import pulls
// ink (and chalk) in before FORCE_COLOR is set, so colours resolve false.
async function renderMenu(commands: Command[], selectedIndex: number): Promise<string> {
  const previousForceColor = process.env.FORCE_COLOR
  const previousNoColor = process.env.NO_COLOR
  process.env.FORCE_COLOR = '3'
  delete process.env.NO_COLOR
  try {
    const [{default: React}, {renderToString}, {CommandMenu}, {ThemeProvider}] = await Promise.all([
      import('react'),
      import('ink'),
      import('./command-menu.js'),
      import('../theme.js'),
    ])
    return stripAnsi(
      renderToString(
        React.createElement(
          ThemeProvider,
          {mode: 'warm', children: React.createElement(CommandMenu, {commands, selectedIndex, width: 50})},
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

test('CommandMenu renders every command name and description', async () => {
  const frame = await renderMenu(COMMANDS, 0)
  assert.match(frame, /\/historial/)
  assert.match(frame, /\/descargas/)
  assert.match(frame, /\/tema/)
  assert.match(frame, /URLs descargadas anteriormente/)
  assert.match(frame, /lo que ya bajaste y quedó guardado/)
  assert.match(frame, /tema actual: auto/)
})

test('CommandMenu marks only the selected row', async () => {
  const frame = await renderMenu(COMMANDS, 1)
  const lines = frame.split('\n')
  const historial = lines.find(line => line.includes('/historial'))
  const descargas = lines.find(line => line.includes('/descargas'))
  assert.ok(historial, 'the historial row must be rendered')
  assert.ok(descargas, 'the descargas row must be rendered')
  assert.equal(historial.includes('▸'), false, 'the unselected row has no marker')
  assert.equal(descargas.includes('▸'), true, 'the selected row carries the marker')
})

test('CommandMenu shows "sin coincidencias" when nothing matches', async () => {
  const frame = await renderMenu([], 0)
  assert.match(frame, /sin coincidencias/)
  assert.equal(frame.includes('/historial'), false)
})

test('ChoiceMenu marks the option in effect and highlights the cursor', async () => {
  const previousForceColor = process.env.FORCE_COLOR
  const previousNoColor = process.env.NO_COLOR
  process.env.FORCE_COLOR = '3'
  delete process.env.NO_COLOR
  try {
    const [{default: React}, {renderToString}, {ChoiceMenu}, {ThemeProvider}] = await Promise.all([
      import('react'),
      import('ink'),
      import('./command-menu.js'),
      import('../theme.js'),
    ])
    const frame = stripAnsi(
      renderToString(
        React.createElement(
          ThemeProvider,
          {
            mode: 'warm',
            children: React.createElement(ChoiceMenu, {
              choices: [
                {value: 'warm', label: 'Cálido', current: false},
                {value: 'light', label: 'Claro', current: true},
                {value: 'dark', label: 'Oscuro', current: false},
              ],
              selectedIndex: 2,
              width: 50,
            }),
          },
        ),
      ),
    )
    assert.match(frame, /Cálido/)
    assert.match(frame, /Claro/)
    assert.match(frame, /Oscuro/)
    // exactly one option carries the "current" marker, and it is the live one
    assert.equal(frame.split('actual').length - 1, 1, 'only the live option is marked')
    assert.match(frame, /Claro\s+· actual/)
    assert.match(frame, /▸ Oscuro/, 'the cursor sits on the selected row')
  } finally {
    if (previousForceColor === undefined) delete process.env.FORCE_COLOR
    else process.env.FORCE_COLOR = previousForceColor
    if (previousNoColor === undefined) delete process.env.NO_COLOR
    else process.env.NO_COLOR = previousNoColor
  }
})

test('every registered command has a row: nothing in the palette can be invisible', async () => {
  const {commands: registry} = await import('../lib/commands.js')
  const {COMMAND_ROWS, COMMAND_SLOT_ROWS} = await import('./command-menu.js')
  // The menu slices to COMMAND_ROWS. A registry entry past the slice is a
  // command the palette silently hides while the arrows still reach it — the
  // exact "it exists but you cannot see it" bug this assertion prevents.
  for (const locale of ['es', 'en'] as const) {
    const registered = registry(locale)
    assert.ok(
      registered.length <= COMMAND_ROWS,
      `${locale}: ${registered.length} commands, only ${COMMAND_ROWS} rows — raise COMMAND_ROWS and COMMAND_SLOT_ROWS`,
    )
  }
  assert.equal(COMMAND_SLOT_ROWS, COMMAND_ROWS + 2, 'one line of air above and below')
})
