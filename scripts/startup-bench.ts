import {execFileSync} from 'node:child_process'
import {createElement} from 'react'

const CLI_BUDGET_MS = 600
const FIRST_FRAME_BUDGET_MS = 3000
const FIRST_FRAME_RSS_BUDGET_MB = 256
const FIRST_FRAME_HEAP_BUDGET_MB = 96
const HOT_PATH_BUDGET_MS = 500
const HOT_PATH_ITERATIONS = 200_000
const CLI_RUNS = 5

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

function mb(bytes: number): number {
  return Math.round((bytes / 1024 / 1024) * 10) / 10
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

async function measureFirstFrame(): Promise<{
  importMs: number
  renderMs: number
  totalMs: number
  rssMb: number
  heapUsedMb: number
}> {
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
  const mem = process.memoryUsage()
  return {
    importMs,
    renderMs,
    totalMs: performance.now() - start,
    rssMb: mb(mem.rss),
    heapUsedMb: mb(mem.heapUsed),
  }
}

async function measureHotPath(): Promise<number> {
  // Hot path: progress lines are parsed for every yt-dlp stdout line during downloads.
  const {parseProgressLine} = await import('../src/lib/ytdlp.js')
  const line =
    'HERLINK|hls-720|1048576|8388608|8388608|524288|12.3'
  const start = performance.now()
  let state: ReturnType<typeof parseProgressLine> | undefined
  for (let i = 0; i < HOT_PATH_ITERATIONS; i += 1) {
    state = parseProgressLine(line, {
      completedBytes: 0,
      partDownloaded: 0,
      partTotal: 0,
      speed: 0,
      eta: 0,
      part: 0,
      totalParts: 1,
      formatId: undefined,
    })
  }
  if (!state || state.downloadedBytes !== 1048576) {
    throw new Error('hot path benchmark produced an unexpected parse result')
  }
  return performance.now() - start
}

const strict = process.argv.includes('--assert')
const cliMs = measureCli()
const frame = await measureFirstFrame()
const hotPathMs = await measureHotPath()
const problems: string[] = []

if (cliMs > CLI_BUDGET_MS) {
  problems.push(`--version median ${Math.round(cliMs)}ms, over the ${CLI_BUDGET_MS}ms budget`)
}
if (frame.totalMs > FIRST_FRAME_BUDGET_MS) {
  problems.push(
    `first frame ${Math.round(frame.totalMs)}ms, over the ${FIRST_FRAME_BUDGET_MS}ms budget`,
  )
}
if (frame.rssMb > FIRST_FRAME_RSS_BUDGET_MB) {
  problems.push(
    `first-frame RSS ${frame.rssMb} MB, over the ${FIRST_FRAME_RSS_BUDGET_MB} MB budget`,
  )
}
if (frame.heapUsedMb > FIRST_FRAME_HEAP_BUDGET_MB) {
  problems.push(
    `first-frame heap used ${frame.heapUsedMb} MB, over the ${FIRST_FRAME_HEAP_BUDGET_MB} MB budget`,
  )
}
if (hotPathMs > HOT_PATH_BUDGET_MS) {
  problems.push(
    `hot path ${Math.round(hotPathMs)}ms for ${HOT_PATH_ITERATIONS} parseProgressLine calls, over the ${HOT_PATH_BUDGET_MS}ms budget`,
  )
}

console.log(`startup: --version median ${Math.round(cliMs)}ms (${CLI_RUNS} runs)`)
console.log(
  `startup: first frame ${Math.round(frame.totalMs)}ms (import ${Math.round(frame.importMs)}ms + render ${Math.round(frame.renderMs)}ms, source)`,
)
console.log(`startup: first-frame memory RSS ${frame.rssMb} MB, heap used ${frame.heapUsedMb} MB`)
console.log(`startup: hot path parseProgressLine ${Math.round(hotPathMs)}ms (${HOT_PATH_ITERATIONS} calls)`)

if (problems.length > 0) {
  for (const problem of problems) console.error(`startup: ${problem}`)
  if (strict) process.exit(1)
  console.warn('startup: over budget (pass --assert to fail)')
  process.exit(0)
}

console.log('startup: within budget')
