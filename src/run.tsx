import os from 'node:os'
import type {Outcome} from './app.js'
import {captureFrames} from './lib/click-map.js'
import type {CliArgs} from './lib/args.js'
import {readClipboard} from './lib/clipboard.js'
import {isProbablyUrl} from './lib/platforms.js'
import {shortenPath} from './lib/format.js'
import {runRetryAll, runScriptable} from './lib/queue.js'
import {acquireWakeLock, isTermux, releaseWakeLock, resolveOutDir} from './lib/termux.js'
import {effectiveNoUpdate, ensureYtDlp, findAria2c, isBundledBinary, maybeSelfUpdate, prepareAria2cShim, resolveJsRuntime, searchVideos} from './lib/ytdlp.js'
import {appendMissingUrls, fileQueuePersistence, loadQueue, type QueueFile, type StoredQueueItem} from './lib/queue-store.js'
import {queueNoticeText} from './lib/queue-notice.js'
import {failedToQueueItems, fileFailurePersistence, loadFailed, type FailedFile} from './lib/failed.js'
import {failedNoticeText} from './lib/failed-notice.js'
import {t} from './lib/i18n.js'
import {logError} from './lib/log.js'
import {loadConfig} from './lib/config.js'
import {updateCommand} from './lib/app-update.js'
import {applyUpdateInPlace, relaunchSelf} from './lib/update-cli.js'

export async function run(args: CliArgs, retryMode: boolean, searchMode = false, appVersion = ''): Promise<void> {
  const initialThemeMode = args.themeMode ?? 'warm'

  const isTTY = Boolean(process.stdout.isTTY)

  // `herlink retry` drains failed.json through the same queue. It needs the
  // interactive screen because a failure recorded before a choice has no format
  // to replay; the queue's picker is the honest place to ask.
  let retryItems: StoredQueueItem[] | undefined
  let failedNotice: string | undefined
  let failedState: FailedFile | undefined
  if (retryMode) {
    if (args.urls.length > 0) {
      console.error(`herlink: ${t('failed.retryNoUrls')}`)
      process.exit(1)
    }
    // 7.3: `--all` is the headless shape of retry, so no terminal is needed
    // (the --best/--mp3 combination is already refused at parse time)
    if (!args.retryAll && (!process.stdin.isTTY || !process.stdout.isTTY || args.scriptable)) {
      console.error(`herlink: ${t('failed.retryNeedsTty')}`)
      process.exit(1)
    }
    const loadedFailed = await loadFailed()
    failedState = loadedFailed.state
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

  if (args.retryAll && !retryMode) {
    console.error(`herlink: ${t('failed.allNeedsRetry')}`)
    process.exit(1)
  }

  const seenConfig = await loadConfig()
  const seenVersion = 'config' in seenConfig ? seenConfig.config.seenVersion : undefined
  const configuredPlayer = 'config' in seenConfig ? seenConfig.config.player : undefined

  // scriptable mode: headless, no Ink render, no alt-screen (D10, REQ-003).
  // C6: not only the pipe case — an interactive terminal also gets the headless
  // path, so cron/scripts that run under a PTY behave like the pipe they expect
  // (REQ-003 says scriptable never renders an interactive picker)
  // the engine setup both headless shapes share: resolve yt-dlp, and keep a
  // bundled copy fresh (-U at startup, D11; --no-update in the argv, REQ-022)
  const ensureEngine = async () => {
    const ytdlp = await ensureYtDlp(status => process.stderr.write(status + '\n'))
    const bundled = isBundledBinary(ytdlp)
    const noUpdate = effectiveNoUpdate(args.noUpdate, ytdlp)
    if (!args.noUpdate && bundled) {
      await maybeSelfUpdate(ytdlp, status => process.stderr.write(status + '\n'))
    }
    return {ytdlp, noUpdate}
  }

  if (args.scriptable) {
    try {
      const {ytdlp, noUpdate} = await ensureEngine()
      const jsRuntime = (await resolveJsRuntime(ytdlp)).arg
      const aria2cStatus = args.aria2c ? await findAria2c() : {available: false}
      const aria2cShimDir = aria2cStatus.available ? await prepareAria2cShim() : undefined
      const outDir = args.outDir ?? (await resolveOutDir()).dir
      // 3.1: headless search has no picker, so every hit becomes an item and
      // follows the same downloader a pasted link would.
      const items = searchMode
        ? (
            await searchVideos(ytdlp, args.searchQuery ?? '', {
              limit: args.searchLimit,
              noUpdate,
              extraArgs: args.extraArgs,
              jsRuntime,
              impersonate: args.impersonate,
            })
          ).map(result => ({url: result.url}))
        : args.urls.map(url => ({url}))
      const wakelock = isTermux() ? acquireWakeLock() : false
      const outcome = await runScriptable(
        ytdlp,
        items,
        {
          outDir,
          scriptable: args.scriptable,
          access: args.access,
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
          aria2c: aria2cStatus,
          aria2cShimDir,
          jsRuntime,
          limitRate: args.limitRate,
          playlistItems: args.playlistItems,
          concurrentFragments: args.concurrentFragments,
          impersonate: args.impersonate,
          sections: args.sections,
          preciseCut: args.preciseCut,
        },
      )
      if (wakelock) releaseWakeLock()
      // runScriptable already printed filepaths (stdout) and errors (stderr).
      // A held network is not a successful run: no hold control exists here, so
      // the caller must be told to retry (2.6).
      process.exit(outcome.errors.length > 0 || outcome.cancelled || outcome.networkHold ? 1 : 0)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await logError(`run: ${message}`)
      console.error(`herlink: ${message}`)
      process.exit(1)
    }
  }

  // 7.3: `retry --all` replays the failed history through the same queue the
  // picker uses, headless. Stored formats replay; choiceless failures get a
  // fresh probe and the best format. One line per item, non-zero exit when
  // any item fails, so a cron job can tell a clean night from a broken link.
  if (retryMode && args.retryAll) {
    try {
      const {ytdlp, noUpdate} = await ensureEngine()
      const outDir = args.outDir ?? (await resolveOutDir()).dir
      const history = failedState?.items ?? []
      const jsRuntime = (await resolveJsRuntime(ytdlp)).arg
      const aria2cStatus = args.aria2c ? await findAria2c() : {available: false}
      const aria2cShimDir = aria2cStatus.available ? await prepareAria2cShim() : undefined
      const wakelock = isTermux() ? acquireWakeLock() : false
      const outcome = await runRetryAll(ytdlp, history, {
        outDir,
        access: args.access,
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
        aria2c: aria2cStatus,
        aria2cShimDir,
        jsRuntime,
        limitRate: args.limitRate,
        playlistItems: args.playlistItems,
        concurrentFragments: args.concurrentFragments,
        impersonate: args.impersonate,
        sections: args.sections,
        preciseCut: args.preciseCut,
        failures: fileFailurePersistence,
        history,
      })
      if (wakelock) releaseWakeLock()
      process.exit(outcome.errors.length > 0 || outcome.cancelled || outcome.networkHold ? 1 : 0)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await logError(`run: ${message}`)
      console.error(`herlink: ${message}`)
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

  // Load Ink and the app while the queue is read. The first frame is the
  // expensive part; the disk work can happen underneath it.
  const ui = Promise.all([import('ink'), import('./app.js')])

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

  const [{render}, {App}] = await ui
  let outcome: Outcome = {}
  const initialSearch = searchMode
    ? {query: args.searchQuery ?? '', limit: args.searchLimit}
    : undefined
  const {waitUntilExit, rerender} = render(
    <App
      initialLanguage={args.language}
      initialUrls={args.urls}
      initialSearch={initialSearch}
      initialWarning={startupWarning}
      initialQueue={initialQueue}
      queuePersistence={fileQueuePersistence}
      failurePersistence={fileFailurePersistence}
      clipboardUrl={clipboardUrl}
      initialThemeMode={initialThemeMode}
      outDirOverride={args.outDir}
      resume={args.resume}
      access={args.access}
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
      limitRate={args.limitRate}
      playlistItems={args.playlistItems}
      concurrentFragments={args.concurrentFragments}
      impersonate={args.impersonate}
      player={configuredPlayer}
      appVersion={appVersion}
      initialSeenVersion={seenVersion}
      sections={args.sections}
      preciseCut={args.preciseCut}
      wifiOnly={args.wifiOnly}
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
    if (args.urls.length === 0 && isTTY && !searchMode) {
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
            initialSearch={initialSearch}
            initialWarning={startupWarning}
            initialQueue={initialQueue}
            queuePersistence={fileQueuePersistence}
            failurePersistence={fileFailurePersistence}
            clipboardUrl={clipboardUrl}
            initialThemeMode={initialThemeMode}
            outDirOverride={args.outDir}
            resume={args.resume}
            access={args.access}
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
      limitRate={args.limitRate}
      playlistItems={args.playlistItems}
      concurrentFragments={args.concurrentFragments}
      impersonate={args.impersonate}
      player={configuredPlayer}
            appVersion={appVersion}
            initialSeenVersion={seenVersion}
            sections={args.sections}
            preciseCut={args.preciseCut}
            wifiOnly={args.wifiOnly}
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
  // 9.1: the user said yes on the update screen. The TUI is down and the
  // terminal is ours again, so the whitelisted steps run with live output in
  // the install root; on success herlink relaunches itself (minus the launch
  // URLs — redownloading them would be a bug wearing a feature's clothes).
  if (outcome.applyUpdate) {
    const applied = await applyUpdateInPlace(outcome.applyUpdate)
    if (!applied.ok) {
      console.error(t('update.applyFailedAt', {step: applied.step, reason: applied.reason}))
      const manual = updateCommand(outcome.applyUpdate.method, outcome.applyUpdate.version)
      if (manual) {
        const [first, ...rest] = manual.split('\n')
        console.error(t('update.command', {command: first}))
        for (const line of rest) console.error(line)
      }
      process.exit(1)
    }
    console.log(t('update.applyRestarting', {version: applied.version}))
    const relaunchArgs = process.argv.slice(2).filter(arg => !args.urls.includes(arg))
    if (!relaunchSelf(relaunchArgs)) console.log(t('update.restart'))
    process.exit(0)
  }
  // T5: a run with failures or a cancel exits non-zero so scripts can react,
  // mirroring the scriptable path (REQ-par-019/020)
  process.exit(outcome.errors?.length || outcome.cancelled ? 1 : 0)
}
