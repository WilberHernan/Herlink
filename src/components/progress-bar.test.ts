import assert from 'node:assert/strict'
import test from 'node:test'

// F11: SGR faint (dim) REDUCES contrast. That is the point on the dark
// palettes, where the percent sits on near-black; on light it does the
// opposite — muted grey on #f5f3ef is already low-contrast and dimming it
// washed the number out. The bare font glyphs are identical in every theme, so
// each assertion looks for the SGR 2m sequence attached to the percent.
//
// NOTE: ProgressBar is imported DYNAMICALLY inside renderBar, never at the top.
// A static import would pull ink (and therefore chalk) in at module load,
// before FORCE_COLOR is set, and chalk would resolve colour support as false —
// every frame would come out with no SGR codes at all and the assertions below
// would be testing nothing. panel.test.ts follows the same rule.

const renderBar = async (mode: 'auto' | 'light' | 'dark') => {
  const previousForceColor = process.env.FORCE_COLOR
  const previousNoColor = process.env.NO_COLOR
  process.env.FORCE_COLOR = '3'
  delete process.env.NO_COLOR
  try {
    const [{default: React}, {renderToString}, {ProgressBar}, {ThemeProvider}] = await Promise.all([
      import('react'),
      import('ink'),
      import('./progress-bar.js'),
      import('../theme.js'),
    ])
    return renderToString(
      React.createElement(
        ThemeProvider,
        {mode, children: React.createElement(ProgressBar, {percent: 0.5, width: 10}, null)},
      ),
    )
  } finally {
    if (previousForceColor === undefined) delete process.env.FORCE_COLOR
    else process.env.FORCE_COLOR = previousForceColor
    if (previousNoColor === undefined) delete process.env.NO_COLOR
    else process.env.NO_COLOR = previousNoColor
  }
}

// the bracket is ESCAPED — an unescaped `[` would open a character class and
// silently read "[2m[^ESC]" as a set instead of "ESC then the literal 2m"
const percentIsDim = (frame: string) => /\u001B\[2m[^\u001B]*50%/.test(frame)

test('ProgressBar keeps the percentage dim on the dark palettes', async () => {
  for (const mode of ['auto', 'dark'] as const) {
    const frame = await renderBar(mode)
    // guard the guard: without a colour frame this assertion would pass for
    // the wrong reason, so prove the codes are actually there
    assert.ok(frame.includes('\u001B['), `${mode} must render with colour codes, got ${JSON.stringify(frame)}`)
    assert.equal(percentIsDim(frame), true, `${mode} is a dark palette and should keep the dim`)
  }
})

test('ProgressBar drops the dim on the light palette so the percent stays readable (F11)', async () => {
  const frame = await renderBar('light')
  assert.ok(frame.includes('\u001B['), `light must render with colour codes, got ${JSON.stringify(frame)}`)
  assert.equal(percentIsDim(frame), false, 'dim on a light background lowers contrast instead of raising it')
  // the bar itself is unaffected — only the percent lost the faint attribute
  assert.match(frame, /━/, 'the filled half of the bar still renders')
  assert.match(frame, /50%/, 'the percentage is still shown')
})
