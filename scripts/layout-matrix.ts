import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join, resolve} from 'node:path'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {fitShortcuts} from '../src/components/shortcuts.js'
import {footerHints} from '../src/lib/footer.js'
import {type HintScreen, type Locale} from '../src/lib/i18n.js'

export type PaneSize = {readonly width: number; readonly height: number}

/** The sizes in the roadmap, in the order the matrix is reported. */
export const LAYOUT_SIZES: readonly PaneSize[] = [
  {width: 40, height: 24},
  {width: 60, height: 24},
  {width: 84, height: 30},
  {width: 84, height: 44},
]

const SEP = '  ·  '

/** What the input footer should say at a given width, after the same fitting the app uses. */
export function footerRows(
  width: number,
  locale: Locale = 'es',
  screen: HintScreen = 'input',
): Array<[string, string]> {
  return fitShortcuts(footerHints({screen, locale}), width)
}

export function expectedFooter(width: number, locale: Locale = 'es', screen: HintScreen = 'input'): string {
  return footerRows(width, locale, screen)
    .map(([key, label]) => `${key} ${label}`)
    .join(SEP)
}

/**
 * Assess one captured pane. Keeping this pure is what makes the matrix testable:
 * the tmux runner only decides which bytes to hand over.
 */
export function analyzePane(lines: readonly string[], size: PaneSize, expected: string): string[] {
  const issues: string[] = []

  lines.forEach((line, index) => {
    if ([...line].length > size.width) {
      issues.push(`line ${index + 1} overflows ${size.width} columns`)
    }
  })

  let lastText = ''
  for (const line of lines) {
    if (line.trim().length > 0) lastText = line.trim()
  }

  if (lastText.length === 0) {
    issues.push('footer is missing: the pane has no text')
    return issues
  }

  if (lastText !== expected) {
    issues.push(`footer mismatch: expected "${expected}", got "${lastText}"`)
  }

  for (const row of expected.split(SEP)) {
    if (!lastText.includes(row)) issues.push(`missing key "${row}"`)
  }

  return issues
}

/**
 * Ask tmux for exactly the visible pane. Without an explicit range this
 * build of tmux returns an empty capture, so a checker that only uses `-p`
 * silently passes an empty pane and can miss every layout defect.
 */
export function paneCaptureArgs(size: PaneSize, session: string): string[] {
  return ['-p', '-S', '0', '-E', String(size.height - 1), '-t', session]
}

/**
 * A clean home keeps saved history from changing which keys the footer can show.
 * CI detection must not leak into the pane either: Ink treats a TTY under CI as
 * non-interactive and defers its frame until unmount, leaving a real terminal
 * blank while the app waits for input. The pane is a user terminal, not a CI
 * log, so neutralize both variables that is-in-ci reads.
 */
export function newSessionEnvArgs(home: string): string[] {
  return [
    '-e', 'TERM=xterm-256color', '-e', `HOME=${home}`,
    '-e', 'CI=0', '-e', 'CONTINUOUS_INTEGRATION=0',
  ]
}

export type MatrixOptions = {
  tmux?: string
  node?: string
  cli?: string
  socket?: string
  /** Absolute socket path, for hosts whose default tmux socket directory is unusable. */
  socketPath?: string
  /** Isolated home; a fresh temporary one is used by default to keep history out of the footer. */
  home?: string
  timeoutMs?: number
}

export type MatrixResult = {size: PaneSize; issues: string[]; capturedLines: number}

/** Run one detached tmux session per size and assess its visible pane. */
export function captureMatrix(options: MatrixOptions = {}): MatrixResult[] {
  const tmux = options.tmux ?? 'tmux'
  const nodeBin = options.node ?? process.execPath
  const cli = resolve(options.cli ?? 'dist/cli.js')
  const socket = options.socket ?? `herlink-layout-${process.pid}`
  const connection = options.socketPath ? ['-S', options.socketPath] : ['-L', socket]
  const deadlineMs = options.timeoutMs ?? 15000

  if (!existsSync(cli)) {
    throw new Error(`${cli} does not exist; run npm run build first`)
  }

  const ownedHome = options.home === undefined
  const home = options.home ?? mkdtempSync(join(tmpdir(), 'herlink-layout-'))
  // Default first-run panel would replace the input screen in a fresh HOME.
  // Seed seenVersion so the matrix keeps measuring the normal input layout.
  const version: string = createRequire(import.meta.url)('../package.json').version
  const configFile = join(home, '.config', 'herlink', 'config.json')
  mkdirSync(dirname(configFile), {recursive: true})
  if (!existsSync(configFile)) writeFileSync(configFile, JSON.stringify({seenVersion: version}) + '\n')

  const results: MatrixResult[] = []

  try {
    for (const size of LAYOUT_SIZES) {
      const session = `layout-${size.width}x${size.height}`
      const expected = expectedFooter(size.width)
      let lines: string[] = []
      let issues = [`footer did not appear within ${deadlineMs} ms`]

      try {
        execFileSync(
          tmux,
          [
            ...connection,
            'new-session', '-d', '-s', session,
            '-x', String(size.width), '-y', String(size.height),
            ...newSessionEnvArgs(home),
            nodeBin, cli,
          ],
          {stdio: 'ignore'},
        )

        const deadline = Date.now() + deadlineMs
        while (Date.now() < deadline) {
          try {
            const raw = execFileSync(
              tmux,
              [...connection, 'capture-pane', ...paneCaptureArgs(size, session)],
              {encoding: 'utf8'},
            )
            lines = raw.replace(/\r/g, '').split('\n')
            if (lines.at(-1)?.trim() === '') lines.pop()
            issues = analyzePane(lines, size, expected)
            if (issues.length === 0) break
          } catch {
            // A detached server can start a fraction of a second late; keep polling.
          }

          const pause = new SharedArrayBuffer(4)
          Atomics.wait(new Int32Array(pause), 0, 0, 150)
        }
      } finally {
        try {
          execFileSync(tmux, [...connection, 'kill-session', '-t', session], {stdio: 'ignore'})
        } catch {
          // The pane can exit on its own; cleanup must not hide the real result.
        }
      }

      results.push({size, issues, capturedLines: lines.length})
    }
  } finally {
    try {
      execFileSync(tmux, [...connection, 'kill-server'], {stdio: 'ignore'})
    } catch {
      // The server may already be gone; every result above was captured.
    }
    if (ownedHome) rmSync(home, {recursive: true, force: true})
  }

  return results
}

function main(): void {
  const results = captureMatrix()
  for (const {size, issues, capturedLines} of results) {
    const label = `${size.width}x${size.height}`
    const state = issues.length === 0 ? 'ok' : 'FAIL'
    console.log(`${label} (${capturedLines} lines): ${state}`)
    for (const issue of issues) console.log(`  - ${issue}`)
  }
  process.exitCode = results.some(result => result.issues.length > 0) ? 1 : 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
