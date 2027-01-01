import {readdirSync, statSync} from 'node:fs'
import {join} from 'node:path'

const DIST = 'dist'
const ENTRY_BUDGET = 20 * 1024
const LARGEST_BUDGET = 160 * 1024
// 2.6 network state added ~4.7 KB of classifiers, gate and copy; 3.2 storage
// safety added ~1.7 KB of statfs, write-probe and FAT helpers. 4.3 backup adds
// the export/restore validator and its CLI as a lazy `herlink backup` chunk, so
// startup does not pay for it. 5.1 diagnostics adds lazy doctor/log/redaction
// modules. 5.5 app updates adds the version compare, release cache and
// install-method plan to the app chunk; the update screen (view model +
// scrollable screen) adds ~2 KB more. 7.2 adds the done screen's scrollable
// file window (~1 KB). 7.3 adds the headless retry runner, its queue hook and
// the CLI branch (~2 KB). 7.4 adds the aria2c readout parser (~1 KB). 8.1
// adds the completion generator and its flag inventory (~3 KB). 8.2 adds JS
// runtime resolution and its wiring through every driver (~1 KB). 8.3 adds
// the rate-limit flag and its threading (~2 KB). 8.4 adds the subscriptions
// store, the watch CLI and the flat-playlist probe (~9 KB). 8.6 adds the
// impersonate flag, its plumbing and the doctor target probe (~2 KB). 8.7
// adds open-file from the TUI (~1 KB). 8.9 adds the configured-player
// spawn (~1 KB). 9.1 adds the in-app update offer, the root-resolved apply
// steps and the self-relaunch (~4 KB). 9.2 adds the playlist entry picker
// screen and its flat-probe wiring (~3 KB). 9.6 adds the ? shortcuts
// document and its wiring (~2 KB). 9.7 adds the durable pending notice
// (~1 KB). 9.9 adds the portable Windows self-update (digest-verified zip,
// safe extract/swap/rollback) and its wiring (~4 KB). Each
// change ate the previous cap's
// headroom, so the cap follows the baseline in steps. 296 KB keeps the guard
// meaningful with room for the next real feature.
const TOTAL_BUDGET = 296 * 1024

function kb(bytes: number): string {
  return `${Math.ceil(bytes / 1024)} KB`
}

const files = readdirSync(DIST).filter(name => name.endsWith('.js'))
if (files.length === 0) {
  console.error('bundle-budget: dist has no JavaScript; run npm run build first')
  process.exit(1)
}

const sizes = files.map(name => ({name, bytes: statSync(join(DIST, name)).size}))
const entry = sizes.find(size => size.name === 'cli.js')
if (!entry) {
  console.error('bundle-budget: dist/cli.js is missing')
  process.exit(1)
}

const largest = sizes.reduce((current, size) => (size.bytes > current.bytes ? size : current))
const total = sizes.reduce((sum, size) => sum + size.bytes, 0)
const problems: string[] = []

if (entry.bytes > ENTRY_BUDGET) {
  problems.push(`dist/cli.js is ${kb(entry.bytes)}, over the ${kb(ENTRY_BUDGET)} entry budget`)
}
if (largest.bytes > LARGEST_BUDGET) {
  problems.push(
    `dist/${largest.name} is ${kb(largest.bytes)}, over the ${kb(LARGEST_BUDGET)} chunk budget`,
  )
}
if (total > TOTAL_BUDGET) {
  problems.push(`dist is ${kb(total)}, over the ${kb(TOTAL_BUDGET)} total budget`)
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`bundle-budget: ${problem}`)
  process.exit(1)
}

console.log(
  `bundle-budget: entry ${kb(entry.bytes)}, largest ${largest.name} ${kb(largest.bytes)}, total ${kb(total)}`,
)
