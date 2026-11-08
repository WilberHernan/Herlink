import {createRequire} from 'node:module'
import os from 'node:os'
import {render} from 'ink'
import {App, type Outcome} from './app.js'
import {captureFrames} from './lib/click-map.js'
import {parseArgs} from './lib/args.js'
import {readClipboard} from './lib/clipboard.js'
import {isProbablyUrl} from './lib/platforms.js'
import {shortenPath} from './lib/format.js'
import {runScriptable} from './lib/queue.js'
import {acquireWakeLock, isTermux, releaseWakeLock, resolveOutDir} from './lib/termux.js'
import {effectiveNoUpdate, ensureYtDlp, findAria2c, isBundledBinary, maybeSelfUpdate} from './lib/ytdlp.js'
import {configFilePath} from './lib/config.js'
import {appendMissingUrls, fileQueuePersistence, loadQueue, type QueueFile, type StoredQueueItem} from './lib/queue-store.js'
import {queueNoticeText} from './lib/queue-notice.js'
import {failedToQueueItems, fileFailurePersistence, loadFailed} from './lib/failed.js'
import {failedNoticeText} from './lib/failed-notice.js'
import {helpText} from './lib/help.js'
import {setActiveLocale, t} from './lib/i18n.js'

// read at runtime from the shipped package.json so npm version bumps
// can't drift from a hardcoded constant
const VERSION: string = createRequire(import.meta.url)('../package.json').version


const rawArgs = process.argv.slice(2)
// `retry` is a subcommand, not a url: strip it before parseArgs would reject
// it, and let the rest of the flags behave exactly as they do for a normal run.
const retryMode = rawArgs[0] === 'retry'
const args = await parseArgs(retryMode ? rawArgs.slice(1) : rawArgs)
// parseArgs already set the active locale for its own errors; re-assert it here
// so the lib layer and the TUI speak the language --lang/config asked for.
setActiveLocale(args.language)

if (args.error) {
  console.error(`herlink: ${args.error}\n${t('cli.helpHint')}`)
  process.exit(1)
}

if (args.help) {
  console.log(helpText(args.language))
  process.exit(0)
}

if (args.version) {
  console.log(VERSION)
  process.exit(0)
}

// REQ-030: print the user's own templates, so --template is discoverable
// without opening the JSON file
if (args.templates) {
  for (const [name, values] of Object.entries(args.templates)) {
    console.log(`${name}\t${values.join(' ')}`)
  }
  process.exit(0)
}

// REQ-031: what is actually in effect, so a user whose template is being
// ignored gets an answer instead of a guess
if (args.config) {
  const shown = args.filenameTemplate ?? args.config.filenameTemplate
  console.log(
    shown
      ? `filenameTemplate\t${shown}\t(${args.filenameTemplateSource ?? configFilePath()})`
      : t('cli.defaultName'),
  )
  process.exit(0)
}

const initialThemeMode = args.themeMode ?? 'warm'

const isTTY = Boolean(process.stdout.isTTY)

// `herlink retry` drains failed.json through the same queue. It needs the
// interactive screen because a failure recorded before a choice has no format
// to replay; the queue's picker is the honest place to ask.
let retryItems: StoredQueueItem[] | undefined
let failedNotice: string | undefined
if (retryMode) {
  if (args.urls.length > 0) {
    console.error(`herlink: ${t('failed.retryNoUrls')}`)
    process.exit(1)
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY || args.scriptable) {
    console.error(`herlink: ${t('failed.retryNeedsTty')}`)
    process.exit(1)
  }
  const loadedFailed = await loadFailed()
  failedNotice = loadedFailed.notice
    ? failedNoticeText(
        loadedFailed.notice,
        shortenPath(loadedFailed.notice.path, os.homedir(), 60),
        args.language,
      )
    : undefined
  retryItems = failedToQueueItems(loadedFailed.state)
  if (retryItems.length === 0) {
    // a corrupt history leaves nothing to retry, but the quarantine is still
    // news the user must hear: silence here would look like an empty history
    if (failedNotice) console.error(failedNotice)
    console.log(t('failed.none'))
    process.exit(0)
  }
}

// scriptable mode: headless, no Ink render, no alt-screen (D10, REQ-003).
// C6: not only the pipe case — an interactive terminal also gets the headless
// path, so cron/scripts that run under a PTY behave like the pipe they expect
// (REQ-003 says scriptable never renders an interactive picker)
if (args.scriptable) {
  try {
    const ytdlp = await ensureYtDlp(status => process.stderr.write(status + '\n'))
    // herlink manages freshness of the bundled copy: -U at startup (D11,
    // REQ-020/021) and --no-update in probe/download args (REQ-022)
    const bundled = isBundledBinary(ytdlp)
    const noUpdate = effectiveNoUpdate(args.noUpdate, ytdlp)
    if (!args.noUpdate && bundled) {
      await maybeSelfUpdate(ytdlp, status => process.stderr.write(status + '\n'))
    }
    const outDir = args.outDir ?? (await resolveOutDir()).dir
    const wakelock = isTermux() ? acquireWakeLock() : false
    const outcome = await runScriptable(
      ytdlp,
      args.urls.map(url => ({url})),
      {
        outDir,
        scriptable: args.scriptable,
            cookies: args.cookies,
            cookiesFromBrowser: args.cookiesFromBrowser,
        embedMetadata: args.embedMetadata,
        subs: args.subs,
        noUpdate,
        retries: args.retries,
        fragmentRetries: args.fragmentRetries,
        retrySleep: args.retrySleep,
        socketTimeout: args.socketTimeout,
        downloadArchive: args.downloadArchive,
        breakOnExisting: args.breakOnExisting,
        sponsorblockRemove: args.sponsorblockRemove,
        sponsorblockMark: args.sponsorblockMark,
        extraArgs: args.extraArgs,
        embedThumbnail: args.embedThumbnail,
        embedSubs: args.embedSubs,
        filenameTemplate: args.filenameTemplate,
        aria2c: args.aria2c ? await findAria2c() : {available: false},
      },
    )
    if (wakelock) releaseWakeLock()
    // runScriptable already printed filepaths (stdout) and errors (stderr)
    process.exit(outcome.errors.length > 0 || outcome.cancelled ? 1 : 0)
  } catch (error) {
    console.error(`herlink: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}

// A4: a non-TTY run without --best/--mp3 can never answer the interactive
// picker — reject at parse time instead of hanging on a promised UI. A real
// pipe without scriptable meant `herlink < url` silently deadlocked on the
// choiceFor promise no terminal could ever resolve.
if (!process.stdin.isTTY && !args.scriptable) {
  console.error(
    `herlink: ${t('cli.noTty')}`,
  )
  process.exit(1)
}

// no url given — offer the clipboard url (⇥ to paste) when it already holds one
let clipboardUrl: string | undefined
// Read the durable queue before Ink owns the screen: a corrupt file has one
// chance to say where it went, and that sentence must not corrupt the TUI.
const loadedQueue = await loadQueue()
const queueNotice = loadedQueue.notice
  ? queueNoticeText(
      loadedQueue.notice,
      // the notice must fit one line: the exact directory is the same config
      // dir the app already uses, and a wrapped path reads as broken output
      shortenPath(loadedQueue.notice.path, os.homedir(), 60),
      args.language,
    )
  : undefined
const initialQueue: QueueFile =
  retryItems === undefined
    ? loadedQueue.state
    : appendMissingUrls(loadedQueue.state, retryItems)
const startupWarning = queueNotice ?? failedNotice
const enterAltScreen = () => process.stdout.write('\x1b[?1049h\x1b[H')
// also switch mouse tracking off — a crash can skip React effect cleanup
const leaveAltScreen = () => process.stdout.write('\x1b[?1006l\x1b[?1000l\x1b[?1049l')

if (isTTY) {
  enterAltScreen()
  process.on('exit', leaveAltScreen)
  // restore the terminal BEFORE a crash prints, or the stack trace is
  // wiped along with the alternate screen and the app looks like it
  // silently quit
  for (const event of ['uncaughtException', 'unhandledRejection'] as const) {
    process.on(event, (error: unknown) => {
      leaveAltScreen()
      console.error(error)
      process.exit(1)
    })
  }
}

let outcome: Outcome = {}
const {waitUntilExit, rerender} = render(
  <App
    initialLanguage={args.language}
    initialUrls={args.urls}
    initialWarning={startupWarning}
    initialQueue={initialQueue}
    queuePersistence={fileQueuePersistence}
    failurePersistence={fileFailurePersistence}
    clipboardUrl={clipboardUrl}
    initialThemeMode={initialThemeMode}
    outDirOverride={args.outDir}
    resume={args.resume}
    cookies={args.cookies}
    cookiesFromBrowser={args.cookiesFromBrowser}
    embedMetadata={args.embedMetadata}
    subs={args.subs}
    noUpdate={args.noUpdate}
    retries={args.retries}
    fragmentRetries={args.fragmentRetries}
    retrySleep={args.retrySleep}
    socketTimeout={args.socketTimeout}
    downloadArchive={args.downloadArchive}
    breakOnExisting={args.breakOnExisting}
    sponsorblockRemove={args.sponsorblockRemove}
    sponsorblockMark={args.sponsorblockMark}
    extraArgs={args.extraArgs}
    embedThumbnail={args.embedThumbnail}
    embedSubs={args.embedSubs}
    filenameTemplate={args.filenameTemplate}
    aria2c={args.aria2c}
    onOutcome={result => (outcome = result)}
  />,
  // keep a copy of every frame so clicks can be hit-tested against it
  {
    stdout: captureFrames(process.stdout),
    // ^c is ours: with downloads in flight it arms instead of exiting, so one
    // keypress cannot destroy an hour of work. Ink's default would kill the
    // process before the app could ask.
    exitOnCtrlC: false,
  },
)

// C4: readClipboard() is a synchronous execFileSync (up to 500ms per backend
// on slow Termux setups). Reading it before render froze the terminal BEFORE
// the first frame ever painted. Defer it one tick past the first paint — the
// ⇥ hint pops in when the read settles, startup stays instant.
setTimeout(() => {
  if (args.urls.length === 0 && isTTY) {
    const clipped = readClipboard().trim()
    // reject multi-line clipboard content — new URL() silently strips newlines
    if (clipped && !/\s/.test(clipped) && isProbablyUrl(clipped)) {
      clipboardUrl = clipped
      // same element type at the root → React updates props, no remount, so
      // the running queue state survives the prop refresh
      rerender(
        <App
          initialLanguage={args.language}
          initialUrls={args.urls}
          initialWarning={startupWarning}
          initialQueue={initialQueue}
          queuePersistence={fileQueuePersistence}
          failurePersistence={fileFailurePersistence}
          clipboardUrl={clipboardUrl}
          initialThemeMode={initialThemeMode}
          outDirOverride={args.outDir}
          resume={args.resume}
          cookies={args.cookies}
          cookiesFromBrowser={args.cookiesFromBrowser}
          embedMetadata={args.embedMetadata}
          subs={args.subs}
          noUpdate={args.noUpdate}
          retries={args.retries}
          fragmentRetries={args.fragmentRetries}
          retrySleep={args.retrySleep}
          socketTimeout={args.socketTimeout}
          downloadArchive={args.downloadArchive}
          breakOnExisting={args.breakOnExisting}
          sponsorblockRemove={args.sponsorblockRemove}
          sponsorblockMark={args.sponsorblockMark}
          extraArgs={args.extraArgs}
          embedThumbnail={args.embedThumbnail}
          embedSubs={args.embedSubs}
          filenameTemplate={args.filenameTemplate}
          aria2c={args.aria2c}
          onOutcome={result => (outcome = result)}
        />,
      )
    }
  }
}, 0)

await waitUntilExit()

if (isTTY) leaveAltScreen()
for (const filepath of outcome.filepaths ?? []) {
  console.log(t('cli.downloaded', {path: filepath}))
}
// T5: a run with failures or a cancel exits non-zero so scripts can react,
// mirroring the scriptable path (REQ-par-019/020)
process.exit(outcome.errors?.length || outcome.cancelled ? 1 : 0)
