import assert from 'node:assert/strict'
import test from 'node:test'
import {aboutBlocks, aboutDocWidth, layoutAbout, SIGNATURE_ART} from '../lib/about.js'

// REQ-par-029's trick: renderToString keeps a static block out of a real
// terminal, so the header can be asserted without a pty. The ANSI codes are
// stripped because the question here is which glyphs land on screen, not their
// colour.
const renderAbout = async (columns: number): Promise<string> => {
  const previousForceColor = process.env.FORCE_COLOR
  const previousNoColor = process.env.NO_COLOR
  process.env.FORCE_COLOR = '3'
  delete process.env.NO_COLOR
  try {
    const [{default: React}, {renderToString}, {AboutScreen}, {ThemeProvider}] = await Promise.all([
      import('react'),
      import('ink'),
      import('./about-screen.js'),
      import('../theme.js'),
    ])
    const frame = renderToString(
      React.createElement(
        ThemeProvider,
        {
          mode: 'warm',
          children: React.createElement(AboutScreen, {
            doc: layoutAbout(aboutBlocks('es'), aboutDocWidth(columns)),
            scroll: 0,
            limit: 60,
            width: columns,
            docWidth: aboutDocWidth(columns),
            onScroll: () => {},
            isActive: false,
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

const renderSignature = async (): Promise<string> => {
  const previousForceColor = process.env.FORCE_COLOR
  const previousNoColor = process.env.NO_COLOR
  process.env.FORCE_COLOR = '3'
  delete process.env.NO_COLOR
  try {
    const [{default: React}, {renderToString}, {Signature}, {ThemeProvider}] = await Promise.all([
      import('react'),
      import('ink'),
      import('./about-screen.js'),
      import('../theme.js'),
    ])
    const frame = renderToString(
      React.createElement(
        ThemeProvider,
        {mode: 'warm', children: React.createElement(Signature)},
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

test('Signature draws the art rows in order and keeps every blank cell', async () => {
  const lines = (await renderSignature()).split('\n')
  // the header is centred, so the frame pads each row on the left with spaces;
  // trimStart takes those spaces and nothing else — U+2800 is not whitespace to
  // trim, so a lost blank cell still fails the comparison
  const rows = lines.map(line => line.trimStart())
  for (const [index, row] of SIGNATURE_ART.entries()) {
    assert.equal(rows[index], row, `row ${index + 1} must render exactly as stored`)
  }
  assert.equal(rows.length, SIGNATURE_ART.length, 'no row is added or dropped')
  const pads = new Set(lines.map(line => line.length - line.trimStart().length))
  assert.equal(pads.size, 1, 'every row is centred by the same amount')
})

test('section titles share the left spine with their prose', async () => {
  const lines = (await renderAbout(80)).split('\n')
  const title = lines.find(line => line.includes('MI FILOSOFÍA'))
  const prose = lines.find(line => line.includes('hacer bien lo poco'))
  assert.ok(title && prose, 'the section and its paragraph are both on screen')
  const indent = (line: string) => line.length - line.trimStart().length
  // one axis down the page: the title belongs to the text under it instead of
  // floating on the column's centre, which the prose never touches
  assert.equal(indent(title), indent(prose), 'title and prose start in the same column')
  assert.equal(title.trimStart(), 'MI FILOSOFÍA', 'the title is not wrapped or padded')
  assert.ok(indent(prose) > 0, 'the column itself stays centred')
})

test('fact labels are right-aligned, so every value starts in one column', async () => {
  const lines = (await renderAbout(80)).split('\n')
  const language = lines.find(line => line.includes('TypeScript y Node'))
  const media = lines.find(line => line.includes('ffmpeg: une audio y video'))
  assert.ok(language && media, 'two fact rows with labels of different lengths')
  const valueColumn = (line: string, value: string) => line.indexOf(value)
  assert.equal(
    valueColumn(language, 'TypeScript y Node'),
    valueColumn(media, 'ffmpeg: une audio y video'),
    'values line up even though "audio y video" is wider than "motor"',
  )
})
