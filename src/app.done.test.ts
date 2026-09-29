import assert from 'node:assert/strict'
import test from 'node:test'
import type {DoneInfo} from './lib/queue.js'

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
        {mode: 'auto', children: React.createElement(DoneBlock, {doneInfo: info, termRows})},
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
