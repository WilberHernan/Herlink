import assert from 'node:assert/strict'
import test from 'node:test'
import type {DownloadProgress} from '../lib/ytdlp.js'
import type {ItemStateStatus} from '../lib/queue.js'

const progress = (over: Partial<DownloadProgress> = {}): DownloadProgress => ({
  downloadedBytes: 5_000_000,
  totalBytes: 10_000_000,
  speed: 2_500_000,
  part: 1,
  totalParts: 1,
  ...over,
})

const entry = (status: ItemStateStatus, over: Record<string, unknown> = {}) => ({
  id: `item-${status}`,
  url: 'https://example.com/v',
  title: 'Un video',
  status,
  ...over,
})

// renderToString keeps the animated bar out of a real terminal, so the glyphs
// can be asserted without a pty. ANSI is stripped: the question here is which
// cells land where, not the colour.
const renderTray = async (
  entries: ReturnType<typeof entry>[],
  columns = 64,
  limit = 3,
): Promise<string> => {
  const previousForceColor = process.env.FORCE_COLOR
  const previousNoColor = process.env.NO_COLOR
  process.env.FORCE_COLOR = '3'
  delete process.env.NO_COLOR
  try {
    const [{default: React}, {renderToString}, {BackgroundTray}, {ThemeProvider}] = await Promise.all([
      import('react'),
      import('ink'),
      import('./background-tray.js'),
      import('../theme.js'),
    ])
    const frame = renderToString(
      React.createElement(
        ThemeProvider,
        {
          mode: 'warm',
          children: React.createElement(BackgroundTray, {
            entries,
            width: columns,
            limit,
            columns,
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

test('the bar leads every row and the mark closes it', async () => {
  const frame = await renderTray([
    entry('downloading', {id: 'a', title: 'Uno', progress: progress()}),
    entry('queued', {id: 'b', title: 'Dos'}),
    entry('done', {id: 'c', title: 'Tres'}),
  ])
  const out = lines(frame)
  // the gauge is the left anchor even before the job starts or after it ends:
  // ▸ / · are gone, and a done row is a FULL bar with the ✓ after the name
  for (const title of ['Uno', 'Dos', 'Tres']) {
    const line = out.find(candidate => candidate.includes(title))!
    assert.equal(/^[━─]{10}/.test(line), true, `${title} must start with the bar: ${line}`)
  }
  assert.ok(out.some(line => line.includes('Tres') && line.trimEnd().endsWith('✓')), frame)
  assert.ok(out.some(line => line.includes('Dos') && line.includes('en cola')), frame)
  assert.equal(frame.includes('▸'), false, 'the leading marker is gone')
  assert.equal(frame.includes('·'), false, 'a queued job says so in words')
})

test('a finished row keeps a full bar, never a blank column', async () => {
  const frame = await renderTray([entry('done', {id: 'c', title: 'Tres'})])
  const line = lines(frame)[0]!
  assert.equal(/^[━─]{10}.*100%/.test(line), true, `the bar must stay and be full: ${line}`)
  assert.equal(/\s{7,}Tres/.test(line), false, `no empty hole before the name: ${line}`)
})

test('every title starts in the same column, whatever the bar is doing', async () => {
  const frame = await renderTray([
    entry('downloading', {id: 'a', title: 'Uno', progress: progress()}),
    entry('queued', {id: 'b', title: 'Dos'}),
    entry('done', {id: 'c', title: 'Tres'}),
  ])
  const out = lines(frame)
  const columns = ['Uno', 'Dos', 'Tres'].map(title => {
    const line = out.find(candidate => candidate.includes(title))
    assert.ok(line, `${title} must be on screen`)
    return line.indexOf(title)
  })
  assert.equal(new Set(columns).size, 1, `titles must share a column, got ${JSON.stringify(columns)}\n${frame}`)
})

test('a failure prints its reason under the name, aligned with it', async () => {
  const frame = await renderTray([
    entry('error', {id: 'a', title: 'Uno', error: 'el disco está lleno'}),
  ])
  const out = lines(frame).filter(line => line.trim() !== '')
  const nameLine = out.find(line => line.includes('Uno'))
  const reasonLine = out.find(line => line.includes('el disco está lleno'))
  assert.ok(nameLine && reasonLine, frame)
  assert.equal(
    reasonLine.indexOf('el disco'),
    nameLine.indexOf('Uno'),
    `the reason must sit under the name, not under the mark\n${frame}`,
  )
})

test('the hidden count is honest and lives on its own line', async () => {
  const frame = await renderTray(
    [
      entry('error', {id: 'a', title: 'Uno', error: 'falló'}),
      entry('downloading', {id: 'b', title: 'Dos', progress: progress()}),
      entry('queued', {id: 'c', title: 'Tres'}),
    ],
    64,
    3,
  )
  assert.ok(frame.includes('+2 más'), frame)
})

test('a narrow pane drops the speed before it squeezes the title', async () => {
  const frame = await renderTray([entry('downloading', {progress: progress()})], 50)
  assert.ok(frame.includes('Un video'), 'the name survives')
  assert.equal(frame.includes('MB/s'), false, `no speed column at 50 columns\n${frame}`)
})
