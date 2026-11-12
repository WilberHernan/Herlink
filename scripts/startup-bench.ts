import {execFileSync} from 'node:child_process'
import {createElement} from 'react'

const CLI_BUDGET_MS = 600
const FIRST_FRAME_BUDGET_MS = 3000
const CLI_RUNS = 5

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

function measureCli(): number {
  // warm the filesystem cache, then measure independent processes
  execFileSync(process.execPath, ['dist/cli.js', '--version'], {stdio: 'ignore'})
  const runs: number[] = []
  for (let index = 0; index < CLI_RUNS; index += 1) {
    const start = performance.now()
    execFileSync(process.execPath, ['dist/cli.js', '--version'], {stdio: 'ignore'})
    runs.push(performance.now() - start)
  }
  return median(runs)
}

async function measureFirstFrame(): Promise<{importMs: number; renderMs: number; totalMs: number}> {
  const start = performance.now()
  const [{renderToString}, {App}] = await Promise.all([import('ink'), import('../src/app.js')])
  const importMs = performance.now() - start
  const renderStart = performance.now()
  const output = renderToString(
    createElement(App, {
      initialLanguage: 'en',
      initialUrls: [],
      onOutcome: () => {},
    }),
    {columns: 80},
  )
  const renderMs = performance.now() - renderStart
  if (!output.includes('Herlink')) {
    throw new Error('the first frame did not include the product name')
  }
  return {importMs, renderMs, totalMs: performance.now() - start}
}

const strict = process.argv.includes('--assert')
const cliMs = measureCli()
const frame = await measureFirstFrame()
const problems: string[] = []

if (cliMs > CLI_BUDGET_MS) {
  problems.push(`--version median ${Math.round(cliMs)}ms, over the ${CLI_BUDGET_MS}ms budget`)
}
if (frame.totalMs > FIRST_FRAME_BUDGET_MS) {
  problems.push(
    `first frame ${Math.round(frame.totalMs)}ms, over the ${FIRST_FRAME_BUDGET_MS}ms budget`,
  )
}

console.log(`startup: --version median ${Math.round(cliMs)}ms (${CLI_RUNS} runs)`)
console.log(
  `startup: first frame ${Math.round(frame.totalMs)}ms (import ${Math.round(frame.importMs)}ms + render ${Math.round(frame.renderMs)}ms, source)`,
)

if (problems.length > 0) {
  for (const problem of problems) console.error(`startup: ${problem}`)
  if (strict) process.exit(1)
  console.warn('startup: over budget (pass --assert to fail)')
  process.exit(0)
}

console.log('startup: within budget')
