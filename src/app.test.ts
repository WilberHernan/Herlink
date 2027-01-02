import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import {
  filepathWindow,
  nextDoneScroll,
  applyItemState,
  createCachedInit,
  InitCancelled,
  dedupeUrls,
  doneSummary,
  downloadMeta,
  itemStateTransition,
  HINTS,
  logoIsCompact,
  pickerOptions,
  pickerWheelStep,
  resolveInitialOutDir,
  restoreAfterRejectedSubmit,
  searchKeyAction,
  searchQueryReady,
  SEARCH_DEBOUNCE_MS,
  SEARCH_INPUT_LIMIT,
  nextSearchCursor,
  searchWindow,
  screenAfterPickerCancel,
  exitAction,
  finishScreen,
  runFinishedNotice,
  RUN_FINISH_BELL,
  failureRecordAction,
  screenAfterPickerClose,
  splitSubmittedUrls,
  stageLabel,
  statusLabel,
  storedToQueueItem,
  queueItemToStored,
  pausedItemIds,
  restoredQueueItems,
  pauseAction,
  runStartNetworkState,
  usesCompactHeader,
  type ItemState,
} from './app.js'
import {setActiveLocale} from './lib/i18n.js'
import type {DoneInfo, ItemStateStatus} from './lib/queue.js'
import {matchCommands} from './lib/commands.js'
import type {DownloadProgress, VideoInfo} from './lib/ytdlp.js'
import {formatBytes, formatSpeed} from './lib/format.js'

test('-o outDir override wins over the default Downloads dir', () => {
  assert.equal(resolveInitialOutDir('/sdcard/Videos', '/home/user'), '/sdcard/Videos')
})

test('without -o the initial outDir is ~/Downloads', () => {
  assert.equal(resolveInitialOutDir(undefined, '/home/user'), path.join('/home/user', 'Downloads'))
})

test('App with initialUrls opens the downloads screen showing init progress (REQ-par-001)', async () => {
  const previousForceColor = process.env.FORCE_COLOR
  const previousNoColor = process.env.NO_COLOR
  process.env.FORCE_COLOR = '3'
  delete process.env.NO_COLOR

  try {
    // Import after forcing truecolor so Chalk's color support is deterministic.
    const [{default: React}, {renderToString}, {App}] = await Promise.all([
      import('react'),
      import('ink'),
      import('./app.js'),
    ])

    const output = renderToString(
      React.createElement(App, {
        initialUrls: ['https://example.com/v'],
        onOutcome: () => {},
      }),
    )
    // REQ-par-001: the downloads screen is visible while init runs, showing
    // the pulse loader (no init-status text — startup is quiet)
    assert.match(output, /\u25cf/, 'the downloads screen shows the pulse loader while init starts')
    // the way back is always offered, but honest: while the link is still being
    // probed there is no download to send anywhere, so it says "volver".
    // "continuar" only appears once something is actually downloading.
    assert.match(output, /↵ volver/, 'the downloads screen must offer the way back to the input')
  } finally {
    if (previousForceColor === undefined) delete process.env.FORCE_COLOR
    else process.env.FORCE_COLOR = previousForceColor
    if (previousNoColor === undefined) delete process.env.NO_COLOR
    else process.env.NO_COLOR = previousNoColor
  }
})

// ── T4a: submit input splitting (REQ-par-001) ───────────────────────────────

test('splitSubmittedUrls: a single url passes through', () => {
  assert.deepEqual(splitSubmittedUrls('https://example.com/v1'), ['https://example.com/v1'])
})

test('splitSubmittedUrls: whitespace-separated urls all submit (one paste, many links)', () => {
  assert.deepEqual(
    splitSubmittedUrls('https://example.com/v1  https://example.com/v2\thttps://example.com/v3'),
    ['https://example.com/v1', 'https://example.com/v2', 'https://example.com/v3'],
  )
})

test('splitSubmittedUrls: non-url tokens are filtered out', () => {
  assert.deepEqual(splitSubmittedUrls('hola https://example.com/v1 chau'), ['https://example.com/v1'])
})

test('splitSubmittedUrls: empty and whitespace-only values yield no urls', () => {
  assert.deepEqual(splitSubmittedUrls(''), [])
  assert.deepEqual(splitSubmittedUrls('   \n\t  '), [])
})

test('restoreAfterRejectedSubmit: an empty field is restored with the rejected value', () => {
  assert.equal(restoreAfterRejectedSubmit('', 'https://example.com/v1'), 'https://example.com/v1')
})

test('restoreAfterRejectedSubmit: fresh typing in the field is never clobbered', () => {
  assert.equal(
    restoreAfterRejectedSubmit('https://example.com/v2', 'https://example.com/v1'),
    'https://example.com/v2',
  )
})

test('restoreAfterRejectedSubmit: a whitespace-only field is restored too', () => {
  assert.equal(restoreAfterRejectedSubmit('  ', 'https://example.com/v1'), 'https://example.com/v1')
})

// ── T4a: doneSummary (REQ-par-015/016) ──────────────────────────────────────

const doneInfo = (over: Partial<DoneInfo> = {}): DoneInfo => ({
  filepaths: [],
  errors: [],
  cancelled: false,
  aborted: false,
  ...over,
})

test('doneSummary: an exact-repeat error collapses to one line (7.5)', () => {
  const summary = doneSummary(
    doneInfo({errors: ['boom 403 — https://example.com/v', 'boom 403 — https://example.com/v', 'otro error']}),
  )
  assert.deepEqual(summary.errors, ['boom 403 — https://example.com/v', 'otro error'])
})

test('doneSummary: 1 file → "✓ Descargado" + "Tu archivo está en:" (REQ-par-015)', () => {
  assert.deepEqual(doneSummary(doneInfo({filepaths: ['/home/user/Downloads/a.mp4']})), {
    heading: '✓ Descargado',
    sub: 'Tu archivo está en:',
    errors: [],
  })
})

test('doneSummary: N files → "✓ Descargados {N} archivos" + "Están en:" (REQ-par-015)', () => {
  assert.deepEqual(doneSummary(doneInfo({filepaths: ['/a.mp4', '/b.mp4', '/c.mp4']})), {
    heading: '✓ Descargados 3 archivos',
    sub: 'Están en:',
    errors: [],
  })
})

test('doneSummary: cancelled with files → "✗ Cancelado" + "Se guardaron los archivos ya descargados:" (REQ-par-015)', () => {
  assert.deepEqual(doneSummary(doneInfo({filepaths: ['/a.mp4'], cancelled: true})), {
    heading: '✗ Cancelado',
    sub: 'Se guardaron los archivos ya descargados:',
    errors: [],
  })
})

test('doneSummary: cancelled with none → "✗ Cancelado" + "No se descargó ningún archivo" (REQ-par-015)', () => {
  assert.deepEqual(doneSummary(doneInfo({cancelled: true})), {
    heading: '✗ Cancelado',
    sub: 'No se descargó ningún archivo',
    errors: [],
  })
})

test('doneSummary: every failed item error listed, not only errors[0] (REQ-par-016)', () => {
  const summary = doneSummary(doneInfo({filepaths: ['/a.mp4'], errors: ['boom 1', 'boom 2']}))
  assert.equal(summary.heading, '✗ Descarga parcial')
  assert.deepEqual(summary.errors, ['boom 1', 'boom 2'])
})

test('doneSummary: pure failure (errors, no files) → ✗ No se pudo descargar, never ✓ Descargado (H1)', () => {
  const summary = doneSummary(doneInfo({errors: ['Unsupported URL: https://example.com/v']}))
  assert.equal(summary.heading, '✗ No se pudo descargar')
  assert.equal(summary.sub, 'No se descargó ningún archivo:')
  assert.deepEqual(summary.errors, ['Unsupported URL: https://example.com/v'])
  assert.ok(!summary.heading.includes('✓'), 'heading must not claim success when there are errors')
})

test('doneSummary: success requires zero errors — ✓ Descargado only when nothing failed', () => {
  assert.equal(doneSummary(doneInfo({filepaths: ['/a.mp4'], errors: []})).heading, '✓ Descargado')
  assert.equal(doneSummary(doneInfo({filepaths: ['/a.mp4'], errors: []})).sub, 'Tu archivo está en:')
})

test('doneSummary: returned errors array is a copy — caller mutation cannot leak in', () => {
  const info = doneInfo({errors: ['boom']})
  const summary = doneSummary(info)
  info.errors.push('late boom')
  assert.deepEqual(summary.errors, ['boom'])
})

// ── T4a: itemStateTransition (REQ-par-006, D5) ──────────────────────────────

const itemState = (status: ItemStateStatus, over: Partial<ItemState> = {}): ItemState => ({
  status,
  url: 'https://example.com/v',
  ...over,
})

const progress: DownloadProgress = {
  downloadedBytes: 10,
  totalBytes: 100,
  speed: 1000,
  eta: 5,
  part: 0,
  totalParts: 1,
}

test('itemStateTransition: full pipeline probing → picking → downloading → processing → refreshing → done (REQ-par-006)', () => {
  let s = itemStateTransition(itemState('queued'), 'probing')
  assert.equal(s.status, 'probing')
  s = itemStateTransition(s, 'picking')
  assert.equal(s.status, 'picking')
  s = itemStateTransition(s, 'downloading')
  assert.equal(s.status, 'downloading')
  s = itemStateTransition(s, 'processing')
  assert.equal(s.status, 'processing')
  s = itemStateTransition(s, 'refreshing')
  assert.equal(s.status, 'refreshing')
  s = itemStateTransition(s, 'downloading')
  assert.equal(s.status, 'downloading')
  s = itemStateTransition(s, 'done')
  assert.equal(s.status, 'done')
  assert.equal(s.url, 'https://example.com/v', 'url must survive every transition')
})

test('itemStateTransition: a restored choice skips the picker (probing → downloading)', () => {
  // A restored queue item carries its choice, so queue.ts goes from probing
  // straight to the download. The missing edge crashed the app on `p`.
  const s = itemStateTransition(itemState('probing'), 'downloading')
  assert.equal(s.status, 'downloading')
})

test('itemStateTransition: "queued" event on a fresh queued row is idempotent (row creation)', () => {
  assert.equal(itemStateTransition(itemState('queued'), 'queued').status, 'queued')
})

test('itemStateTransition: progress event updates progress, keeps status and url', () => {
  const s = itemStateTransition(itemState('downloading'), {type: 'progress', progress})
  assert.equal(s.status, 'downloading')
  assert.equal(s.url, 'https://example.com/v')
  assert.equal(s.progress, progress)
})

test('itemStateTransition: error event flips status to error', () => {
  assert.equal(itemStateTransition(itemState('downloading'), 'error').status, 'error')
})

test('itemStateTransition: picker cancel resolves the item as done (picking → done)', () => {
  assert.equal(itemStateTransition(itemState('picking'), 'done').status, 'done')
})

test('itemStateTransition: invalid transition throws (done → downloading)', () => {
  assert.throws(() => itemStateTransition(itemState('done'), 'downloading'), /invalid itemStateTransition/)
})

test('failureRecordAction: cancel forgets, error records, success clears', () => {
  assert.equal(failureRecordAction('cancelled'), 'forget')
  assert.equal(failureRecordAction('error'), 'record')
  assert.equal(failureRecordAction('done'), 'clear')
  assert.equal(failureRecordAction('downloading'), undefined)
})

test('itemStateTransition: queued → cancelled is valid (ESC with queued items, C7)', () => {
  assert.equal(itemStateTransition(itemState('queued'), 'cancelled').status, 'cancelled')
})

test('itemStateTransition: invalid transition throws (queued → downloading)', () => {
  assert.throws(() => itemStateTransition(itemState('queued'), 'downloading'), /invalid itemStateTransition/)
})

test('itemStateTransition: progress while queued throws', () => {
  assert.throws(
    () => itemStateTransition(itemState('queued'), {type: 'progress', progress}),
    /progress event in status queued/,
  )
})

test('itemStateTransition: retry lands refreshing → processing straight into the merge (runItem retry path)', () => {
  assert.equal(itemStateTransition(itemState('refreshing'), 'processing').status, 'processing')
})

test('itemStateTransition: refreshing → audio-fallback is valid (DRM-blocked retry falls back to audio)', () => {
  assert.equal(itemStateTransition(itemState('refreshing'), 'audio-fallback').status, 'audio-fallback')
})

test('itemStateTransition: audio-fallback → processing and audio-fallback → done are valid', () => {
  assert.equal(itemStateTransition(itemState('audio-fallback'), 'processing').status, 'processing')
  assert.equal(itemStateTransition(itemState('audio-fallback'), 'done').status, 'done')
})

test('itemStateTransition: downloading → audio-fallback is the first-failure DRM edge (MED-3)', () => {
  // MED-3 falls back on the first 403 without a refresh announce, so this
  // edge exists even though refreshing → audio-fallback is the usual road
  assert.equal(itemStateTransition(itemState('downloading'), 'audio-fallback').status, 'audio-fallback')
})

test('itemStateTransition: multi-entry playlist keeps processing → processing between ffmpeg merges', () => {
  assert.equal(itemStateTransition(itemState('processing'), 'processing').status, 'processing')
})

test('itemStateTransition: cancel resolves the running states to a terminal cancelled (not error)', () => {
  assert.equal(itemStateTransition(itemState('downloading'), 'cancelled').status, 'cancelled')
  assert.equal(itemStateTransition(itemState('picking'), 'cancelled').status, 'cancelled')
  assert.equal(itemStateTransition(itemState('probing'), 'cancelled').status, 'cancelled')
  assert.throws(() => itemStateTransition(itemState('cancelled'), 'done'), /invalid itemStateTransition/)
})

test('screenAfterPickerClose: resolving the last open picker returns to the run (REQ-par-005)', () => {
  assert.equal(screenAfterPickerClose(0, 'picker'), 'downloads')
})

test('itemStateTransition: a second retry may announce itself again', () => {
  // onRetry fires once per attempt and the default budget is three attempts;
  // a failed download that retried twice used to throw here and take the app
  // down with it
  const first = itemStateTransition(itemState('downloading'), 'refreshing')
  const second = itemStateTransition(first, 'refreshing')
  assert.equal(second.status, 'refreshing')
})

test('finishScreen: an abort before the first byte goes home, without a summary', () => {
  const aborted = {cancelled: true, aborted: true, filepaths: [] as string[]}
  assert.equal(finishScreen(aborted, {background: false, stayOnInput: false}), 'input')
  assert.equal(finishScreen(aborted, {background: true, stayOnInput: false}), 'input')
  // one file already on disk: the summary is worth reading
  assert.equal(finishScreen({...aborted, filepaths: ['/x.mp4']}, {background: false, stayOnInput: false}), 'done')
  // a cancel that was not an abort (picker-cancel) still reports what it kept
  assert.equal(finishScreen({cancelled: true, aborted: false, filepaths: []}, {background: false, stayOnInput: false}), 'done')
})

test('finishScreen: a background run never takes the screen back', () => {
  const ok = {cancelled: false, aborted: false, filepaths: ['/x.mp4']}
  assert.equal(finishScreen(ok, {background: true, stayOnInput: false}), 'keep')
  assert.equal(finishScreen(ok, {background: false, stayOnInput: true}), 'keep')
  assert.equal(finishScreen(ok, {background: false, stayOnInput: false}), 'done')
})

test('runFinishedNotice: a background finish reports files, partials, and silence (9.5)', () => {
  assert.equal(
    runFinishedNotice({cancelled: false, filepaths: ['/a.mp4']}),
    '✓ Descarga terminada — 1 archivo(s) en tu carpeta.',
  )
  assert.equal(
    runFinishedNotice({cancelled: false, filepaths: ['/a.mp4', '/b.mp4'], errors: ['boom']}),
    'Descarga terminada con errores — 2 archivo(s), 1 error(es).',
  )
  // nothing landed and nothing failed: a clean abort before the first byte
  // is silence by design, never a "finished" ping for nothing
  assert.equal(runFinishedNotice({cancelled: true, filepaths: []}), undefined)
  assert.equal(runFinishedNotice({cancelled: false, filepaths: [], errors: ['x']}), 'Descarga terminada con errores — 0 archivo(s), 1 error(es).')
  assert.equal(RUN_FINISH_BELL, '\x07', 'one BEL byte, the terminal ping')
})

test('pickerOptions: a broken ffmpeg warns but never removes resolutions', () => {
  // Regression: filtering by ffmpeg availability emptied the picker down to
  // "Audio" only for every video on a machine whose ffmpeg exits non-zero —
  // the user lost resolution choice entirely. A warning is the whole contract.
  const dashOnly: VideoInfo = {
    title: 'dash',
    formats: [{format_id: '137', vcodec: 'avc1', acodec: 'none', height: 1080, ext: 'mp4'}],
  }
  const broken = pickerOptions(dashOnly, {available: false})
  assert.equal(broken.ffmpegBroken, true)
  assert.deepEqual(
    broken.choices.map(choice => choice.label.split(' · ')[0]),
    ['1080p', 'Audio'],
    'the 1080p stream is still offered, and the audio choice is still last',
  )
  const working = pickerOptions(dashOnly, {available: true})
  assert.equal(working.ffmpegBroken, false)
  assert.deepEqual(
    working.choices.map(choice => choice.label),
    broken.choices.map(choice => choice.label),
    'ffmpeg presence changes the warning, not the list',
  )
})

test('screenAfterPickerClose: a pick answered from home returns home', () => {
  // the run was left in the background on purpose; closing its picker is not a
  // reason to reopen the progress screen the user walked away from
  assert.equal(screenAfterPickerClose(0, 'picker', 'input'), 'input')
  assert.equal(screenAfterPickerClose(1, 'picker', 'input'), 'picker')
})

test('exitAction: ^c asks once while jobs are in flight', () => {
  assert.equal(exitAction(false, 0), 'exit', 'nothing running: quit on the first press')
  assert.equal(exitAction(false, 2), 'arm', 'two jobs running: ask')
  assert.equal(exitAction(true, 2), 'exit', 'the second press is the answer')
  assert.equal(exitAction(true, 0), 'exit')
})

test('screenAfterPickerClose: a sibling picker stays open — screen keeps the picker', () => {
  assert.equal(screenAfterPickerClose(2, 'picker'), 'picker')
})

test('screenAfterPickerClose: only the picker screen is affected', () => {
  assert.equal(screenAfterPickerClose(0, 'input'), 'input')
  assert.equal(screenAfterPickerClose(0, 'done'), 'done')
})

test('screenAfterPickerCancel: ESC-cancelling the LAST picker returns to the START (input), not the run/done (no stale Descargado)', () => {
  assert.equal(screenAfterPickerCancel(0), 'input')
})

test('screenAfterPickerCancel: a sibling picker still open — ESC keeps the picker', () => {
  assert.equal(screenAfterPickerCancel(2), 'picker')
  assert.equal(screenAfterPickerCancel(1), 'picker')
})

// ── T4a: picker wheel direction (linear scroll feature) ─────────────────────

test('pickerWheelStep: wheel-up moves toward choice 0 (−1), wheel-down toward the end (+1)', () => {
  assert.equal(pickerWheelStep('wheel-up'), -1)
  assert.equal(pickerWheelStep('wheel-down'), 1)
})

test('pickerWheelStep: a click moves nothing — clicks use the text hit-testing path', () => {
  assert.equal(pickerWheelStep('click'), 0)
})

// ── pickerOptions (REQ-018): playlist shows ONLY the 3 playlist options ──────

test('pickerOptions: a playlist shows ONLY the playlist options, hiding single-video choices (REQ-018)', () => {
  const {choices, playlists} = pickerOptions({title: 'pl', playlist_id: 'PL123', playlist_count: 5})
  assert.equal(choices.length, 0, 'single-video choices (Actual · MAX (1), Audio · mp3) must be hidden')
  assert.equal(playlists.length, 4, 'the three download options plus the 9.2 entry-picker lead-in')
  assert.ok(playlists.every(p => p.playlist === true), 'every playlist option carries the playlist flag')
  assert.deepEqual(
    playlists.map(p => p.label),
    ['Lista · MAX (5)', 'Lista · 360p (5)', 'Lista · AUDIO (5)', 'Elegir videos (5)'],
  )
})

test('pickerOptions: a plain video shows the single-video choices and no playlist options', () => {
  const {choices, playlists} = pickerOptions({title: 'v', formats: [], duration: 0})
  assert.ok(choices.length > 0, 'single-video choices are shown for a plain video')
  assert.equal(playlists.length, 0, 'no playlist options for a plain video')
})

// ── the downloads rows belong to one run only ───────────────────────────────

test('applyItemState: a superseded run cannot create or overwrite a row', () => {
  // the bug this pins: item ids restart at item-0 for every queue, so the
  // dying run's late "cancelado" landed on the next run's first row
  const before = new Map<string, ItemState>([
    ['item-0', {status: 'downloading', url: 'https://a.example/v'}],
  ])
  let stole = 0
  const stale = applyItemState(
    before,
    {itemId: 'item-0', status: 'cancelled'},
    {current: false, takeUrl: () => (stole++, 'https://a.example/v')},
  )
  assert.equal(stale, before, 'the map must come back untouched')
  assert.equal(stale.get('item-0')?.status, 'downloading', 'the live row keeps its status')
  assert.equal(stole, 0, 'a dead run must not steal the next run\'s URL')

  // and it cannot invent a row for an id it no longer owns
  const invented = applyItemState(new Map(), {itemId: 'item-3', status: 'cancelled'}, {current: false})
  assert.equal(invented.size, 0)
})

test('applyItemState: the owning run still creates rows and advances them', () => {
  const urls = ['https://a.example/v']
  const first = applyItemState(new Map(), {itemId: 'item-0', status: 'queued'}, {
    current: true,
    takeUrl: () => urls.shift(),
  })
  assert.deepEqual(first.get('item-0'), {status: 'queued', url: 'https://a.example/v'})

  const second = applyItemState(first, {itemId: 'item-0', status: 'probing'}, {current: true})
  assert.equal(second.get('item-0')?.status, 'probing')
  assert.equal(second.get('item-0')?.url, 'https://a.example/v', 'the url survives the transition')
})

// ── T4a: createCachedInit (REQ-par-021, D9) ─────────────────────────────────

test('createCachedInit: two get() calls share one promise — run executes once (REQ-par-021)', async () => {
  let runs = 0
  const init = createCachedInit(async () => {
    runs++
    return 'ready'
  })
  const first = init.get()
  const second = init.get()
  assert.equal(first, second, 'a second caller mid-init must await the same pending promise')
  assert.equal(runs, 1)
  assert.equal(await first, 'ready')
})

test('createCachedInit: resolved value is cached — later get() does not re-run', async () => {
  let runs = 0
  const init = createCachedInit(async () => {
    runs++
    return `run-${runs}`
  })
  assert.equal(await init.get(), 'run-1')
  assert.equal(await init.get(), 'run-1')
  assert.equal(runs, 1)
})

test('createCachedInit: cancel() after a finished init changes nothing', async () => {
  // the regression this pins: the caller owned the AbortController and aborted
  // it on every ESC. Init had already resolved and was cached, so the factory
  // never ran again to hand out a fresh signal — and the stale aborted
  // controller made every later submit look cancelled. A finished init must be
  // uncancellable and must stay cached.
  let runs = 0
  const init = createCachedInit(async () => {
    runs++
    return 'ready'
  })
  assert.equal(await init.get(), 'ready')
  init.cancel()
  const afterCancel = await init.get()
  assert.equal(afterCancel, 'ready', 'a settled init is still usable after a stale cancel')
  assert.equal(runs, 1, 'the cached value must be served, not re-initialised')
})

test('createCachedInit: cancel() aborts only an attempt still in flight', async () => {
  let runs = 0
  const init = createCachedInit<string>(async signal => {
    runs++
    if (runs === 1) {
      return new Promise<string>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new InitCancelled()))
      })
    }
    return 'recovered'
  })
  const pending = init.get()
  init.cancel()
  await assert.rejects(pending, InitCancelled)
  // the aborted attempt is not cached: the next submit starts a fresh one
  assert.equal(await init.get(), 'recovered')
  assert.equal(runs, 2)
})

test('createCachedInit: cancel() with no attempt in flight is a no-op', () => {
  const init = createCachedInit(async () => 'ready')
  init.cancel()
  assert.doesNotThrow(() => init.cancel())
})

test('createCachedInit: rejection does not poison the cache — next get() retries fresh (REQ-par-021 s2)', async () => {
  let runs = 0
  const init = createCachedInit(async () => {
    runs++
    if (runs === 1) throw new Error('init failed')
    return 'recovered'
  })
  await assert.rejects(init.get(), /init failed/)
  assert.equal(await init.get(), 'recovered')
  assert.equal(runs, 2)
})

test('createCachedInit: two callers mid-failed-init surface the same root error', async () => {
  const init = createCachedInit(async () => {
    throw new Error('same root')
  })
  const a = init.get()
  const b = init.get()
  assert.equal(a, b)
  await assert.rejects(a, /same root/)
  await assert.rejects(b, /same root/)
})

test('createCachedInit: explicit reset() forces a fresh run on next get()', async () => {
  let runs = 0
  const init = createCachedInit(async () => {
    runs++
    return 'x'
  })
  await init.get()
  init.reset()
  await init.get()
  assert.equal(runs, 2)
})

test('dedupeUrls: the same value can never enqueue twice, order preserved (B5)', () => {
  assert.deepEqual(dedupeUrls(['https://a.example/v', 'https://b.example/v', 'https://a.example/v']), [
    'https://a.example/v',
    'https://b.example/v',
  ])
})

test('dedupeUrls: whitespace is normalized and empty values are dropped (B5)', () => {
  assert.deepEqual(dedupeUrls(['  https://a.example/v ', 'https://a.example/v', '   ', '']), [
    'https://a.example/v',
  ])
  assert.deepEqual(dedupeUrls([]), [])
})

test('filepathWindow: a short terminal keeps the floor of 5 rows and reports its range (B6, 7.2)', () => {
  const filepaths = Array.from({length: 40}, (_, i) => `/tmp/Downloads/file-${i}.mp4`)
  const win = filepathWindow(filepaths, 24)
  assert.equal(win.visible, 5, 'a 24-row terminal must never show fewer than 5 filepaths')
  assert.equal(win.shown.length, 5)
  assert.equal(win.start, 0)
  assert.equal(win.end, 5)
  assert.equal(win.total, 40)
})

test('filepathWindow: a tall terminal shows up to termRows - 34 entries (B6, 7.2)', () => {
  const filepaths = Array.from({length: 40}, (_, i) => `/tmp/Downloads/file-${i}.mp4`)
  const win = filepathWindow(filepaths, 60)
  assert.equal(win.visible, 26, 'a 60-row terminal fits 60 - 34 = 26 filepaths')
  assert.equal(win.shown.length, 26)
  assert.equal(win.end, 26)
})

test('filepathWindow: an offset moves the window and clamps past the end (7.2)', () => {
  const filepaths = Array.from({length: 40}, (_, i) => `/tmp/Downloads/file-${i}.mp4`)
  const mid = filepathWindow(filepaths, 24, 10)
  assert.equal(mid.start, 10)
  assert.equal(mid.shown[0], '/tmp/Downloads/file-10.mp4')
  assert.equal(mid.end, 15)
  const past = filepathWindow(filepaths, 24, 999)
  assert.equal(past.start, 35, 'a stale offset must clamp to the last full window, never past the end')
  assert.equal(past.end, 40)
  assert.equal(past.shown.at(-1), '/tmp/Downloads/file-39.mp4')
})

test('filepathWindow: short lists stay untouched and the empty list is safe (7.2)', () => {
  const win = filepathWindow(['/tmp/Downloads/one.mp4'], 24, 3)
  assert.deepEqual(win.shown, ['/tmp/Downloads/one.mp4'])
  assert.equal(win.start, 0)
  const empty = filepathWindow([], 24)
  assert.deepEqual(empty.shown, [])
  assert.equal(empty.total, 0)
  assert.equal(empty.end, 0)
})

test('nextDoneScroll: steps clamp at both ends of the list (7.2)', () => {
  assert.equal(nextDoneScroll(0, -1, 40, 5), 0, 'up at the top stays at the top')
  assert.equal(nextDoneScroll(0, 1, 40, 5), 1)
  assert.equal(nextDoneScroll(0, 5, 40, 5), 5, 'a page step moves one window')
  assert.equal(nextDoneScroll(34, 5, 40, 5), 35, 'a page step clamps to the last window')
  assert.equal(nextDoneScroll(35, 1, 40, 5), 35, 'down at the bottom stays at the bottom')
  assert.equal(nextDoneScroll(0, 40, 40, 5), 35)
  assert.equal(nextDoneScroll(3, -1, 3, 5), 0, 'a list that fits never scrolls')
})

test('REQ-042: the rendered input hint calls ↵ descargar and offers no theme key', async () => {
  const previousForceColor = process.env.FORCE_COLOR
  const previousNoColor = process.env.NO_COLOR
  process.env.FORCE_COLOR = '3'
  delete process.env.NO_COLOR
  try {
    const [{default: React}, {renderToString}, {App}] = await Promise.all([
      import('react'),
      import('ink'),
      import('./app.js'),
    ])

    // The input screen is the one state reachable without spawning anything:
    // initialUrls opens the downloads screen, so this also pins that the input
    // hint is what a first-run user actually sees.
    const output = renderToString(
      React.createElement(App, {
        initialUrls: [],
        onOutcome: () => {},
      }),
    )
    const flat = output.replace(/\[[0-9;]*m/g, '')

    // REQ-042: "bajar" is dated slang; the user thinks in "descargar"
    assert.match(flat, /↵ descargar/, `the input hint must say descargar, got ${flat}`)
    assert.equal(flat.includes('bajar'), false, `no "bajar" may survive, got ${flat}`)

    // The theme moved to the /tema palette command: the footer must not
    // advertise a key that no longer exists.
    assert.equal(flat.includes('^t'), false, `the theme shortcut is gone, got ${flat}`)
    assert.equal(flat.includes('tema:'), false, `the footer must not show a theme key, got ${flat}`)
  } finally {
    if (previousForceColor === undefined) delete process.env.FORCE_COLOR
    else process.env.FORCE_COLOR = previousForceColor
    if (previousNoColor === undefined) delete process.env.NO_COLOR
    else process.env.NO_COLOR = previousNoColor
  }
})

test('REQ-042: the picker hint lists only the arrows, and no advertised 1-9 range', () => {
  const picker = HINTS.picker
  const keys = picker.map(([key]) => key)

  // The arrows alone. jk moves the cursor identically, and printing both made a
  // two-key alias look like the primary control.
  assert.ok(keys.includes('↑↓'), `the arrows must be advertised, got ${JSON.stringify(picker)}`)
  assert.equal(
    picker.some(([key]) => key.includes('jk')),
    false,
    `jk must not be advertised, got ${JSON.stringify(picker)}`,
  )

  // REQ-042: 1-9 is mapped onto the VISIBLE window, so the range also lies
  // whenever fewer than nine rows exist. The digits keep working; they are
  // simply not announced, because a user who tries one finds out at once.
  assert.equal(
    picker.some(([key]) => /\d/.test(key)),
    false,
    `no digit range may be advertised, got ${JSON.stringify(picker)}`,
  )

  // "bajar" is dated slang; the whole app now says descargar
  assert.equal(
    picker.some(([, label]) => label.includes('bajar')),
    false,
    `no "bajar" may survive, got ${JSON.stringify(picker)}`,
  )
  assert.deepEqual(picker, [
    ['↑↓', 'elegir'],
    ['↵', 'descargar'],
    ['esc', 'cancelar'],
    ['^c', 'salir'],
    ['?', 'atajos'],
  ])
})

test('the theme moved from ^t to the /tema palette command', () => {
  for (const [screen, hints] of Object.entries(HINTS)) {
    assert.equal(
      hints.some(([key]) => key === '^t'),
      false,
      `${screen} must not carry ^t`,
    )
  }
  const theme = matchCommands('/').find(command => command.name === '/tema')
  assert.ok(theme, 'the palette must offer /tema')
  assert.equal(theme.menu, 'theme', 'the command opens the theme chooser in place')
  assert.deepEqual(
    matchCommands('/t').map(command => command.name),
    ['/tema'],
  )
})

test('REQ-043: x is gone from the downloads hint, esc still cancels the run', () => {
  // REQ-043: x never made it into real use, and Esc already owns cancellation
  // everywhere. The per-item path is removed outright rather than left as an
  // undocumented escape hatch, so the hint must not mention it either.
  const downloads = HINTS.downloads
  assert.equal(
    downloads.some(([key]) => key === 'x'),
    false,
    `x must not be advertised, got ${JSON.stringify(downloads)}`,
  )
  assert.equal(
    downloads.some(([, label]) => label.includes('viejo')),
    false,
    `no per-item cancel label may survive, got ${JSON.stringify(downloads)}`,
  )
  // esc is the only cancel now, so it has to be the one on screen — and it
  // says plain "cancelar": the batch word ("cancelar todo") is added by the
  // footer only when a run really has more than one item to cancel, because
  // promising "all" over a single link is not true.
  assert.ok(
    downloads.some(([key, label]) => key === 'esc' && label === 'cancelar'),
    `esc must offer the cancel, got ${JSON.stringify(downloads)}`,
  )
  assert.ok(downloads.some(([key]) => key === '?'), `? help advertises on downloads, got ${JSON.stringify(downloads)}`)
  assert.deepEqual(downloads, [
    ['↵', 'continuar'],
    ['p', 'pausar'],
    ['esc', 'cancelar'],
    ['^c', 'salir'],
    ['?', 'atajos'],
  ])
})

test('REQ-045: the progress line carries no invisible width, so it centres truly', () => {
  // REQ-045: this line is centered under the bar, so any invisible trailing
  // column moves the visible text off-centre by that many columns.
  const progress = (o: Partial<DownloadProgress>) => ({downloadedBytes: 0, totalBytes: 0, ...o}) as DownloadProgress
  const cases: [string, DownloadProgress][] = [
    // the state every download starts in, before a speed or an ETA exists
    ['nothing yet', progress({downloadedBytes: 5_000_000, totalBytes: 10_000_000, speed: 0, eta: 0})],
    ['speed only', progress({downloadedBytes: 5_000_000, totalBytes: 10_000_000, speed: 900_000, eta: 0})],
    ['eta only', progress({downloadedBytes: 5_000_000, totalBytes: 10_000_000, speed: 0, eta: 30})],
    ['both', progress({downloadedBytes: 5_000_000, totalBytes: 10_000_000, speed: 1_500_000, eta: 12})],
    ['unknown total', progress({downloadedBytes: 900, totalBytes: 0, speed: 20_000, eta: 1})],
    ['multi part', progress({downloadedBytes: 1, totalBytes: 2, speed: 5, eta: 9, part: 1, totalParts: 2})],
  ]
  for (const [name, prog] of cases) {
    const line = downloadMeta(prog)
    assert.equal(line, line.trimEnd(), `${name}: the line must not end in spaces, got ${JSON.stringify(line)}`)
    assert.equal(
      /\s·\s*$/.test(line),
      false,
      `${name}: a separator must never be the last thing on the line, got ${JSON.stringify(line)}`,
    )
    // no empty slot between two separators either — the old build rendered
    // "4.8 MB de 9.5 MB  ·              ·              "
    assert.equal(/\s·\s+·/.test(line), false, `${name}: no dangling separator, got ${JSON.stringify(line)}`)
  }
})

test('REQ-045: the separators hold their columns while speed and ETA tick in', () => {
  // Interior slots stay a fixed width so the line does not re-flow as values
  // change; the last slot is never padded, which is what keeps the centering.
  const at = (speed: number, eta: number) => {
    const line = downloadMeta({
      downloadedBytes: 5_000_000,
      totalBytes: 10_000_000,
      speed,
      eta,
    } as DownloadProgress)
    return line.indexOf('·')
  }
  const slow = at(20_000, 900)
  const fast = at(9_000_000, 5)
  assert.equal(slow, fast, `the separator must not move as values change, ${slow} vs ${fast}`)
})

test('REQ-052: the line is bytes and speed, and nothing else', () => {
  const line = downloadMeta({
    downloadedBytes: 7_000_000,
    totalBytes: 7_000_000,
    speed: 853_000,
    part: 0,
    totalParts: 2,
  } as DownloadProgress)
  // "parte 1/2" was yt-dlp's internal shape; REQ-051 replaced it with a
  // percentage, and that was redundant too — the bar directly above this line
  // already draws the percentage, so the text was saying it twice
  assert.equal(line, '6.7 MB de 6.7 MB  ·  833 KB/s', `got ${JSON.stringify(line)}`)
  assert.equal(line.includes('%'), false, `no percentage, got ${JSON.stringify(line)}`)
  assert.equal(line.includes('parte'), false, `no part label, got ${JSON.stringify(line)}`)
  // with nothing known there is only the byte count, and no dangling separator
  const bare = downloadMeta({downloadedBytes: 0, totalBytes: 7_000_000, speed: 0, eta: 0} as DownloadProgress)
  assert.equal(bare, '0 B de 6.7 MB', `got ${JSON.stringify(bare)}`)
})

test('REQ-053: the speed is the only variable segment, so the line is always one shape', () => {
  // The ETA left because it flickered: yt-dlp reports %(progress.eta)s as NA on
  // the ticks it cannot compute, and a segment vanishing changed the width of a
  // centred line, so the row jumped sideways on alternate ticks. The value is
  // latched in the progress parser now, and the ETA is not shown at all.
  // the strings come from the app's own formatter, not hand-computed MB
  const full = downloadMeta({downloadedBytes: 11_000_000, totalBytes: 12_000_000, speed: 3_100_000, eta: 1} as DownloadProgress)
  assert.equal(
    full,
    `${formatBytes(11_000_000)} de ${formatBytes(12_000_000)}  ·  ${formatSpeed(3_100_000)}`,
    `an ETA must not reappear, got ${JSON.stringify(full)}`,
  )
  // the same two shapes every tick, so the row never changes width
  const shapes = new Set(
    [0, 9_600_000, 11_000_000, 12_000_000].map(bytes =>
      downloadMeta({downloadedBytes: bytes, totalBytes: 12_000_000, speed: 3_100_000, eta: bytes % 2} as DownloadProgress).split('  ·  ').length,
    ),
  )
  assert.deepEqual([...shapes], [2], `every tick must render the same segment count, got ${JSON.stringify([...shapes])}`)
  // and with no speed reported yet, just the byte count
  const bare = downloadMeta({downloadedBytes: 0, totalBytes: 7_000_000, speed: undefined, eta: 5} as DownloadProgress)
  assert.equal(bare, `0 B de ${formatBytes(7_000_000)}`, `got ${JSON.stringify(bare)}`)
})

test('REQ-050: a download that has not moved yet does not render a hole', () => {
  // formatBytes(0) is '' on purpose, for the progress cell. Here the total is
  // known, so the old build produced "parte 1/2   ·   de 6.7 MB" with nothing
  // where the amount belonged.
  const line = downloadMeta({
    downloadedBytes: 0,
    totalBytes: 7_000_000,
    speed: 0,
    eta: 0,
    part: 0,
    totalParts: 2,
  } as DownloadProgress)
  assert.match(line, /0 B de 6\.7 MB/, `the amount must be present, got ${JSON.stringify(line)}`)
  assert.equal(/·\s+de /.test(line), false, `no hole before "de", got ${JSON.stringify(line)}`)
})

test('logoIsCompact() drops the rose logo below 33 rows', () => {
  assert.equal(logoIsCompact(24), true)
  assert.equal(logoIsCompact(32), true)
  assert.equal(logoIsCompact(33), false)
})

test('list screens keep the rose when it fits and drop it when it does not', () => {
  assert.equal(usesCompactHeader('history', 60), false)
  assert.equal(usesCompactHeader('files', 60), false)
  assert.equal(usesCompactHeader('history', 40), false)
  assert.equal(usesCompactHeader('history', 36), false)
  assert.equal(usesCompactHeader('history', 35), true)
  assert.equal(usesCompactHeader('input', 60), false)
  assert.equal(usesCompactHeader('input', 24), true)
  assert.equal(usesCompactHeader('downloads', 60), false)
  assert.equal(usesCompactHeader('downloads', 24), true)
  // about is read like a browse screen: no tagline above it, and the rose only
  // when the rows it costs leave a document worth scrolling
  assert.equal(usesCompactHeader('about', 60), false)
  assert.equal(usesCompactHeader('about', 35), true)
})

test('doneSummary(locale): English copy without touching the Spanish goldens', () => {
  assert.deepEqual(doneSummary({filepaths: ['/a.mp4'], errors: [], cancelled: false}, 'en'), {
    heading: '✓ Downloaded',
    sub: 'Your file is in:',
    errors: [],
  })
  assert.equal(doneSummary({filepaths: ['/a', '/b'], errors: [], cancelled: false}, 'en').heading, '✓ Downloaded 2 files')
  assert.equal(doneSummary({filepaths: [], errors: ['boom'], cancelled: false}, 'en').heading, '✗ Could not download')
  assert.equal(doneSummary({filepaths: [], errors: [], cancelled: true}, 'en').heading, '✗ Canceled')
  // the Spanish output is byte-identical to the pre-i18n goldens
  assert.equal(doneSummary({filepaths: ['/a.mp4'], errors: [], cancelled: false}, 'es').sub, 'Tu archivo está en:')
})

test('statusLabel(locale): the processing caption and the glyphs', () => {
  assert.equal(statusLabel('processing', 'es'), 'convirtiendo…')
  assert.equal(statusLabel('processing', 'en'), 'converting…')
  assert.equal(statusLabel('audio-fallback', 'en'), 'downloading audio only…')
  assert.equal(statusLabel('queued', 'en'), 'queued')
  assert.equal(statusLabel('done', 'en'), '✓')
  assert.equal(statusLabel('error', 'en'), '✗')
})

test('storedToQueueItem preserves the decision a restart must reproduce', () => {
  const choice = {label: 'Audio · mp3', kind: 'audio' as const, args: ['-x', '--audio-format', 'mp3']}
  const restored = storedToQueueItem({
    id: 'q-saved',
    url: 'https://example.com/v',
    playlistIndex: 3,
    paused: true,
    choice,
    options: {outDir: '/tmp/Downloads', filenameTemplate: '%(title)s.%(ext)s', extraArgs: ['--no-mtime']},
  })
  assert.deepEqual(restored, {
    id: 'q-saved',
    url: 'https://example.com/v',
    playlistIndex: 3,
    paused: true,
    choice,
    options: {outDir: '/tmp/Downloads', filenameTemplate: '%(title)s.%(ext)s', extraArgs: ['--no-mtime']},
  })
  // absent fields stay absent instead of becoming an explicit undefined that
  // would overwrite the live run's option
  assert.deepEqual(storedToQueueItem({id: 'q-min', url: 'https://example.com/v', paused: false}), {
    id: 'q-min',
    url: 'https://example.com/v',
    paused: false,
  })
})

test('queueItemToStored is the inverse of storedToQueueItem', () => {
  const choice = {label: 'Audio · mp3', kind: 'audio' as const, args: ['-x', '--audio-format', 'mp3']}
  const options = {outDir: '/tmp/Downloads', filenameTemplate: '%(title)s.%(ext)s', extraArgs: ['--no-mtime']}
  const stored = {
    id: 'q-round',
    url: 'https://example.com/v',
    playlistIndex: 2,
    paused: true,
    choice,
    options,
  }
  assert.deepEqual(queueItemToStored(storedToQueueItem(stored)), stored)
  assert.deepEqual(queueItemToStored({id: 'q-fresh', url: 'https://example.com/v', paused: false}), {
    id: 'q-fresh',
    url: 'https://example.com/v',
    paused: false,
  })
  assert.throws(
    () => queueItemToStored({url: 'https://example.com/v', paused: false}),
    /durable id/,
  )
})

test('a restored queue keeps only the paused ids the user has not resumed', () => {
  const paused = {id: 'q-paused', url: 'https://example.com/paused', paused: true}
  const live = {id: 'q-live', url: 'https://example.com/live', paused: false}
  const ids = pausedItemIds([paused, live])
  assert.deepEqual([...ids], ['q-paused'])

  const untouched = restoredQueueItems([paused, live], ids)
  assert.equal(untouched[0]?.paused, true)
  assert.equal(untouched[1]?.paused, false)

  // the user pressed p before the queue existed: the live intent wins over the file
  const resumed = restoredQueueItems([paused, live], new Set())
  assert.equal(resumed[0]?.paused, false)
})

test('p is a pause, a release or a resume depending on the state', () => {
  assert.equal(pauseAction(false, 0), 'hold')
  assert.equal(pauseAction(true, 0), 'release')
  assert.equal(pauseAction(false, 1), 'resume-paused')
  assert.equal(pauseAction(true, 1), 'release-and-resume')
})

test('App offers p reanudar when a restored item is paused', async () => {
  const [{default: React}, {renderToString}, {App}] = await Promise.all([
    import('react'),
    import('ink'),
    import('./app.js'),
  ])
  const output = renderToString(
    React.createElement(App, {
      initialQueue: {
        schemaVersion: 1 as const,
        held: false,
        items: [{id: 'q-paused', url: 'https://example.com/v', paused: true}],
      },
      onOutcome: () => {},
    }),
  )
  assert.match(output, /p reanudar/, 'a restored paused item must offer the way to start it')
})

test('App opens a persisted queue on the downloads screen and says how to resume it', async () => {
  const [{default: React}, {renderToString}, {App}] = await Promise.all([
    import('react'),
    import('ink'),
    import('./app.js'),
  ])
  const output = renderToString(
    React.createElement(App, {
      initialQueue: {
        schemaVersion: 1 as const,
        held: true,
        items: [{id: 'q-saved', url: 'https://example.com/v', paused: false}],
      },
      onOutcome: () => {},
    }),
  )
  assert.match(output, /p reanudar/, 'a held persisted queue must offer the way back in')
})

test('App shows the corrupt-queue notice once on the input screen', async () => {
  const [{default: React}, {renderToString}, {App}] = await Promise.all([
    import('react'),
    import('ink'),
    import('./app.js'),
  ])
  const output = renderToString(
    React.createElement(App, {
      initialWarning: 'The queue was damaged; it was moved to ~/.config/herlink/queue.json.corrupt-1',
      onOutcome: () => {},
    }),
  )
  assert.match(output, /queue\.json\.corrupt-1/)
})

// ── 2.5 progress and stages ─────────────────────────────────────────────────

test('itemStateTransition: a stage is accepted while processing and rejected while downloading (2.5)', () => {
  const staged = itemStateTransition(itemState('processing'), {type: 'stage', stage: 'merge'})
  assert.equal(staged.status, 'processing')
  assert.equal(staged.stage, 'merge')
  assert.throws(
    () => itemStateTransition(itemState('downloading'), {type: 'stage', stage: 'merge'}),
    /invalid itemStateTransition/,
  )
})

test('itemStateTransition: leaving processing clears the stage (2.5)', () => {
  const staged = itemStateTransition(itemState('processing'), {type: 'stage', stage: 'metadata'})
  assert.equal(itemStateTransition(staged, 'done').stage, undefined)
  assert.equal(itemStateTransition(staged, 'refreshing').stage, undefined)
})

test('applyItemState: carries the stage with the processing status event (2.5)', () => {
  const before = new Map<string, ItemState>([
    ['item-0', {status: 'downloading', url: 'https://a.example/v'}],
  ])
  const after = applyItemState(
    before,
    {itemId: 'item-0', status: 'processing', stage: 'merge'},
    {current: true},
  )
  assert.equal(after.get('item-0')?.status, 'processing')
  assert.equal(after.get('item-0')?.stage, 'merge')
})

test('stageLabel(locale): the post-processing stages (2.5)', () => {
  assert.equal(stageLabel('merge', 'es'), 'unificando audio y video…')
  assert.equal(stageLabel('metadata', 'es'), 'incrustando metadatos…')
  assert.equal(stageLabel('merge', 'en'), 'merging audio and video…')
  assert.equal(stageLabel('finalizing', 'en'), 'finishing…')
})

// ── 2.6 network state: the run-start gate ───────────────────────────────────

test('runStartNetworkState: no internet holds the run and says why (2.6)', async () => {
  const state = await runStartNetworkState(false, {
    connectionKind: async () => 'wifi',
    checkOnline: async () => false,
  })
  assert.equal(state.held, true)
  assert.match(state.warning ?? '', /Sin internet/)
})

test('runStartNetworkState: wifi-only holds on cellular without probing the internet (2.6)', async () => {
  let probes = 0
  const state = await runStartNetworkState(true, {
    connectionKind: async () => 'cellular',
    checkOnline: async () => {
      probes++
      return true
    },
  })
  assert.equal(state.held, true)
  assert.match(state.warning ?? '', /Wi-Fi/)
  assert.equal(probes, 0, 'the transport answer already blocks — no probe needed')
})

test('runStartNetworkState: wifi-only holds on tethering too (2.6)', async () => {
  const state = await runStartNetworkState(true, {
    connectionKind: async () => 'tethering',
    checkOnline: async () => true,
  })
  assert.equal(state.held, true)
})

test('runStartNetworkState: online wifi passes, and an unknown transport is never blocked (2.6)', async () => {
  const wifi = await runStartNetworkState(true, {
    connectionKind: async () => 'wifi',
    checkOnline: async () => true,
  })
  assert.deepEqual(wifi, {held: false})
  const unknown = await runStartNetworkState(true, {
    connectionKind: async () => 'unknown',
    checkOnline: async () => true,
  })
  assert.deepEqual(unknown, {held: false}, 'fail-open: an exotic interface must not hold a desktop hostage')
  const cellularAllowed = await runStartNetworkState(false, {
    connectionKind: async () => 'cellular',
    checkOnline: async () => true,
  })
  assert.deepEqual(cellularAllowed, {held: false})
})

test('runStartNetworkState: the waiting sentence speaks the active locale (2.6)', async () => {
  setActiveLocale('en')
  try {
    const state = await runStartNetworkState(false, {
      connectionKind: async () => 'ethernet',
      checkOnline: async () => false,
    })
    assert.match(state.warning ?? '', /No internet/)
  } finally {
    setActiveLocale('es')
  }
})

// ── 3.1 search mode: the input itself is the search bar ──────────────────────

test('search only runs for a query of two or more characters', () => {
  assert.equal(searchQueryReady(''), false)
  assert.equal(searchQueryReady(' '), false)
  assert.equal(searchQueryReady('g'), false)
  assert.equal(searchQueryReady(' g '), false)
  assert.equal(searchQueryReady('ga'), true)
  assert.equal(searchQueryReady('gatos en piano'), true)
})

test('live results stay subtle: the window shows a few rows in arrival order', () => {
  const hits = Array.from({length: 9}, (_, index) => ({
    id: `id-${index}`,
    title: `Video ${index}`,
    url: `https://youtu.be/${index}`,
  }))
  assert.equal(SEARCH_INPUT_LIMIT, 5)
  const first = searchWindow(hits, {index: 0, scroll: 0})
  assert.equal(first.start, 0)
  assert.deepEqual(
    first.rows.map(hit => hit.id),
    ['id-0', 'id-1', 'id-2', 'id-3', 'id-4'],
  )
  assert.equal(searchWindow(hits, {index: 0, scroll: 0}, 2).rows.length, 2)
  assert.equal(searchWindow([], {index: 0, scroll: 0}).rows.length, 0)
  // a short debounce keeps typing responsive without one request per keystroke
  assert.ok(SEARCH_DEBOUNCE_MS > 0 && SEARCH_DEBOUNCE_MS <= 300)
})

test('a burst of arrow steps walks every result and keeps the window on the cursor', () => {
  const count = 30
  let cursor = {index: 0, scroll: 0}
  // Twenty downs delivered in one key burst: each functional update sees the
  // previous cursor, the way React queues the state updates.
  for (let step = 0; step < 20; step += 1) {
    cursor = nextSearchCursor(cursor, 1, count)
  }
  assert.equal(cursor.index, 20)
  assert.equal(cursor.scroll, 16)
  const results = Array.from({length: count}, (_, index) => ({id: index}))
  const view = searchWindow(results, cursor)
  assert.deepEqual(view.rows.map(row => row.id), [16, 17, 18, 19, 20])

  // Continuing past the end wraps to the first result and the top window.
  for (let step = 0; step < 10; step += 1) {
    cursor = nextSearchCursor(cursor, 1, count)
  }
  assert.deepEqual(cursor, {index: 0, scroll: 0})

  // Up from the top wraps to the last row, at the bottom window.
  assert.deepEqual(nextSearchCursor({index: 0, scroll: 0}, -1, count), {index: 29, scroll: 25})
})

test('search mode owns ^g, the arrows and ↵ without swallowing plain typing', () => {
  const key = (over: Record<string, unknown>) => ({...over})
  assert.equal(searchKeyAction(key({ctrl: true, input: 'g'}), false), 'toggle')
  assert.equal(searchKeyAction(key({escape: true}), false), 'close')
  // arrows only navigate when there is something to move the cursor over
  assert.equal(searchKeyAction(key({upArrow: true}), false), undefined)
  assert.equal(searchKeyAction(key({downArrow: true}), false), undefined)
  assert.equal(searchKeyAction(key({upArrow: true}), true), 'up')
  assert.equal(searchKeyAction(key({downArrow: true}), true), 'down')
  // ↵ is consumed even with no hits, so the query never reaches the URL handler
  assert.equal(searchKeyAction(key({return: true}), false), 'pick')
  assert.equal(searchKeyAction(key({input: 'a'}), true), undefined)
  assert.equal(searchKeyAction(key({ctrl: true, input: 'c'}), true), undefined)
})

test('the input footer advertises search, and the search footer advertises the arrows', () => {
  const input = HINTS.input
  assert.ok(input.some(([key]) => key === '^g'), `input must advertise ^g, got ${JSON.stringify(input)}`)
  assert.ok(
    input.some(([, label]) => label === 'buscar'),
    `the ^g label must say buscar, got ${JSON.stringify(input)}`,
  )
  const search = (HINTS as unknown as Record<string, Array<[string, string]>>).search
  assert.deepEqual(search, [
    ['↵', 'elige'],
    ['↑↓', 'navega'],
    ['esc', 'volver'],
    ['^c', 'salir'],
    ['?', 'atajos'],
  ])
})
