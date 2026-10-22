import assert from 'node:assert/strict'
import test from 'node:test'
import type {DoneInfo} from './lib/queue.js'
import {footerGapLines} from './app.js'

// REQ-par-029: the done screen is unreachable through renderToString when it
// lives inside AppContent — App's init runs in effects that never flush outside
// a real terminal, so every render starts back on the input screen. DoneBlock
// was extracted for exactly this reason, so the layout can be rendered here.
//
// ProgressBar-style discipline: DoneBlock is imported DYNAMICALLY inside
// renderBlock, never at the top. A static import pulls ink (and chalk) in at
// module load, before FORCE_COLOR is set, so colour support resolves false and
// every frame comes out without SGR codes.

const doneInfo = (over: Partial<DoneInfo> = {}): DoneInfo => ({
  filepaths: ['/home/user/Downloads/video.mp4'],
  errors: [],
  cancelled: false,
  aborted: false,
  ...over,
})

const renderBlock = async (info: DoneInfo, termRows = 40) => {
  const previousForceColor = process.env.FORCE_COLOR
  const previousNoColor = process.env.NO_COLOR
  process.env.FORCE_COLOR = '3'
  delete process.env.NO_COLOR
  try {
    const [{default: React}, {renderToString}, {DoneBlock}, {ThemeProvider}] = await Promise.all([
      import('react'),
      import('ink'),
      import('./app.js'),
      import('./theme.js'),
    ])
    return renderToString(
      React.createElement(
        ThemeProvider,
        {mode: 'warm', children: React.createElement(DoneBlock, {doneInfo: info, termRows})},
      ),
    )
  } finally {
    if (previousForceColor === undefined) delete process.env.FORCE_COLOR
    else process.env.FORCE_COLOR = previousForceColor
    if (previousNoColor === undefined) delete process.env.NO_COLOR
    else process.env.NO_COLOR = previousNoColor
  }
}

test('DoneBlock renders a clean run: heading, the tick, and the filepath', async () => {
  const frame = await renderBlock(doneInfo())
  assert.match(frame, /Descargado/, 'the heading must be there')
  assert.match(frame, /Tu archivo est/, 'the sub line must be there')
  assert.match(frame, /video\.mp4/, 'the filepath must be shown')
  assert.equal(frame.includes('✗'), false, 'no error marker on a clean run')
})

test('DoneBlock renders failures with the error line and still lists the file', async () => {
  const frame = await renderBlock(
    doneInfo({errors: ['ERROR: [youtube] abc: Video unavailable'], filepaths: ['/home/user/Downloads/ok.mp4']}),
  )
  // B6: the error leads, the filepath is context — both are present
  const errorAt = frame.indexOf('Video unavailable')
  const fileAt = frame.indexOf('ok.mp4')
  assert.notEqual(errorAt, -1, 'the error must be rendered')
  assert.notEqual(fileAt, -1, 'the saved filepath must still be listed after a failure')
  assert.ok(errorAt < fileAt, 'B6: errors come first')
  assert.match(frame, /✗/, 'failures carry the error marker')
})

test('DoneBlock caps a long filepath list instead of overflowing the screen (REQ-par-029)', async () => {
  const many = Array.from({length: 40}, (_, index) => `/home/user/Downloads/video-${index}.mp4`)
  // a short terminal: cappedFilepaths bounds the list, and the two spacers
  // collapse rather than pushing the summary off-screen
  const frame = await renderBlock(doneInfo({filepaths: many}), 24)
  assert.match(frame, /\+N más|más — revisá/, 'the hidden count must be surfaced')
  assert.equal(frame.includes('video-39.mp4'), false, 'the tail must be dropped, not all 40 rendered')
  assert.match(frame, /video-0\.mp4/, 'the first entries survive')
  // and every visible filepath keeps its own line
  const lines = frame.split('\n').filter(line => line.includes('.mp4'))
  assert.ok(lines.length < many.length, 'the list must be shorter than the input')
  assert.ok(lines.length <= Math.max(5, 24 - 34) + 1, 'visible count must respect the cap')
})

test('DoneBlock puts a blank line between the summary and the filepath (REQ-044)', async () => {
  const frame = (await renderBlock(doneInfo())).replace(/\[[0-9;]*m/g, '')
  const lines = frame.split('\n')

  const subAt = lines.findIndex(line => line.includes('Tu archivo está en:'))
  const pathAt = lines.findIndex(line => line.includes('video.mp4'))
  assert.notEqual(subAt, -1, 'the sub line must be rendered')
  assert.notEqual(pathAt, -1, 'the filepath must be rendered')

  // REQ-044: the gap is what was missing. A flexGrow spacer only receives the
  // space left over, so it collapses to zero whenever the content fills the
  // screen and the sub line ends up glued to the path — which is exactly what
  // renderToString produces, since it reports the content's natural height.
  const between = lines.slice(subAt + 1, pathAt)
  assert.deepEqual(
    between,
    [''],
    `expected exactly one blank line between the sub and the path, got ${JSON.stringify(between)}`,
  )

  // and the rest of the screen is unchanged: the tick, the heading, the path
  assert.match(lines[subAt]!, /✓ Descargado/, `the tick and heading stay, got ${lines[subAt]}`)
  assert.match(lines[pathAt]!, /\/home\/user\/Downloads\/video\.mp4/, `the path stays intact`)
})

test('DoneBlock keeps the blank line on a failed run, errors first (REQ-044, B6)', async () => {
  const frame = (await renderBlock(doneInfo({errors: ['ERROR: [youtube] abc: Video unavailable']}))).replace(
    /\[[0-9;]*m/g,
    '',
  )
  const lines = frame.split('\n')
  const errorAt = lines.findIndex(line => line.includes('Video unavailable'))
  assert.notEqual(errorAt, -1, 'the error must be rendered')
  // the gap sits between the summary and whatever follows it, errors included
  const after = lines.slice(0, errorAt)
  assert.equal(after[after.length - 1], '', `a blank line must precede the errors, got ${JSON.stringify(after.slice(-3))}`)
  // B6 is unchanged: the error still leads, the saved file still listed after
  const fileAt = lines.findIndex(line => line.includes('ok.mp4'))
  assert.ok(fileAt === -1 || fileAt > errorAt, 'B6: the filepath still follows the error')
})

test('the done screen keeps a blank line above the footer keys (REQ-044)', async () => {
  // REQ-029 set this to zero on done, on the reasoning that the block already
  // grows into the air. flexGrow hands a child only what is left over, so with
  // the content filling the terminal the spacers collapse to nothing and the
  // filepath sits flush against the shortcuts — the same collapse REQ-044
  // fixed above the path, just on the other side of the block.
  assert.equal(footerGapLines('done'), 0, 'the done block supplies its own bottom space (REQ-049)')
  // input keeps the lines of the palette slot (one air line, one row per
  // command, one more) so opening the menu moves neither the URL nor the
  // footer; the list screens were never the bug and keep four
  const {COMMAND_SLOT_ROWS} = await import('./components/command-menu.js')
  assert.equal(footerGapLines('input'), COMMAND_SLOT_ROWS, 'input reserves the palette slot')
  for (const screen of ['picker', 'downloads'] as const) {
    assert.equal(footerGapLines(screen), 4, `${screen} keeps its four lines`)
  }
})

test('DoneBlock plus its footer gap leaves a blank line after the last filepath (REQ-044)', async () => {
  // Composes the REAL block with the REAL gap and the REAL footer, so what is
  // asserted is the seam the user sees rather than a hand-rolled stand-in.
  const previousForceColor = process.env.FORCE_COLOR
  const previousNoColor = process.env.NO_COLOR
  process.env.FORCE_COLOR = '3'
  delete process.env.NO_COLOR
  try {
    const [{default: React}, {renderToString}, {DoneBlock, Gap}, {ThemeProvider}, {Shortcuts}] = await Promise.all([
      import('react'),
      import('ink'),
      import('./app.js'),
      import('./theme.js'),
      import('./components/shortcuts.js'),
    ])
    const info: DoneInfo = {
      filepaths: ['/home/user/Downloads/video.mp4'],
      errors: [],
      cancelled: false,
      aborted: false,
    }
    const frame = renderToString(
      React.createElement(
        ThemeProvider,
        {
          mode: 'warm',
          children: React.createElement(
            React.Fragment,
            null,
            React.createElement(DoneBlock, {doneInfo: info, termRows: 40}),
            React.createElement(Gap, {lines: footerGapLines('done')}),
            React.createElement(Shortcuts, {items: [['↵', 'volver al input']]}),
          ),
        },
      ),
    ).replace(/\[[0-9;]*m/g, '')

    const lines = frame.split('\n')
    const pathAt = lines.findIndex(line => line.includes('video.mp4'))
    assert.notEqual(pathAt, -1, 'the filepath must be rendered')
    // The NET space between the filepath and the shortcuts, not where it comes
    // from: REQ-049 moved those two lines from the footer's gap into the
    // block's own bottom, and the user-visible result must be identical either
    // way. Asserting the source would break on every future refactor of it.
    const footerAt = lines.findIndex(line => line.includes('volver al input'))
    assert.notEqual(footerAt, -1, 'the footer keys must be rendered')
    const blanks = lines.slice(pathAt + 1, footerAt)
    assert.deepEqual(blanks, ['', ''], `expected 2 blank lines between path and footer, got ${JSON.stringify(blanks)}`)
  } finally {
    if (previousForceColor === undefined) delete process.env.FORCE_COLOR
    else process.env.FORCE_COLOR = previousForceColor
    if (previousNoColor === undefined) delete process.env.NO_COLOR
    else process.env.NO_COLOR = previousNoColor
  }
})

test('DoneBlock centres every line on one column, short path and long alike (REQ-045)', async () => {
  // renderToString reports the content's natural width, so an absolute column
  // in a 80-wide terminal is not measurable here. The property that IS
  // measurable, and the one the user sees, is that every line shares a centre:
  // a 10-char path and a 64-char one sit on the same midpoint, which is what
  // "well centred" means when the block holds text of different lengths.
  const centreOf = (line: string) => {
    const lead = line.length - line.trimStart().length
    return lead + line.trim().length / 2
  }
  const render = async (paths: string[]) =>
    (await renderBlock(doneInfo({filepaths: paths}))).replace(/\[[0-9;]*m/g, '').split('\n').filter(l => l.trim() !== '')

  const short = await render(['/a.mp4'])
  const long = await render(['/home/user/Downloads/una pelicula con un nombre larguisimo de verdad.mp4'])
  assert.ok(long.some(l => l.includes('larguis')), 'the long path must be present to compare')

  const centres = new Set([...short, ...long].map(centreOf))
  const spread = Math.max(...centres) - Math.min(...centres)
  assert.ok(spread <= 1, `all lines must share a centre column, spread was ${spread}: ${JSON.stringify([...short, ...long])}`)
})

test('DoneBlock shortens a long path with an ellipsis instead of wrapping it (REQ-045)', async () => {
  const long = '/home/user/Downloads/una pelicula con un nombre larguisimo de verdad que no entra.mp4'
  const frame = (await renderBlock(doneInfo({filepaths: [long]}))).replace(/\[[0-9;]*m/g, '')
  const lines = frame.split('\n').filter(l => l.trim() !== '')
  // one line for the path, not several: a wrapped path breaks the block's rhythm
  const pathLines = lines.filter(l => l.includes('Downloads'))
  assert.equal(pathLines.length, 1, `the path must stay on one line, got ${JSON.stringify(pathLines)}`)
  assert.match(pathLines[0]!, /…/, `a long path is elided, got ${pathLines[0]}`)
  // the leading segment survives, so the user can still tell what it is
  assert.match(pathLines[0]!, /una pelicula/, `got ${pathLines[0]}`)
})
