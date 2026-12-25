import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {mock} from 'node:test'
import test from 'node:test'
import {createParallelQueue, runQueue, runRetryAll, runScriptable} from './queue.js'
import type {FailedItem, FailureDraft, FailurePersistence} from './failed.js'
import type {DoneInfo, ParallelQueue, ParallelQueueOptions, QueueDeps} from './queue.js'
import type {Access, DownloadArgs, DownloadChoice, PostprocessStage, VideoInfo} from './ytdlp.js'

const choice: DownloadChoice = {label: '1080p · mp4', kind: 'video', args: ['-f', 'bv*+ba/b']}
const playlistChoice: DownloadChoice = {
  label: 'Playlist · MAX (3)',
  kind: 'video',
  args: [],
  playlist: true,
}
const info = (title = 'video'): VideoInfo => ({title})

test('runQueue probes and downloads a single item in order, aggregating the filepath', async () => {
  const calls: string[] = []
  const outcome = await runQueue(
    [{url: 'https://example.com/v'}],
    {ytdlp: 'yt-dlp', outDir: '/tmp/Downloads', ffmpeg: {available: false}, choiceFor: () => choice},
    {
      probe: async () => {
        calls.push('probe')
        return {info: info(), infoJsonPath: '/tmp/info.json'}
      },
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        calls.push(`download:${opts.url}`)
        return '/tmp/Downloads/video.mp4'
      },
    },
  )
  assert.deepEqual(calls, ['probe', 'download:https://example.com/v'])
  assert.deepEqual(outcome.filepaths, ['/tmp/Downloads/video.mp4'])
  assert.equal(outcome.errors.length, 0)
  assert.equal(outcome.cancelled, false)
})


test('runItem replays a cached probe once and drops it for the fresh-extraction retry', async () => {
  const seen: Array<string | undefined> = []
  let attempts = 0
  const outcome = await runQueue(
    [{url: 'https://example.com/cache'}],
    {ytdlp: 'yt-dlp', outDir: '/tmp/Downloads', ffmpeg: {available: false}, choiceFor: () => choice},
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/cache.json', cached: true}),
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        seen.push(opts.infoJsonPath)
        attempts++
        if (attempts === 1) throw new Error('transient network error')
        return '/tmp/Downloads/video.mp4'
      },
      sleep: async () => {},
    },
  )
  assert.deepEqual(seen, ['/tmp/cache.json', undefined], 'the retry must re-extract instead of replaying a stale cache')
  assert.deepEqual(outcome.filepaths, ['/tmp/Downloads/video.mp4'])
  assert.equal(outcome.errors.length, 0)
})

test('runItem deletes a one-shot probe file and never hands it to download', async () => {
  const temp = path.join(os.tmpdir(), `herlink-one-shot-${process.pid}-${Date.now()}.json`)
  fs.writeFileSync(temp, '{"title":"one-shot"}')
  let seen: string | undefined = 'not-called'
  const outcome = await runQueue(
    [{url: 'https://example.com/one-shot'}],
    {ytdlp: 'yt-dlp', outDir: '/tmp/Downloads', ffmpeg: {available: false}, choiceFor: () => choice},
    {
      probe: async () => ({info: info(), infoJsonPath: temp, cached: false}),
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        seen = opts.infoJsonPath
        return '/tmp/Downloads/video.mp4'
      },
    },
  )
  assert.equal(seen, undefined)
  const deadline = Date.now() + 1_000
  while (fs.existsSync(temp) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(fs.existsSync(temp), false, 'a one-shot file must be cleaned up immediately')
  assert.deepEqual(outcome.filepaths, ['/tmp/Downloads/video.mp4'])
})

test('runItem passes extra args to the probe so the cache key matches the download', async () => {
  let probeExtra: unknown
  const outcome = await runQueue(
    [{url: 'https://example.com/extra'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: () => choice,
      extraArgs: ['--proxy=http://127.0.0.1:8080'],
    },
    {
      probe: async (_ytdlp, _url, _signal, _cookies, _noUpdate, extra) => {
        probeExtra = extra
        return {info: info(), infoJsonPath: '/tmp/cache.json', cached: true}
      },
      download: async () => '/tmp/Downloads/video.mp4',
    },
  )
  assert.deepEqual(probeExtra, {
    retries: undefined,
    fragmentRetries: undefined,
    retrySleep: undefined,
    socketTimeout: undefined,
    downloadArchive: undefined,
    breakOnExisting: undefined,
    extraArgs: ['--proxy=http://127.0.0.1:8080'],
  })
  assert.deepEqual(outcome.filepaths, ['/tmp/Downloads/video.mp4'])
})

test('runQueue processes items strictly in order, firing onItem per index (REQ-017)', async () => {
  const order: string[] = []
  const items: number[] = []
  const outcome = await runQueue(
    [{url: 'https://a.example/v'}, {url: 'https://b.example/v'}, {url: 'https://c.example/v'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: () => choice,
      onItem: index => items.push(index),
    },
    {
      probe: async (_ytdlp, url) => {
        order.push(`probe:${url}`)
        return {info: info(), infoJsonPath: '/tmp/info.json'}
      },
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        order.push(`download:${opts.url}`)
        return opts.url.includes('a.example') ? 'a.mp4' : opts.url.includes('b.example') ? 'b.mp4' : 'c.mp4'
      },
    },
  )
  assert.deepEqual(order, [
    'probe:https://a.example/v',
    'download:https://a.example/v',
    'probe:https://b.example/v',
    'download:https://b.example/v',
    'probe:https://c.example/v',
    'download:https://c.example/v',
  ])
  assert.deepEqual(items, [0, 1, 2])
  assert.deepEqual(outcome.filepaths, ['a.mp4', 'b.mp4', 'c.mp4'])
  assert.equal(outcome.cancelled, false)
})

test('runQueue records a mid-queue failure and continues with remaining items (REQ-017)', async () => {
  const downloads: string[] = []
  const outcome = await runQueue(
    [{url: 'https://a.example/v'}, {url: 'https://b.example/v'}, {url: 'https://c.example/v'}],
    {ytdlp: 'yt-dlp', outDir: '/tmp/Downloads', ffmpeg: {available: false}, choiceFor: () => choice},
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        downloads.push(opts.url)
        if (opts.url.includes('b.example')) throw new Error('b roto')
        return opts.url.includes('a.example') ? 'a.mp4' : 'c.mp4'
      },
      // keep the suite fast — backoff is covered by its own test
      sleep: async () => {},
    },
  )
  // b fails 3 retries (first attempt + 3 retries) before the error is recorded;
  // a and c succeed exactly once each
  assert.deepEqual(downloads, [
    'https://a.example/v',
    'https://b.example/v',
    'https://b.example/v',
    'https://b.example/v',
    'https://b.example/v',
    'https://c.example/v',
  ])
  assert.deepEqual(outcome.filepaths, ['a.mp4', 'c.mp4'])
  assert.equal(outcome.errors.length, 1)
  assert.match(outcome.errors[0]!, /b roto/)
})

test('runQueue records a probe failure and continues with the remaining items (REQ-017)', async () => {
  const downloads: string[] = []
  const outcome = await runQueue(
    [{url: 'https://a.example/v'}, {url: 'https://b.example/v'}, {url: 'https://c.example/v'}],
    {ytdlp: 'yt-dlp', outDir: '/tmp/Downloads', ffmpeg: {available: false}, choiceFor: () => choice},
    {
      probe: async (_ytdlp, url) => {
        if (url.includes('b.example')) throw new Error('probe b roto')
        return {info: info(), infoJsonPath: '/tmp/info.json'}
      },
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        downloads.push(opts.url)
        return opts.url.includes('a.example') ? 'a.mp4' : 'c.mp4'
      },
    },
  )
  assert.deepEqual(downloads, ['https://a.example/v', 'https://c.example/v'])
  assert.deepEqual(outcome.filepaths, ['a.mp4', 'c.mp4'])
  assert.equal(outcome.errors.length, 1)
  assert.match(outcome.errors[0]!, /probe b roto/)
})

test('runQueue cancel aborts the current item and skips the remaining queue, keeping finished files (REQ-017)', async () => {
  const controller = new AbortController()
  const downloads: string[] = []
  const outcome = await runQueue(
    [{url: 'https://a.example/v'}, {url: 'https://b.example/v'}, {url: 'https://c.example/v'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: () => choice,
      signal: controller.signal,
    },
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        downloads.push(opts.url)
        if (opts.url.includes('b.example')) {
          controller.abort()
          throw new Error('aborted')
        }
        return opts.url.includes('a.example') ? 'a.mp4' : 'c.mp4'
      },
    },
  )
  assert.deepEqual(downloads, ['https://a.example/v', 'https://b.example/v'])
  assert.deepEqual(outcome.filepaths, ['a.mp4'])
  assert.equal(outcome.cancelled, true)
  assert.equal(outcome.errors.length, 0)
})

test('runQueue awaits an async choiceFor — the TTY picker path resolves the download choice', async () => {
  const outcome = await runQueue(
    [{url: 'https://example.com/v'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: async () => choice,
    },
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        assert.deepEqual(opts.choice.args, choice.args)
        return '/tmp/Downloads/video.mp4'
      },
    },
  )
  assert.deepEqual(outcome.filepaths, ['/tmp/Downloads/video.mp4'])
  assert.equal(outcome.cancelled, false)
})

test('runQueue treats a choiceFor cancel verdict as a queue cancel, keeping finished files', async () => {
  let downloads = 0
  const outcome = await runQueue(
    [{url: 'https://a.example/v'}, {url: 'https://b.example/v'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: videoInfo => (videoInfo.title === 'primero' ? choice : 'cancel'),
    },
    {
      probe: async (_ytdlp, url) => ({
        info: info(url.includes('a.example') ? 'primero' : 'segundo'),
        infoJsonPath: '/tmp/info.json',
      }),
      download: async () => {
        downloads++
        return '/tmp/Downloads/a.mp4'
      },
    },
  )
  assert.equal(downloads, 1)
  assert.equal(outcome.cancelled, true)
  assert.deepEqual(outcome.filepaths, ['/tmp/Downloads/a.mp4'])
})

test('runQueue retries on transient download error', async () => {
  let downloads = 0
  let retries = 0
  const outcome = await runQueue(
    [{url: 'https://example.com/v'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: () => choice,
      onRetry: () => retries++,
    },
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: async () => {
        downloads++
        if (downloads === 1) throw new Error('transient network error')
        return '/tmp/Downloads/video.mp4'
      },
      // no-op backoff — the retry wait is exercised by the backoff test below
      sleep: async () => {},
    },
  )
  assert.equal(downloads, 2)
  assert.equal(retries, 1, 'onRetry must fire before the retry attempt')
  assert.deepEqual(outcome.filepaths, ['/tmp/Downloads/video.mp4'])
  assert.equal(outcome.errors.length, 0)
})

test('runQueue falls back to audio-only once when the video stream is DRM-blocked (403)', async () => {
  const attempts: string[] = []
  let retries = 0
  let audioFallbacks = 0
  const outcome = await runQueue(
    [{url: 'https://example.com/v'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: () => choice,
      onRetry: () => retries++,
      onAudioFallback: () => audioFallbacks++,
    },
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        attempts.push(opts.choice.kind)
        if (opts.choice.kind === 'audio') {
          assert.deepEqual(
            opts.choice.args,
            ['-f', 'ba/b'],
            'no-ffmpeg fallback must use the best native audio format, no extraction',
          )
          return '/tmp/Downloads/audio.m4a'
        }
        throw new Error('unable to download video data: HTTP Error 403: Forbidden')
      },
      sleep: async () => {},
    },
  )
  assert.deepEqual(attempts, ['video', 'audio'], 'a first-failure DRM must skip the retry and fall back to audio (MED-3)')
  assert.equal(retries, 0, 'no fresh-extraction retry before the DRM fallback (MED-3)')
  assert.equal(audioFallbacks, 1, 'onAudioFallback must fire exactly once')
  assert.deepEqual(outcome.filepaths, ['/tmp/Downloads/audio.m4a'])
  assert.equal(outcome.errors.length, 0)
})

test('runQueue does NOT fall back to audio for a non-DRM failure — the error is reported', async () => {
  let audioFallbacks = 0
  const outcome = await runQueue(
    [{url: 'https://example.com/v'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: () => choice,
      onAudioFallback: () => audioFallbacks++,
    },
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: async () => {
        throw new Error('Some network error')
      },
      sleep: async () => {},
    },
  )
  assert.equal(audioFallbacks, 0, 'a non-DRM failure must never trigger the fallback')
  assert.deepEqual(outcome.filepaths, [])
  assert.equal(outcome.errors.length, 1)
  assert.match(outcome.errors[0]!, /Some network error/)
})

test('runQueue applies exponential backoff before each fresh-extraction retry (P0)', async () => {
  const waits: number[] = []
  let downloads = 0
  const outcome = await runQueue(
    [{url: 'https://example.com/v'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: () => choice,
      retryBackoffMs: 10,
      maxRetryAttempts: 3,
    },
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: async () => {
        downloads++
        throw new Error(`network drop ${downloads}`)
      },
      sleep: async (ms?: number) => {
        waits.push(ms ?? 0)
      },
    },
  )
  // 3 retry attempts, each doubling the base 10ms wait: 10, 20, 40
  assert.deepEqual(waits, [10, 20, 40], 'backoff must be exponential (base * 2^attempt)')
  assert.equal(downloads, 4, 'first attempt + 3 retries when the pipe never recovers')
  assert.equal(outcome.errors.length, 1, 'only the last error is reported')
  assert.match(outcome.errors[0]!, /network drop 4/)
})

test('runQueue backoff recovers from a brief cut before the retries are exhausted', async () => {
  const waits: number[] = []
  let downloads = 0
  const outcome = await runQueue(
    [{url: 'https://example.com/v'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: () => choice,
      retryBackoffMs: 10,
      maxRetryAttempts: 3,
    },
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: async () => {
        downloads++
        if (downloads < 3) throw new Error('transient')
        return '/tmp/Downloads/video.mp4'
      },
      sleep: async (ms?: number) => {
        waits.push(ms ?? 0)
      },
    },
  )
  // fails twice, succeeds on the 3rd attempt: waits 10ms then 20ms
  assert.deepEqual(waits, [10, 20], 'cuts during retries still wait then succeed')
  assert.equal(downloads, 3)
  assert.deepEqual(outcome.filepaths, ['/tmp/Downloads/video.mp4'])
  assert.equal(outcome.errors.length, 0)
})

test('runQueue threads item.playlistIndex into the download (D8)', async () => {
  let seenIndex: number | undefined
  const outcome = await runQueue(
    [{url: 'https://example.com/pl', playlistIndex: 3}],
    {ytdlp: 'yt-dlp', outDir: '/tmp/Downloads', ffmpeg: {available: false}, choiceFor: () => choice},
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        seenIndex = opts.playlistIndex
        return '/tmp/Downloads/entry.mp4'
      },
    },
  )
  assert.equal(seenIndex, 3, 'playlistIndex must reach the download')
  assert.deepEqual(outcome.filepaths, ['/tmp/Downloads/entry.mp4'])
})

test('runQueue expands a playlist probe into per-entry downloads when the playlist choice is taken (REQ-019)', async () => {
  const calls: string[] = []
  const outcome = await runQueue(
    [{url: 'https://example.com/pl'}],
    {ytdlp: 'yt-dlp', outDir: '/tmp/Downloads', ffmpeg: {available: false}, choiceFor: () => playlistChoice},
    {
      probe: async () => ({
        info: {title: 'pl', playlist_id: 'PL123', playlist_count: 3},
        infoJsonPath: '/tmp/info.json',
      }),
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        calls.push(`download:${opts.playlistIndex}`)
        assert.equal(opts.playlist, true, 'per-entry downloads must be in playlist mode')
        assert.equal(opts.choice.kind, 'video', 'entries download with the best-video choice (like --best)')
        return `/tmp/Downloads/entry-${opts.playlistIndex}.mp4`
      },
    },
  )
  assert.deepEqual(calls, ['download:1', 'download:2', 'download:3'])
  assert.deepEqual(outcome.filepaths, [
    '/tmp/Downloads/entry-1.mp4',
    '/tmp/Downloads/entry-2.mp4',
    '/tmp/Downloads/entry-3.mp4',
  ])
  assert.equal(outcome.errors.length, 0)
})

test('REQ-033: a playlist stays "downloading" until every entry is in, then ticks processing once', async () => {
  // The bug this pins: each entry's yt-dlp run merged its own streams and those
  // [Merger] lines reached onProcessing, so the row flipped to "procesando" after
  // the FIRST entry and stayed there for the rest of the playlist — while it was
  // plainly still downloading.
  const processingAt: number[] = []
  const stages: Array<PostprocessStage | undefined> = []
  let entriesDone = 0

  const outcome = await runQueue(
    [{url: 'https://example.com/pl'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: () => playlistChoice,
      // record how many entries were already in at each processing tick
      onProcessing: stage => {
        processingAt.push(entriesDone)
        stages.push(stage)
      },
    },
    {
      probe: async () => ({
        info: {title: 'pl', playlist_id: 'PL123', playlist_count: 5},
        infoJsonPath: '/tmp/info.json',
      }),
      download: async (opts: DownloadArgs & {ytdlp: string}, handlers) => {
        // every entry merges its video+audio like a real download does
        handlers.onProcessing()
        entriesDone++
        return `/tmp/Downloads/entry-${opts.playlistIndex}.mp4`
      },
    },
  )

  assert.equal(entriesDone, 5, 'all five entries downloaded')
  assert.equal(outcome.filepaths.length, 5, 'and all five files were kept')
  // the only processing tick allowed is the one after the last entry landed
  assert.deepEqual(processingAt, [5], `no processing tick may fire before the last entry, saw ${JSON.stringify(processingAt)}`)
  assert.deepEqual(stages, ['finalizing'], 'per-entry stages stay suppressed; the final tick is finalizing')
})

test('REQ-033: playlist progress reports the whole run, not the entry in flight', async () => {
  const seen: Array<{done: number; total: number; fraction: number}> = []
  let completed = 0

  await runQueue(
    [{url: 'https://example.com/pl'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: () => playlistChoice,
      onProgress: p => {
        if (p.playlist) seen.push(p.playlist)
      },
    },
    {
      probe: async () => ({
        info: {title: 'pl', playlist_id: 'PL123', playlist_count: 4},
        infoJsonPath: '/tmp/info.json',
      }),
      download: async (opts: DownloadArgs & {ytdlp: string}, handlers) => {
        // two ticks per entry: halfway, then done
        handlers.onProgress({downloadedBytes: 50, totalBytes: 100, part: 0, totalParts: 2})
        handlers.onProgress({downloadedBytes: 100, totalBytes: 100, part: 1, totalParts: 2})
        completed++
        return `/tmp/Downloads/entry-${opts.playlistIndex}.mp4`
      },
    },
  )

  assert.equal(completed, 4)
  assert.equal(seen.length, 8, 'every tick carries the playlist position')
  // entry 1 → done 0, entry 3 → done 2: the bar can actually advance
  assert.equal(seen[0]!.done, 0)
  assert.equal(seen[0]!.total, 4)
  assert.equal(seen[0]!.fraction, 0.5, 'half of the first entry')
  assert.equal(seen[2]!.done, 1, 'the third tick belongs to the second entry')
  assert.equal(seen[6]!.done, 3, 'the last entry reports three already in')
  // monotonic, so the bar never jumps backwards
  const advances = seen.map(p => p.done + p.fraction)
  for (let i = 1; i < advances.length; i++) {
    assert.ok(advances[i]! >= advances[i - 1]!, `advance must not go backwards at ${i}`)
  }
})

test('runQueue surfaces a clear error and downloads nothing for a 0-entry playlist (REQ-019)', async () => {
  let downloads = 0
  const outcome = await runQueue(
    [{url: 'https://example.com/pl'}],
    {ytdlp: 'yt-dlp', outDir: '/tmp/Downloads', ffmpeg: {available: false}, choiceFor: () => playlistChoice},
    {
      probe: async () => ({
        info: {title: 'pl', playlist_id: 'PL123', playlist_count: 0},
        infoJsonPath: '/tmp/info.json',
      }),
      download: async () => {
        downloads++
        return '/tmp/Downloads/x.mp4'
      },
    },
  )
  assert.equal(downloads, 0, 'nothing must download for an empty playlist')
  assert.equal(outcome.errors.length, 1)
  assert.match(outcome.errors[0]!, /no tiene videos/)
  assert.deepEqual(outcome.filepaths, [])
})

test('runQueue keeps downloaded files and surfaces skipped-entry errors in a D13 whole-playlist run (unknown playlist_count)', async () => {
  let seen: DownloadArgs | undefined
  const outcome = await runQueue(
    [{url: 'https://example.com/pl'}],
    {ytdlp: 'yt-dlp', outDir: '/tmp/Downloads', ffmpeg: {available: false}, choiceFor: () => playlistChoice},
    {
      probe: async () => ({
        info: {title: 'pl', playlist_id: 'PL123'}, // no playlist_count
        infoJsonPath: '/tmp/info.json',
      }),
      download: async (opts: DownloadArgs & {ytdlp: string}, handlers) => {
        seen = opts
        // --no-abort-on-error single run: 2 entries landed, 1 was removed — the
        // removed entry must NOT abort the run (the D13 regression)
        handlers.onFile?.('/tmp/Downloads/entry-1.mp4')
        handlers.onFile?.('/tmp/Downloads/entry-2.mp4')
        handlers.onSkip?.("This video has been removed for violating YouTube's Terms of Service")
        return '/tmp/Downloads/all.mp4'
      },
    },
  )
  assert.equal(seen?.playlist, true, 'D13 run must be in playlist mode (no --no-playlist)')
  assert.equal(seen?.playlistIndex, undefined, 'unknown count → no per-entry window')
  assert.ok(outcome.filepaths.length > 0, 'a removed video must never make the run report no files')
  assert.deepEqual(outcome.filepaths, ['/tmp/Downloads/entry-1.mp4', '/tmp/Downloads/entry-2.mp4'])
  assert.ok(outcome.errors.length > 0, 'the skipped entry must surface in the error list')
  assert.equal(outcome.errors[0], "This video has been removed for violating YouTube's Terms of Service")
})

test('runQueue records a mid-playlist entry failure and continues with the remaining entries (REQ-019)', async () => {
  const calls: string[] = []
  const outcome = await runQueue(
    [{url: 'https://example.com/pl'}],
    {ytdlp: 'yt-dlp', outDir: '/tmp/Downloads', ffmpeg: {available: false}, choiceFor: () => playlistChoice},
    {
      probe: async () => ({
        info: {title: 'pl', playlist_id: 'PL123', playlist_count: 3},
        infoJsonPath: '/tmp/info.json',
      }),
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        calls.push(`download:${opts.playlistIndex}`)
        if (opts.playlistIndex === 2) throw new Error('entrada 2 rota')
        return `/tmp/Downloads/entry-${opts.playlistIndex}.mp4`
      },
    },
  )
  assert.deepEqual(calls, ['download:1', 'download:2', 'download:3'])
  assert.deepEqual(outcome.filepaths, ['/tmp/Downloads/entry-1.mp4', '/tmp/Downloads/entry-3.mp4'])
  assert.equal(outcome.errors.length, 1)
  assert.match(outcome.errors[0]!, /entrada 2 rota/)
})

test('runScriptable creates the outDir, downloads with the best choice, and prints the filepath', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-out-'))
  const log = mock.method(console, 'log', () => {})
  const err = mock.method(process.stderr, 'write', () => true)
  try {
    const outDir = path.join(tmp, 'videos')
    const outcome = await runScriptable(
      'yt-dlp',
      [{url: 'https://example.com/v'}],
      {outDir, scriptable: 'best'},
      {
        probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
        download: async (_opts: DownloadArgs & {ytdlp: string}) => path.join(outDir, 'v.mp4'),
        findFfmpeg: async () => ({available: false}),
      },
    )
    assert.ok(fs.existsSync(outDir), 'runScriptable must create the outDir')
    assert.deepEqual(outcome.filepaths, [path.join(outDir, 'v.mp4')])
    assert.equal(log.mock.callCount(), 1)
    assert.equal(String(log.mock.calls[0]?.arguments[0]), path.join(outDir, 'v.mp4'))
  } finally {
    log.mock.restore()
    err.mock.restore()
    fs.rmSync(tmp, {recursive: true, force: true})
  }
})

test('runScriptable with --mp3 downloads the audio choice', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-out-'))
  const log = mock.method(console, 'log', () => {})
  const err = mock.method(process.stderr, 'write', () => true)
  let seenArgs: string[] = []
  try {
    const outDir = path.join(tmp, 'musica')
    await runScriptable(
      'yt-dlp',
      [{url: 'https://example.com/v'}],
      {outDir, scriptable: 'mp3'},
      {
        probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
        download: async (opts: DownloadArgs & {ytdlp: string}) => {
          seenArgs = opts.choice.args
          return path.join(outDir, 'v.mp3')
        },
        findFfmpeg: async () => ({available: false}),
      },
    )
    assert.ok(seenArgs.includes('-x'), 'audio choice must extract')
    assert.ok(seenArgs.includes('mp3'), 'audio choice must target mp3')
  } finally {
    log.mock.restore()
    err.mock.restore()
    fs.rmSync(tmp, {recursive: true, force: true})
  }
})

const failedItem = (over: Partial<FailedItem> = {}): FailedItem => ({
  url: 'https://example.com/v',
  at: '2026-12-20T00:00:00.000Z',
  attempts: 1,
  reason: 'boom',
  logTail: [],
  ...over,
})

const fakeFailures = () => {
  const records: FailureDraft[] = []
  const cleared: string[] = []
  const failures: FailurePersistence = {
    load: async () => ({state: {schemaVersion: 1, items: []}}),
    record: async draft => {
      records.push(draft)
    },
    clear: async url => {
      cleared.push(url)
    },
  }
  return {failures, records, cleared}
}

test('runRetryAll replays a saved format, clears the row, and prints one line (7.3)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-retry-'))
  const log = mock.method(console, 'log', () => {})
  const err = mock.method(console, 'error', () => {})
  const write = mock.method(process.stderr, 'write', () => true)
  const {failures, records, cleared} = fakeFailures()
  let seenArgs: string[] = []
  try {
    const outDir = path.join(tmp, 'videos')
    const stored: DownloadChoice = {label: '720p · mp4', kind: 'video', args: ['-f', '18']}
    const item = failedItem({choice: stored})
    const outcome = await runRetryAll(
      'yt-dlp',
      [item],
      {outDir, failures, history: [item]},
      {
        probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
        download: async (opts: DownloadArgs & {ytdlp: string}) => {
          seenArgs = opts.choice.args
          return path.join(outDir, 'v.mp4')
        },
        findFfmpeg: async () => ({available: false}),
      },
    )
    assert.deepEqual(seenArgs.slice(0, 2), ['-f', '18'], 'the saved format replays instead of a fresh best')
    assert.deepEqual(outcome.errors, [])
    assert.deepEqual(cleared, [item.url], 'a success leaves the failed history')
    assert.deepEqual(records, [])
    assert.equal(log.mock.callCount(), 1, 'one result line per item')
    assert.match(String(log.mock.calls[0]?.arguments[0]), /✓ https:\/\/example\.com\/v → /)
  } finally {
    log.mock.restore()
    err.mock.restore()
    write.mock.restore()
    fs.rmSync(tmp, {recursive: true, force: true})
  }
})

test('runRetryAll probes a choiceless failure and clears it on success (7.3)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-retry-'))
  const log = mock.method(console, 'log', () => {})
  const err = mock.method(console, 'error', () => {})
  const write = mock.method(process.stderr, 'write', () => true)
  const {failures, records, cleared} = fakeFailures()
  let seenKind: string | undefined
  try {
    const outDir = path.join(tmp, 'videos')
    const item = failedItem()
    await runRetryAll(
      'yt-dlp',
      [item],
      {outDir, failures, history: [item]},
      {
        probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
        download: async (opts: DownloadArgs & {ytdlp: string}) => {
          seenKind = opts.choice.kind
          return path.join(outDir, 'v.mp4')
        },
        findFfmpeg: async () => ({available: false}),
      },
    )
    assert.equal(seenKind, 'video', 'a choiceless failure resolves through the best format')
    assert.deepEqual(cleared, [item.url])
    assert.deepEqual(records, [])
  } finally {
    log.mock.restore()
    err.mock.restore()
    write.mock.restore()
    fs.rmSync(tmp, {recursive: true, force: true})
  }
})

test('runRetryAll re-records a failure with attempts + 1 and the resolved format (7.3)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-retry-'))
  const log = mock.method(console, 'log', () => {})
  const err = mock.method(console, 'error', () => {})
  const write = mock.method(process.stderr, 'write', () => true)
  const {failures, records, cleared} = fakeFailures()
  try {
    const outDir = path.join(tmp, 'videos')
    const item = failedItem({attempts: 2, title: 'Un video'})
    const outcome = await runRetryAll(
      'yt-dlp',
      [item],
      {outDir, failures, history: [item]},
      {
        probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
        download: async () => {
          throw new Error('boom 403')
        },
        findFfmpeg: async () => ({available: false}),
      },
    )
    assert.ok(outcome.errors.length >= 1, 'the caller exits non-zero on any failure')
    assert.deepEqual(cleared, [])
    assert.equal(records.length, 1)
    assert.equal(records[0]?.url, item.url)
    assert.equal(records[0]?.attempts, 3, 'attempts grow by one per retry')
    assert.equal(records[0]?.title, 'Un video', 'the saved title survives the re-record')
    assert.equal(records[0]?.choice?.kind, 'video', 'the resolved format is saved for the next retry')
    assert.match(String(err.mock.calls[0]?.arguments[0]), /✗ https:\/\/example\.com\/v — .*boom 403/)
  } finally {
    log.mock.restore()
    err.mock.restore()
    write.mock.restore()
    fs.rmSync(tmp, {recursive: true, force: true})
  }
})

test('runScriptable threads aria2c, embed switches, template and jsRuntime into the download (8.2)', async () => {
  // the sequential driver dropped these between its options and the download
  // call — --aria2c and --template silently did nothing headless
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-out-'))
  const log = mock.method(console, 'log', () => {})
  const err = mock.method(process.stderr, 'write', () => true)
  let seen: (DownloadArgs & {ytdlp: string}) | undefined
  try {
    const outDir = path.join(tmp, 'videos')
    await runScriptable(
      'yt-dlp',
      [{url: 'https://example.com/v'}],
      {
        outDir,
        scriptable: 'best',
        aria2c: {available: true},
        embedThumbnail: true,
        embedSubs: false,
        sponsorblockMark: 'sponsor',
        filenameTemplate: '%(title)s',
        jsRuntime: 'node:/x/node',
        limitRate: '50K',
        concurrentFragments: 4,
        impersonate: 'chrome',
      },
      {
        probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
        download: async (opts: DownloadArgs & {ytdlp: string}) => {
          seen = opts
          return path.join(outDir, 'v.mp4')
        },
        findFfmpeg: async () => ({available: false}),
      },
    )
    assert.ok(seen, 'the download must run')
    assert.deepEqual(seen.aria2c, {available: true})
    assert.equal(seen.embedThumbnail, true)
    assert.equal(seen.embedSubs, false)
    assert.equal(seen.sponsorblockMark, 'sponsor')
    assert.equal(seen.filenameTemplate, '%(title)s')
    assert.equal(seen.jsRuntime, 'node:/x/node')
    assert.equal(seen.limitRate, '50K')
    assert.equal(seen.concurrentFragments, 4)
    assert.equal(seen.impersonate, 'chrome')
  } finally {
    log.mock.restore()
    err.mock.restore()
    fs.rmSync(tmp, {recursive: true, force: true})
  }
})

test('runScriptable warns before the first download when ffmpeg is missing (2.2)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-out-'))
  const log = mock.method(console, 'log', () => {})
  const calls: string[] = []
  const err = mock.method(process.stderr, 'write', (chunk: unknown) => {
    calls.push(String(chunk))
    return true
  })
  try {
    const outDir = path.join(tmp, 'videos')
    await runScriptable(
      'yt-dlp',
      [{url: 'https://example.com/v'}],
      {outDir, scriptable: 'best'},
      {
        probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
        download: async () => {
          calls.push('download')
          return path.join(outDir, 'v.mp4')
        },
        findFfmpeg: async () => ({available: false}),
      },
    )
    const firstDownload = calls.indexOf('download')
    const warning = calls.findIndex(line =>
      /ffmpeg (no está disponible|no encontrado|not available|not found)/i.test(line),
    )
    assert.notEqual(warning, -1, 'the missing requirement must be named on stderr')
    assert.ok(warning < firstDownload, 'the warning must land before the download starts')
  } finally {
    log.mock.restore()
    err.mock.restore()
    fs.rmSync(tmp, {recursive: true, force: true})
  }
})

test('runQueue threads resume, cookies, embedMetadata and subs into probe and download', async () => {
  let seenProbeAccess: Access | undefined
  let seenDownload: DownloadArgs | undefined
  const outcome = await runQueue(
    [{url: 'https://example.com/v'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: true, location: '/usr/bin/ffmpeg'},
      resume: true,
      access: {cookies: '/tmp/cookies.txt'},
      embedMetadata: true,
      subs: 'es,en',
      choiceFor: () => choice,
    },
    {
      probe: async (_ytdlp, _url, _signal, access) => {
        seenProbeAccess = access
        return {info: info(), infoJsonPath: '/tmp/info.json'}
      },
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        seenDownload = opts
        return '/tmp/Downloads/video.mp4'
      },
    },
  )
  assert.equal(outcome.filepaths.length, 1)
  assert.equal(seenProbeAccess?.cookies, '/tmp/cookies.txt', 'probe must receive cookies for auth')
  assert.equal(seenDownload?.resume, true, 'download must receive resume')
  assert.equal(seenDownload?.access?.cookies, '/tmp/cookies.txt', 'download must receive cookies')
  assert.equal(seenDownload?.embedMetadata, true, 'download must receive embedMetadata')
  assert.equal(seenDownload?.subs, 'es,en', 'download must receive subs')
})

test('runQueue threads noUpdate into probe and download (REQ-022)', async () => {
  let seenProbeNoUpdate: boolean | undefined
  let seenDownloadNoUpdate: boolean | undefined
  const outcome = await runQueue(
    [{url: 'https://example.com/v'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      noUpdate: true,
      choiceFor: () => choice,
    },
    {
      probe: async (_ytdlp, _url, _signal, _cookies, noUpdate) => {
        seenProbeNoUpdate = noUpdate
        return {info: info(), infoJsonPath: '/tmp/info.json'}
      },
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        seenDownloadNoUpdate = opts.noUpdate
        return '/tmp/Downloads/video.mp4'
      },
    },
  )
  assert.equal(outcome.filepaths.length, 1)
  assert.equal(seenProbeNoUpdate, true, 'probe must receive noUpdate for stale-warning suppression')
  assert.equal(seenDownloadNoUpdate, true, 'download must receive noUpdate')
})

test('runScriptable threads resume, cookies, embedMetadata and subs into the queue driver', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-out-'))
  const log = mock.method(console, 'log', () => {})
  let seenProbeAccess: Access | undefined
  let seenDownload: DownloadArgs | undefined
  try {
    const outDir = path.join(tmp, 'videos')
    await runScriptable(
      'yt-dlp',
      [{url: 'https://example.com/v'}],
      {outDir, scriptable: 'best', resume: true, access: {cookies: '/tmp/cookies.txt'}, embedMetadata: true, subs: 'es,en'},
      {
        probe: async (_ytdlp, _url, _signal, access) => {
          seenProbeAccess = access
          return {info: info(), infoJsonPath: '/tmp/info.json'}
        },
        download: async (opts: DownloadArgs & {ytdlp: string}) => {
          seenDownload = opts
          return path.join(outDir, 'v.mp4')
        },
        findFfmpeg: async () => ({available: true}),
      },
    )
    assert.equal(seenProbeAccess?.cookies, '/tmp/cookies.txt', 'scriptable probe must receive cookies')
    assert.equal(seenDownload?.resume, true, 'scriptable download must receive resume')
    assert.equal(seenDownload?.access?.cookies, '/tmp/cookies.txt', 'scriptable download must receive cookies')
    assert.equal(seenDownload?.embedMetadata, true, 'scriptable download must receive embedMetadata')
    assert.equal(seenDownload?.subs, 'es,en', 'scriptable download must receive subs')
  } finally {
    log.mock.restore()
    fs.rmSync(tmp, {recursive: true, force: true})
  }
})

test('runQueue threads retries/retrySleep/socketTimeout/archive/breakOnExisting into probe and download (P1 wiring)', async () => {
  let seenProbeExtra: unknown
  let seenDownload: DownloadArgs | undefined
  const outcome = await runQueue(
    [{url: 'https://example.com/v'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      retries: 5,
      fragmentRetries: 7,
      retrySleep: 'fragment:exp=1:20',
      socketTimeout: 15,
      downloadArchive: '/tmp/a.txt',
      breakOnExisting: true,
      choiceFor: () => choice,
    },
    {
      probe: async (_ytdlp, _url, _signal, _cookies, _noUpdate, extra) => {
        seenProbeExtra = extra
        return {info: info(), infoJsonPath: '/tmp/info.json'}
      },
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        seenDownload = opts
        return '/tmp/Downloads/video.mp4'
      },
    },
  )
  assert.equal(outcome.filepaths.length, 1)
  const extra = seenProbeExtra as {retries:number; fragmentRetries:number; retrySleep:string; socketTimeout:number; downloadArchive:string; breakOnExisting:boolean}
  assert.equal(extra.retries, 5)
  assert.equal(extra.fragmentRetries, 7)
  assert.equal(extra.retrySleep, 'fragment:exp=1:20')
  assert.equal(extra.socketTimeout, 15)
  assert.equal(extra.downloadArchive, '/tmp/a.txt')
  assert.equal(extra.breakOnExisting, true)
  assert.equal(seenDownload?.retries, 5)
  assert.equal(seenDownload?.fragmentRetries, 7)
  assert.equal(seenDownload?.retrySleep, 'fragment:exp=1:20')
  assert.equal(seenDownload?.socketTimeout, 15)
  assert.equal(seenDownload?.downloadArchive, '/tmp/a.txt')
  assert.equal(seenDownload?.breakOnExisting, true)
  // verify ytdlp argv actually contains custom values
  const {buildDownloadArgs} = await import('./ytdlp.js')
  const argv = buildDownloadArgs(seenDownload as DownloadArgs)
  assert.equal(argv[argv.indexOf('--retries') + 1], '5')
  assert.equal(argv[argv.indexOf('--fragment-retries') + 1], '7')
  assert.equal(argv[argv.indexOf('--retry-sleep') + 1], 'fragment:exp=1:20')
  assert.equal(argv[argv.indexOf('--socket-timeout') + 1], '15')
  assert.equal(argv[argv.indexOf('--download-archive') + 1], '/tmp/a.txt')
  assert.ok(argv.includes('--break-on-existing'))
})

test('buildDownloadArgs guards --break-on-existing without archive (P2)', async () => {
  const {buildDownloadArgs} = await import('./ytdlp.js')
  const argv = buildDownloadArgs({
    url: 'https://example.com/v',
    choice,
    outDir: '/tmp/Downloads',
    ffmpeg: {available: false},
    breakOnExisting: true,
  } as DownloadArgs)
  assert.ok(!argv.includes('--break-on-existing'), 'breakOnExisting without archive must not emit flag')
})

// ── parallelQueue driver (T3a: cap-3 FIFO pool, cancelAll) ──

const pqChoice: DownloadChoice = {label: '1080p · mp4', kind: 'video', args: ['-f', 'bv*+ba/b']}

// flushes every pending microtask plus a macrotask boundary — enough for a
// chain of fake-async probe → choiceFor → download → task settle to complete
async function flush(): Promise<void> {
  await new Promise(resolve => setImmediate(resolve))
  await new Promise(resolve => setImmediate(resolve))
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return {promise, resolve, reject}
}
type Deferred<T> = ReturnType<typeof deferred<T>>

type PqOverrides = Partial<{
  cap: number
  choiceFor: ParallelQueueOptions['choiceFor']
  onItemState: ParallelQueueOptions['onItemState']
  onTitle: ParallelQueueOptions['onTitle']
  onProgress: ParallelQueueOptions['onProgress']
  onAllDone: ParallelQueueOptions['onAllDone']
  onItemError: ParallelQueueOptions['onItemError']
  onItemChoice: ParallelQueueOptions['onItemChoice']
  aria2c: ParallelQueueOptions['aria2c']
  embedThumbnail: ParallelQueueOptions['embedThumbnail']
  embedSubs: ParallelQueueOptions['embedSubs']
  sponsorblockMark: ParallelQueueOptions['sponsorblockMark']
  jsRuntime: ParallelQueueOptions['jsRuntime']
  limitRate: ParallelQueueOptions['limitRate']
  concurrentFragments: ParallelQueueOptions['concurrentFragments']
  impersonate: ParallelQueueOptions['impersonate']
  onNetworkHold: ParallelQueueOptions['onNetworkHold']
  held: boolean
  maxRetryAttempts: number
}>

function makeParallelQueue(deps: QueueDeps, overrides: PqOverrides = {}): ParallelQueue {
  return createParallelQueue({
    ytdlp: 'yt-dlp',
    outDir: '/tmp/Downloads',
    ffmpeg: {available: false},
    choiceFor: () => pqChoice,
    onItemState: () => {},
    onTitle: () => {},
    onProgress: () => {},
    onAllDone: () => {},
    ...overrides,
    deps,
  })
}

test('parallelQueue threads aria2c, embed switches, sponsorblock mark and jsRuntime into the download', async () => {
  // these four used to die between the parallel driver's options and the
  // download call — playlists honored them, single downloads never did
  let seen: (DownloadArgs & {ytdlp: string}) | undefined
  const queue = makeParallelQueue(
    {
      probe: async (_ytdlp, url) => ({info: info(url), infoJsonPath: `/tmp/${url}.json`}),
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        seen = opts
        return '/tmp/Downloads/v.mp4'
      },
      sleep: async () => {},
    },
    {
      aria2c: {available: true},
      embedThumbnail: true,
      embedSubs: false,
      sponsorblockMark: 'sponsor',
      jsRuntime: 'node:/x/node',
      limitRate: '50K',
      concurrentFragments: 4,
      impersonate: 'chrome',
    },
  )
  queue.start({url: 'https://a.example/v'})
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.ok(seen, 'the download must run')
  assert.deepEqual(seen.aria2c, {available: true})
  assert.equal(seen.embedThumbnail, true)
  assert.equal(seen.embedSubs, false)
  assert.equal(seen.sponsorblockMark, 'sponsor')
  assert.equal(seen.jsRuntime, 'node:/x/node')
  assert.equal(seen.limitRate, '50K')
  assert.equal(seen.concurrentFragments, 4)
  assert.equal(seen.impersonate, 'chrome')
})

test('parallelQueue reports the reason per item, not only at the end of the run', async () => {
  const reasons: Array<[string, string]> = []
  const queue = makeParallelQueue(
    {
      probe: async (_ytdlp, url) => ({info: info(url), infoJsonPath: `/tmp/${url}.json`}),
      download: async () => {
        throw new Error('ERROR: [youtube] x: Video unavailable')
      },
      sleep: async () => {},
    },
    {
      maxRetryAttempts: 1,
      onItemError: (itemId, message) => reasons.push([itemId, message]),
    },
  )
  queue.start({url: 'https://a.example/v'})
  assert.equal(reasons.length, 0)
  await new Promise(resolve => setTimeout(resolve, 30))
  // the pool assigns its own ids; what matters is that a reason arrives for
  // the item that failed, before the run's aggregate
  assert.equal(reasons.length, 1)
  assert.match(reasons[0]?.[1] ?? '', /Video unavailable/)
})

test('parallelQueue runs at most 3 items concurrently, starting queued items FIFO as slots free (REQ-par-002)', async () => {
  const urls = [
    'https://a.example/v',
    'https://b.example/v',
    'https://c.example/v',
    'https://d.example/v',
    'https://e.example/v',
  ]
  const started: string[] = []
  const gates = new Map<string, Deferred<string>>()
  const statuses: string[] = []
  let inFlight = 0
  let maxInFlight = 0
  const queue = makeParallelQueue(
    {
      probe: async (_ytdlp, url) => ({info: info(url), infoJsonPath: `/tmp/${url}.json`}),
      download: (opts: DownloadArgs & {ytdlp: string}) => {
        started.push(opts.url)
        inFlight++
        maxInFlight = Math.max(maxInFlight, inFlight)
        const gate = deferred<string>()
        gates.set(opts.url, gate)
        return gate.promise.then(fp => {
          inFlight--
          return fp
        })
      },
    },
    {onItemState: (itemId, status) => statuses.push(`${itemId}:${status}`)},
  )
  for (const url of urls) queue.start({url})
  await flush()
  assert.deepEqual(started, urls.slice(0, 3), 'exactly 3 items must start immediately')
  assert.equal(inFlight, 3)
  assert.equal(maxInFlight, 3, 'concurrency must never exceed the cap')
  assert.equal(queue.hasActive(), true)
  assert.ok(statuses.includes('item-0:probing'), 'running items must emit probing')
  assert.ok(statuses.includes('item-3:queued'), '4th item must stay queued beyond the cap')
  assert.ok(statuses.includes('item-4:queued'), '5th item must stay queued beyond the cap')

  gates.get(urls[0])!.resolve('/tmp/Downloads/a.mp4')
  await flush()
  assert.deepEqual(started, urls.slice(0, 4), '4th item must start FIFO when the first slot frees')
  assert.equal(inFlight, 3)

  gates.get(urls[1])!.resolve('/tmp/Downloads/b.mp4')
  await flush()
  assert.deepEqual(started, urls, '5th item must start FIFO when the second slot frees')
  assert.equal(inFlight, 3)

  gates.get(urls[2])!.resolve('/tmp/Downloads/c.mp4')
  gates.get(urls[3])!.resolve('/tmp/Downloads/d.mp4')
  gates.get(urls[4])!.resolve('/tmp/Downloads/e.mp4')
  await flush()
  assert.equal(inFlight, 0)
  assert.equal(queue.hasActive(), false)
  assert.ok(statuses.includes('item-0:done'), 'completed items must emit done')
  const outcome = queue.currentOutcome()
  assert.deepEqual(outcome.filepaths, [
    '/tmp/Downloads/a.mp4',
    '/tmp/Downloads/b.mp4',
    '/tmp/Downloads/c.mp4',
    '/tmp/Downloads/d.mp4',
    '/tmp/Downloads/e.mp4',
  ])
  assert.equal(outcome.cancelled, false)
})

test('parallelQueue: a per-item cancel stops only that item — siblings continue (REQ-par-003)', async () => {
  const downloads: string[] = []
  const queue = makeParallelQueue(
    {
      probe: async (_ytdlp, url) => ({info: info(url), infoJsonPath: `/tmp/${url}.json`}),
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        downloads.push(opts.url)
        return opts.url.includes('a.example') ? 'a.mp4' : 'c.mp4'
      },
    },
    {
      choiceFor: videoInfo => (videoInfo.title === 'https://b.example/v' ? 'cancel' : pqChoice),
    },
  )
  queue.start({url: 'https://a.example/v'})
  queue.start({url: 'https://b.example/v'})
  queue.start({url: 'https://c.example/v'})
  await flush()
  assert.deepEqual(
    downloads,
    ['https://a.example/v', 'https://c.example/v'],
    'the cancelled item must never download, siblings must run',
  )
  assert.equal(queue.hasActive(), false)
  const outcome = queue.currentOutcome()
  assert.deepEqual(outcome.filepaths, ['a.mp4', 'c.mp4'])
  assert.equal(outcome.errors.length, 0)
})

test('parallelQueue: one item failure does not cascade — siblings finish (REQ-par-003)', async () => {
  const queue = makeParallelQueue({
    probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
    download: async (opts: DownloadArgs & {ytdlp: string}) => {
      if (opts.url.includes('b.example')) throw new Error('b roto')
      return opts.url.includes('a.example') ? 'a.mp4' : 'c.mp4'
    },
    // no real backoff wait — the failing sibling retries its 3 attempts fast
    sleep: async () => {},
  })
  queue.start({url: 'https://a.example/v'})
  queue.start({url: 'https://b.example/v'})
  queue.start({url: 'https://c.example/v'})
  await flush()
  assert.equal(queue.hasActive(), false)
  const outcome = queue.currentOutcome()
  assert.deepEqual(outcome.filepaths, ['a.mp4', 'c.mp4'])
  assert.equal(outcome.errors.length, 1)
  assert.match(outcome.errors[0]!, /b roto/)
  assert.equal(outcome.cancelled, false)
})

test('parallelQueue cancelAll aborts running items, queued never start, cleanup keeps .part (REQ-par-010/011)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-pq-'))
  try {
    const started: string[] = []
    const running: Array<{url: string; signal?: AbortSignal; dest: string}> = []
    let markAbortHandled!: () => void
    const abortHandled = new Promise<void>(resolve => {
      markAbortHandled = resolve
    })
    const queue = makeParallelQueue({
      probe: async (_ytdlp, url) => ({info: info(url), infoJsonPath: path.join(tmp, 'info.json')}),
      download: (opts: DownloadArgs & {ytdlp: string}, _handlers, signal) => {
        started.push(opts.url)
        const dest = path.join(
          tmp,
          opts.url.includes('a.example') ? 'a.mp4' : opts.url.includes('b.example') ? 'b.mp4' : 'c.mp4',
        )
        // soft cancel (signal.aborted) keeps .part/.ytdl so a later --continue
        // can resume (REQ-par-011) — the real download does NOT hard-delete here
        fs.writeFileSync(`${dest}.part`, 'partial')
        fs.writeFileSync(`${dest}.ytdl`, 'meta')
        running.push({url: opts.url, signal, dest})
        return new Promise<string>((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            markAbortHandled()
            reject(new Error('Descarga cancelada.'))
          })
        })
      },
    })
    for (const url of [
      'https://a.example/v',
      'https://b.example/v',
      'https://c.example/v',
      'https://d.example/v',
      'https://e.example/v',
    ]) {
      queue.start({url})
    }
    await flush()
    assert.equal(started.length, 3, 'cap 3 before cancel')
    queue.cancelAll()
    await abortHandled
    await flush()
    assert.equal(started.length, 3, 'queued items must never start after cancelAll (REQ-par-010)')
    assert.equal(queue.hasActive(), false, 'pool must drain after cancelAll')
    const outcome = queue.currentOutcome()
    assert.equal(outcome.cancelled, true)
    assert.equal(outcome.aborted, true)
    assert.equal(running.length, 3)
    for (const record of running) {
      assert.equal(record.signal?.aborted, true, `running item ${record.url} must be aborted`)
      // soft cancel keeps the partial + resume metadata so --continue can resume
      // (REQ-par-011); the queue must not hard-delete on a cancel
      assert.ok(fs.existsSync(`${record.dest}.part`), `${record.dest}.part must be kept for resume (REQ-par-011)`)
      assert.ok(fs.existsSync(`${record.dest}.ytdl`), `${record.dest}.ytdl must be kept for resume (REQ-par-011)`)
    }
  } finally {
    fs.rmSync(tmp, {recursive: true, force: true})
  }
})

test('parallelQueue cancelAll on an empty pool is safe and still marks the outcome cancelled', async () => {
  const queue = makeParallelQueue({
    probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
  })
  queue.cancelAll()
  assert.equal(queue.hasActive(), false)
  const outcome = queue.currentOutcome()
  assert.equal(outcome.cancelled, true)
  assert.equal(outcome.aborted, true)
  assert.deepEqual(outcome.filepaths, [])
  assert.deepEqual(outcome.errors, [])
})

test('parallelQueue and runQueue are isolated — a parallel run leaves no state for a sequential run (REQ-par-022 s2)', async () => {
  const pqStarted: string[] = []
  const pqGates = new Map<string, Deferred<string>>()
  const pq = createParallelQueue({
    ytdlp: 'yt-dlp',
    outDir: '/tmp/Downloads',
    ffmpeg: {available: false},
    choiceFor: () => pqChoice,
    onItemState: () => {},
    onTitle: () => {},
    onProgress: () => {},
    onAllDone: () => {},
    deps: {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: (opts: DownloadArgs & {ytdlp: string}) => {
        pqStarted.push(opts.url)
        const gate = deferred<string>()
        pqGates.set(opts.url, gate)
        return gate.promise
      },
    },
  })
  const pqUrls = ['https://p1.example/v', 'https://p2.example/v', 'https://p3.example/v', 'https://p4.example/v']
  for (const url of pqUrls) pq.start({url})
  await flush()
  assert.equal(pqStarted.length, 3)
  for (const url of [...pqStarted]) pqGates.get(url)!.resolve(`/tmp/Downloads/${url.split('//')[1]}.mp4`)
  await flush()
  assert.equal(pqStarted.length, 4, '4th item must start FIFO after the first three complete')
  pqGates.get(pqUrls[3])!.resolve('/tmp/Downloads/p4.example/v.mp4')
  await flush()
  assert.equal(pq.hasActive(), false)
  assert.equal(pq.currentOutcome().filepaths.length, 4)

  // the sequential run after the parallel one must behave byte-identically
  const seqCalls: string[] = []
  const seqOutcome = await runQueue(
    [{url: 'https://x.example/v'}, {url: 'https://y.example/v'}],
    {ytdlp: 'yt-dlp', outDir: '/tmp/Downloads', ffmpeg: {available: false}, choiceFor: () => pqChoice},
    {
      probe: async (_ytdlp, url) => {
        seqCalls.push(`probe:${url}`)
        return {info: info(), infoJsonPath: '/tmp/info.json'}
      },
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        seqCalls.push(`download:${opts.url}`)
        return opts.url.includes('x.example') ? 'x.mp4' : 'y.mp4'
      },
    },
  )
  assert.deepEqual(seqCalls, [
    'probe:https://x.example/v',
    'download:https://x.example/v',
    'probe:https://y.example/v',
    'download:https://y.example/v',
  ])
  assert.deepEqual(seqOutcome.filepaths, ['x.mp4', 'y.mp4'])
  assert.equal(seqOutcome.cancelled, false)
  assert.equal(pq.currentOutcome().filepaths.length, 4, 'parallel outcome must survive the sequential run')
  assert.equal(pq.hasActive(), false)
})

// ── parallelQueue T3b: onAllDone aggregation, picker deferral, playlist slot ──

test('parallelQueue fires onAllDone exactly once when drained, aggregating every item (REQ-par-004)', async () => {
  const urls = ['a', 'b', 'c', 'd', 'e'].map(host => `https://${host}.example/v`)
  const gates = new Map<string, Deferred<string>>()
  const doneCalls: DoneInfo[] = []
  let inFlight = 0
  const queue = makeParallelQueue(
    {
      probe: async (_ytdlp, url) => ({info: info(url), infoJsonPath: `/tmp/${url}.json`}),
      download: (opts: DownloadArgs & {ytdlp: string}) => {
        inFlight++
        const gate = deferred<string>()
        gates.set(opts.url, gate)
        return gate.promise.then(fp => {
          inFlight--
          return fp
        })
      },
    },
    {onAllDone: done => doneCalls.push(done)},
  )
  for (const url of urls) queue.start({url})
  await flush()
  for (const url of urls.slice(0, 3)) gates.get(url)!.resolve(`/tmp/Downloads/${url.split('//')[1]}.mp4`)
  await flush()
  assert.equal(doneCalls.length, 0, 'onAllDone must not fire while items still run')
  gates.get(urls[3])!.resolve('/tmp/Downloads/d.example/v.mp4')
  gates.get(urls[4])!.resolve('/tmp/Downloads/e.example/v.mp4')
  await flush()
  assert.equal(inFlight, 0)
  assert.equal(queue.hasActive(), false)
  assert.equal(doneCalls.length, 1, 'onAllDone must fire exactly once across multiple pump cycles')
  assert.deepEqual(doneCalls[0]!.filepaths, [
    '/tmp/Downloads/a.example/v.mp4',
    '/tmp/Downloads/b.example/v.mp4',
    '/tmp/Downloads/c.example/v.mp4',
    '/tmp/Downloads/d.example/v.mp4',
    '/tmp/Downloads/e.example/v.mp4',
  ])
  assert.equal(doneCalls[0]!.errors.length, 0)
  assert.equal(doneCalls[0]!.cancelled, false)
  assert.equal(doneCalls[0]!.aborted, false)

  // one-shot: a new item after drain must not re-fire onAllDone
  queue.start({url: 'https://f.example/v'})
  await flush()
  gates.get('https://f.example/v')!.resolve('/tmp/Downloads/f.example/v.mp4')
  await flush()
  assert.equal(queue.hasActive(), false)
  assert.equal(doneCalls.length, 1, 'onAllDone must never fire twice for one queue')
})

test('parallelQueue: a throwing onAllDone is swallowed by the pump — no unhandled rejection leaks (C2)', async () => {
  let doneFired = false
  const queue = makeParallelQueue(
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: async () => '/tmp/a.mp4',
    },
    {
      onAllDone: () => {
        doneFired = true
        throw new Error('onAllDone boom')
      },
    },
  )
  queue.start({url: 'https://a.example/v'})
  await flush()
  assert.equal(doneFired, true, 'onAllDone must still fire (then throw)')
  assert.equal(queue.hasActive(), false, 'the pool must drain despite the throw')
  const outcome = queue.currentOutcome()
  assert.deepEqual(outcome.filepaths, ['/tmp/a.mp4'], 'the item result must survive the onAllDone throw')
  assert.equal(outcome.errors.length, 0, 'the onAllDone throw must not pollute item-level errors')
})

test('parallelQueue defers onAllDone while a pick pends, firing after the pick settles with its result (REQ-par-017)', async () => {
  let resolvePick!: (value: DownloadChoice | 'cancel') => void
  const pick = new Promise<DownloadChoice | 'cancel'>(resolve => {
    resolvePick = resolve
  })
  let pickedTitle = ''
  const doneCalls: DoneInfo[] = []
  const statuses: string[] = []
  const queue = makeParallelQueue(
    {
      probe: async (_ytdlp, url) => ({info: info(url), infoJsonPath: `/tmp/${url}.json`}),
      download: async (opts: DownloadArgs & {ytdlp: string}) =>
        opts.url.includes('a.example') ? 'a.mp4' : 'b.mp4',
    },
    {
      choiceFor: videoInfo => {
        if (videoInfo.title === 'https://b.example/v') {
          pickedTitle = videoInfo.title
          return pick
        }
        return pqChoice
      },
      onItemState: (itemId, status) => statuses.push(`${itemId}:${status}`),
      onAllDone: done => doneCalls.push(done),
    },
  )
  queue.start({url: 'https://a.example/v'})
  queue.start({url: 'https://b.example/v'})
  await flush()
  assert.equal(pickedTitle, 'https://b.example/v', 'b must be sitting on the open picker')
  assert.equal(queue.pendingPicks(), 1, 'one picker must be open')
  assert.equal(doneCalls.length, 0, 'done must defer while a pick pends')
  assert.equal(queue.hasActive(), true, 'the picking item still holds its slot')
  assert.ok(statuses.includes('item-1:picking'))

  resolvePick(pqChoice)
  await flush()
  assert.equal(queue.pendingPicks(), 0, 'the pick counter must settle after resolution')
  assert.equal(queue.hasActive(), false)
  assert.equal(doneCalls.length, 1, 'done must fire once the pick settles')
  assert.deepEqual(doneCalls[0]!.filepaths, ['a.mp4', 'b.mp4'], 'the picked item result must be included')
  assert.equal(doneCalls[0]!.cancelled, false)
})

test('parallelQueue defers done while a pick pends and drains after the picker cancels that item (REQ-par-009/017)', async () => {
  let resolvePick!: (value: DownloadChoice | 'cancel') => void
  const pick = new Promise<DownloadChoice | 'cancel'>(resolve => {
    resolvePick = resolve
  })
  const downloads: string[] = []
  const doneCalls: DoneInfo[] = []
  const queue = makeParallelQueue(
    {
      probe: async (_ytdlp, url) => ({info: info(url), infoJsonPath: `/tmp/${url}.json`}),
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        downloads.push(opts.url)
        return opts.url.includes('a.example') ? 'a.mp4' : 'c.mp4'
      },
    },
    {
      choiceFor: videoInfo => (videoInfo.title === 'https://b.example/v' ? pick : pqChoice),
      onAllDone: done => doneCalls.push(done),
    },
  )
  queue.start({url: 'https://a.example/v'})
  queue.start({url: 'https://b.example/v'})
  queue.start({url: 'https://c.example/v'})
  await flush()
  assert.equal(queue.pendingPicks(), 1)
  assert.equal(doneCalls.length, 0, 'done must defer while the picker is open')
  resolvePick('cancel') // esc on the picker — only b cancels (REQ-par-009)
  await flush()
  assert.deepEqual(downloads, ['https://a.example/v', 'https://c.example/v'], 'only the picked item must cancel')
  assert.equal(queue.pendingPicks(), 0)
  assert.equal(queue.hasActive(), false)
  assert.equal(doneCalls.length, 1, 'done must fire after the picker cancels the pending item')
  assert.deepEqual(doneCalls[0]!.filepaths, ['a.mp4', 'c.mp4'])
  assert.equal(doneCalls[0]!.cancelled, false, 'an item-level cancel must not mark the whole run cancelled')
})

// H2 regression (queue-side invariant): after a picker-cancel returns the user
// to input (stayOnInputRef=true), a sibling item reaching picking must not
// park the run on an invisible picker.  The app fix always renders the next
// picker (so its choiceFor resolves), but the queue must also drain whenever
// picker promises settle in ANY order — here: ESC on item A, then item B's
// picker settles immediately (cancelled before it ever downloads).
test('parallelQueue drains when a picker cancel is followed by an auto-cancel on the next picker (H2 regression)', async () => {
  let resolveAPick!: (value: DownloadChoice | 'cancel') => void
  const aPick = new Promise<DownloadChoice | 'cancel'>(resolve => {
    resolveAPick = resolve
  })
  const doneCalls: DoneInfo[] = []
  const queue = makeParallelQueue(
    {
      probe: async (_ytdlp, url) => ({info: info(url), infoJsonPath: `/tmp/${url}.json`}),
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        return opts.url.includes('a.example') ? 'a.mp4' : 'b.mp4'
      },
    },
    {
      choiceFor: videoInfo =>
        // item A: deferred picker (user sees it, then ESCs)
        videoInfo.title === 'https://a.example/v' ? aPick
        // item B: auto-cancel (simulates app fix: user went home,
        // next picker resolves immediately without rendering)
        : 'cancel',
      onAllDone: done => doneCalls.push(done),
    },
  )
  queue.start({url: 'https://a.example/v'})
  queue.start({url: 'https://b.example/v'})
  await flush()
  assert.equal(queue.pendingPicks(), 1, 'a picker must be open for item A')
  assert.equal(doneCalls.length, 0, 'done must defer while pickers are open')

  // item B's picker auto-resolves immediately (H2 app fix behavior)
  await flush()

  // A's picker is still open — only cancel A now
  resolveAPick('cancel')
  await flush()
  assert.equal(queue.pendingPicks(), 0)
  assert.equal(doneCalls.length, 1, 'onAllDone must fire after all pickers resolve')
  // both items were cancelled (A by ESC, B by auto-cancel) — no downloads
  assert.deepEqual(doneCalls[0]!.filepaths, [])
  assert.equal(doneCalls[0]!.cancelled, false, 'item-level cancels must not mark the whole run cancelled')
})

test('parallelQueue playlist holds exactly 1 slot, entries sequential, queued videos start mid-iteration (REQ-par-012/013)', async () => {
  const started: string[] = []
  const playlistEntries: number[] = []
  let playlistInFlight = 0
  let maxPlaylistInFlight = 0
  let totalInFlight = 0
  let maxTotalInFlight = 0
  const gates = new Map<string, Deferred<string>>()
  const doneCalls: DoneInfo[] = []
  const queue = makeParallelQueue(
    {
      probe: async (_ytdlp, url) =>
        url.includes('pl.example')
          ? {info: {title: 'pl', playlist_id: 'PL1', playlist_count: 5}, infoJsonPath: '/tmp/pl.json'}
          : {info: info(url), infoJsonPath: `/tmp/${url}.json`},
      download: (opts: DownloadArgs & {ytdlp: string}) => {
        started.push(opts.url)
        totalInFlight++
        maxTotalInFlight = Math.max(maxTotalInFlight, totalInFlight)
        const key = opts.playlist ? `pl:${opts.playlistIndex}` : opts.url
        if (opts.playlist) {
          playlistEntries.push(opts.playlistIndex!)
          playlistInFlight++
          maxPlaylistInFlight = Math.max(maxPlaylistInFlight, playlistInFlight)
        }
        const gate = deferred<string>()
        gates.set(key, gate)
        return gate.promise.then(fp => {
          totalInFlight--
          if (opts.playlist) playlistInFlight--
          return fp
        })
      },
    },
    {
      choiceFor: videoInfo => (videoInfo.title === 'pl' ? playlistChoice : pqChoice),
      onAllDone: done => doneCalls.push(done),
    },
  )
  queue.start({url: 'https://pl.example/pl'})
  queue.start({url: 'https://v1.example/v'})
  queue.start({url: 'https://v2.example/v'})
  queue.start({url: 'https://v3.example/v'})
  await flush()
  assert.deepEqual(playlistEntries, [1], 'the playlist task must start its first entry')
  assert.equal(maxTotalInFlight, 3, 'playlist task + 2 videos must use all 3 slots (REQ-par-012)')
  assert.equal(maxPlaylistInFlight, 1, 'playlist entries must never be concurrent')

  // v1 finishes → the queued v3 starts while the playlist entry 1 is still in flight (REQ-par-013)
  gates.get('https://v1.example/v')!.resolve('/tmp/v1.mp4')
  await flush()
  assert.ok(started.includes('https://v3.example/v'), 'a queued video must start while the playlist iterates')
  assert.deepEqual(playlistEntries, [1], 'the playlist task must still be on entry 1')

  gates.get('https://v2.example/v')!.resolve('/tmp/v2.mp4')
  gates.get('https://v3.example/v')!.resolve('/tmp/v3.mp4')
  await flush()
  for (let i = 1; i <= 5; i++) {
    gates.get(`pl:${i}`)!.resolve(`/tmp/pl-${i}.mp4`)
    await flush()
  }
  assert.deepEqual(playlistEntries, [1, 2, 3, 4, 5], 'entries must download strictly in order, one at a time')
  assert.equal(maxPlaylistInFlight, 1)
  assert.equal(maxTotalInFlight, 3)
  assert.equal(queue.hasActive(), false)
  assert.equal(doneCalls.length, 1)
  assert.equal(doneCalls[0]!.filepaths.length, 8, '5 playlist entries + 3 videos must aggregate')
})

test('parallelQueue renders a cancelled item as "cancelled", not "error"', async () => {
  const statuses: string[] = []
  const queue = makeParallelQueue(
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: async () => '/tmp/a.mp4',
    },
    {
      choiceFor: () => 'cancel',
      onItemState: (itemId, status) => statuses.push(`${itemId}:${status}`),
    },
  )
  queue.start({url: 'https://a.example/v'})
  await flush()
  assert.ok(statuses.includes('item-0:cancelled'), 'a cancelled item must emit cancelled, not error')
  assert.ok(!statuses.includes('item-0:error'), 'a pure cancel must never render as error')
})

test('parallelQueue aggregates every item error, not only the first (REQ-par-016)', async () => {
  const doneCalls: DoneInfo[] = []
  const queue = makeParallelQueue(
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        if (opts.url.includes('b.example')) throw new Error('b roto')
        if (opts.url.includes('c.example')) throw new Error('c roto')
        return 'a.mp4'
      },
      // failing siblings retry 3 unbacked attempts so errors aggregate fast
      sleep: async () => {},
    },
    {onAllDone: done => doneCalls.push(done)},
  )
  queue.start({url: 'https://a.example/v'})
  queue.start({url: 'https://b.example/v'})
  queue.start({url: 'https://c.example/v'})
  await flush()
  assert.equal(queue.hasActive(), false)
  const outcome = queue.currentOutcome()
  assert.deepEqual(outcome.filepaths, ['a.mp4'])
  assert.equal(outcome.errors.length, 2, 'both failing items must contribute their error')
  assert.ok(outcome.errors.some(error => error.includes('b roto')))
  assert.ok(outcome.errors.some(error => error.includes('c roto')))
  assert.equal(doneCalls.length, 1)
  assert.equal(doneCalls[0]!.errors.length, 2, 'done must carry every error, not only errors[0]')
})

test('parallelQueue clamps cap 0 to 1 — never runs with zero concurrency (C5)', async () => {
  const urls = ['https://a.example/v', 'https://b.example/v', 'https://c.example/v']
  const started: string[] = []
  const gates = new Map<string, Deferred<string>>()
  let inFlight = 0
  let maxInFlight = 0
  const queue = makeParallelQueue(
    {
      probe: async (_ytdlp, url) => ({info: info(url), infoJsonPath: `/tmp/${url}.json`}),
      download: (opts: DownloadArgs & {ytdlp: string}) => {
        started.push(opts.url)
        inFlight++
        maxInFlight = Math.max(maxInFlight, inFlight)
        const gate = deferred<string>()
        gates.set(opts.url, gate)
        return gate.promise.then(fp => {
          inFlight--
          return fp
        })
      },
    },
    {cap: 0},
  )
  for (const url of urls) queue.start({url})
  await flush()
  assert.deepEqual(started, urls.slice(0, 1), 'cap 0 must be clamped to a single concurrent item (C5)')
  gates.get(urls[0])!.resolve('/tmp/Downloads/a.mp4')
  await flush()
  gates.get(urls[1])!.resolve('/tmp/Downloads/b.mp4')
  await flush()
  gates.get(urls[2])!.resolve('/tmp/Downloads/c.mp4')
  await flush()
  assert.equal(maxInFlight, 1, 'never more than 1 item in flight with cap 0')
  assert.deepEqual(queue.currentOutcome().filepaths, [
    '/tmp/Downloads/a.mp4',
    '/tmp/Downloads/b.mp4',
    '/tmp/Downloads/c.mp4',
  ])
  assert.equal(queue.hasActive(), false)
})

test('runQueue falls back to a single whole-playlist run past the 500-entry window (B3)', async () => {
  const calls: Array<{playlist: boolean; playlistIndex?: number}> = []
  const outcome = await runQueue(
    [{url: 'https://example.com/huge-pl'}],
    {ytdlp: 'yt-dlp', outDir: '/tmp/Downloads', ffmpeg: {available: false}, choiceFor: () => playlistChoice},
    {
      probe: async () => ({
        info: {title: 'pl', playlist_id: 'PL123', playlist_count: 501},
        infoJsonPath: '/tmp/info.json',
      }),
      download: async (opts: DownloadArgs & {ytdlp: string}, handlers) => {
        calls.push({playlist: opts.playlist ?? false, playlistIndex: opts.playlistIndex})
        // whole-run branch collects filepaths via onFile, like the D13 path
        handlers.onFile?.('/tmp/Downloads/all.mp4')
        return '/tmp/Downloads/all.mp4'
      },
    },
  )
  assert.equal(calls.length, 1, 'beyond the window the playlist must download in ONE whole-run (B3)')
  assert.equal(calls[0]!.playlist, true)
  assert.equal(calls[0]!.playlistIndex, undefined, 'no per-entry download may start past the window')
  assert.deepEqual(outcome.filepaths, ['/tmp/Downloads/all.mp4'])
})

test('runQueue removes the probe tmpfile after the item settles (B1)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-info-'))
  const infoJsonPath = path.join(dir, 'probe-info.json')
  fs.writeFileSync(infoJsonPath, '{"title":"x"}')
  const outcome = await runQueue(
    [{url: 'https://example.com/v'}],
    {ytdlp: 'yt-dlp', outDir: '/tmp/Downloads', ffmpeg: {available: false}, choiceFor: () => choice},
    {
      probe: async () => ({info: info(), infoJsonPath}),
      download: async () => '/tmp/Downloads/video.mp4',
    },
  )
  assert.deepEqual(outcome.filepaths, ['/tmp/Downloads/video.mp4'])
  // the rm is fire-and-forget — poll briefly instead of asserting on the same tick
  const deadline = Date.now() + 2000
  while (fs.existsSync(infoJsonPath) && Date.now() < deadline) await new Promise(r => setTimeout(r, 10))
  assert.equal(fs.existsSync(infoJsonPath), false, 'the probe tmpfile must be cleaned up after the run (B1)')
})

test('parallelQueue cancelAll settles a pending retry-backoff sleep immediately (B4)', async () => {
  const queue = makeParallelQueue(
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: async () => {
        throw new Error('transient network cut')
      },
    },
    {cap: 1},
  )
  queue.start({url: 'https://a.example/v'})
  await flush()
  // first attempt failed — the retry loop is inside the 1s exponential backoff sleep
  const deadline = Date.now() + 2000
  queue.cancelAll()
  while (queue.hasActive() && Date.now() < deadline) await flush()
  assert.equal(queue.hasActive(), false, 'cancelAll must settle the run while the retry is still sleeping (B4)')
  assert.equal(queue.currentOutcome().cancelled, true)
})

test('runQueue threads the whole access object into probe and download — never dropped (A2)', async () => {
  let probeAccess: Access | undefined
  let downloadAccess: Access | undefined
  const outcome = await runQueue(
    [{url: 'https://example.com/v'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: () => choice,
      access: {cookiesFromBrowser: 'chrome', userAgent: 'Mozilla/5.0 (chrome)'},
    },
    {
      probe: async (_ytdlp, _url, _signal, access) => {
        probeAccess = access
        return {info: info(), infoJsonPath: '/tmp/info.json'}
      },
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        downloadAccess = opts.access
        return '/tmp/Downloads/video.mp4'
      },
    },
  )
  assert.equal(outcome.filepaths.length, 1)
  assert.equal(probeAccess?.cookiesFromBrowser, 'chrome', 'probe must receive --cookies-from-browser')
  assert.equal(probeAccess?.userAgent, 'Mozilla/5.0 (chrome)', 'probe must receive the user agent')
  assert.equal(downloadAccess?.cookiesFromBrowser, 'chrome', 'the single-video base must keep the browser (A2)')
  assert.equal(downloadAccess?.userAgent, 'Mozilla/5.0 (chrome)', 'the single-video base must keep the user agent')
})

test('parallelQueue replays a stored choice and its item options over the live ones', async () => {
  const storedChoice: DownloadChoice = {label: 'Audio · mp3', kind: 'audio', args: ['-x']}
  const replayed: Array<[string, DownloadChoice]> = []
  let pickerCalls = 0
  let downloaded: DownloadArgs & {ytdlp: string} | undefined
  const queue = makeParallelQueue(
    {
      probe: async (_ytdlp, url) => ({info: info(url), infoJsonPath: '/tmp/info.json'}),
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        downloaded = opts
        return '/tmp/Downloads/video.mp3'
      },
    },
    {
      choiceFor: () => {
        pickerCalls++
        return pqChoice
      },
      onItemChoice: (itemId, choice) => replayed.push([itemId, choice]),
    },
  )
  queue.start({
    id: 'q-saved',
    url: 'https://a.example/v',
    choice: storedChoice,
    options: {outDir: '/tmp/saved', filenameTemplate: '%(title)s.%(ext)s', extraArgs: ['--no-mtime']},
  })
  await flush()

  assert.equal(pickerCalls, 0, 'a stored choice must never open the picker again')
  assert.deepEqual(replayed, [['q-saved', storedChoice]])
  assert.equal(downloaded?.outDir, '/tmp/saved', 'the item outDir outranks the live one')
  assert.equal(downloaded?.filenameTemplate, '%(title)s.%(ext)s')
  assert.deepEqual(downloaded?.extraArgs, ['--no-mtime'])
})

test('parallelQueue skips a paused head and leaves it out of the drain until resumed', async () => {
  const started: string[] = []
  let doneCalls = 0
  const queue = makeParallelQueue(
    {
      probe: async (_ytdlp, url) => ({info: info(url), infoJsonPath: '/tmp/info.json'}),
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        started.push(opts.url)
        return `${opts.url}.mp4`
      },
    },
    {cap: 1, onAllDone: () => doneCalls++},
  )
  queue.start({id: 'q-paused', url: 'https://paused.example/v', paused: true})
  queue.start({id: 'q-live', url: 'https://live.example/v'})
  await flush()

  assert.deepEqual(started, ['https://live.example/v'], 'a paused item never takes the slot')
  assert.equal(queue.hasActive(), true, 'the paused row keeps the queue alive')
  assert.equal(doneCalls, 0, 'a paused item is not a drained queue')

  assert.equal(queue.resume('q-paused'), true)
  await flush()
  assert.deepEqual(started, ['https://live.example/v', 'https://paused.example/v'])
  assert.equal(queue.resume('q-paused'), false, 'resuming twice is a no-op')
  assert.equal(doneCalls, 1)
})

test('parallelQueue pause removes a queued item from the head without losing it', async () => {
  const started: string[] = []
  const gate = deferred<string>()
  const queue = makeParallelQueue(
    {
      probe: async (_ytdlp, url) => ({info: info(url), infoJsonPath: '/tmp/info.json'}),
      download: (opts: DownloadArgs & {ytdlp: string}) => {
        started.push(opts.url)
        return opts.url.includes('first') ? gate.promise : Promise.resolve(`${opts.url}.mp4`)
      },
    },
    {cap: 1},
  )
  queue.start({id: 'q-first', url: 'https://first.example/v'})
  queue.start({id: 'q-second', url: 'https://second.example/v'})
  queue.start({id: 'q-third', url: 'https://third.example/v'})
  await flush()
  assert.deepEqual(started, ['https://first.example/v'])

  assert.equal(queue.pause('q-second'), true)
  gate.resolve('/tmp/Downloads/first.mp4')
  await flush()
  assert.deepEqual(
    started,
    ['https://first.example/v', 'https://third.example/v'],
    'pausing the head lets the next item take the slot',
  )

  assert.equal(queue.pause('q-second'), false, 'pausing twice is a no-op')
  queue.resume('q-second')
  await flush()
  assert.deepEqual(started.at(-1), 'https://second.example/v')
})

test('parallelQueue starts held and only pumps after release', async () => {
  const started: string[] = []
  const queue = makeParallelQueue(
    {
      probe: async (_ytdlp, url) => ({info: info(url), infoJsonPath: '/tmp/info.json'}),
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        started.push(opts.url)
        return `${opts.url}.mp4`
      },
    },
    {held: true},
  )
  queue.start({id: 'q-held', url: 'https://held.example/v'})
  await flush()
  assert.deepEqual(started, [])
  assert.equal(queue.isHeld(), true)

  queue.release()
  await flush()
  assert.deepEqual(started, ['https://held.example/v'])
  assert.equal(queue.isHeld(), false)
})

test('parallelQueue remove drops a queued item as cancelled, not as a run failure', async () => {
  const statuses: string[] = []
  let doneCalls = 0
  const gate = deferred<string>()
  const queue = makeParallelQueue(
    {
      probe: async (_ytdlp, url) => ({info: info(url), infoJsonPath: '/tmp/info.json'}),
      download: (opts: DownloadArgs & {ytdlp: string}) =>
        opts.url.includes('first') ? gate.promise : Promise.resolve(`${opts.url}.mp4`),
    },
    {
      cap: 1,
      onItemState: (itemId, status) => statuses.push(`${itemId}:${status}`),
      onAllDone: () => doneCalls++,
    },
  )
  queue.start({id: 'q-first', url: 'https://first.example/v'})
  queue.start({id: 'q-gone', url: 'https://gone.example/v'})
  await flush()

  assert.equal(queue.remove('q-gone'), true)
  assert.ok(statuses.includes('q-gone:cancelled'))
  assert.equal(queue.remove('q-gone'), false, 'removing twice is a no-op')

  gate.resolve('/tmp/Downloads/first.mp4')
  await flush()
  assert.deepEqual(queue.currentOutcome().errors, [], 'a removal is not a failure')
  assert.equal(queue.currentOutcome().filepaths.length, 1)
  assert.equal(doneCalls, 1)
})

test('parallelQueue rejects a duplicate explicit id instead of making a row unreachable', () => {
  const queue = makeParallelQueue({
    probe: async (_ytdlp, url) => ({info: info(url), infoJsonPath: '/tmp/info.json'}),
    download: async () => '/tmp/Downloads/v.mp4',
  })
  queue.start({id: 'q-same', url: 'https://a.example/v'})
  assert.throws(() => queue.start({id: 'q-same', url: 'https://b.example/v'}), /duplicate queue item id/)
})

test('parallelQueue: holding mid-run does not swallow the drain when the last item settles', async () => {
  const gate = deferred<string>()
  let doneCalls = 0
  const queue = makeParallelQueue(
    {
      probe: async (_ytdlp, url) => ({info: info(url), infoJsonPath: '/tmp/info.json'}),
      download: () => gate.promise,
    },
    {onAllDone: () => doneCalls++},
  )
  queue.start({id: 'q-running', url: 'https://a.example/v'})
  await flush()
  queue.hold()
  gate.resolve('/tmp/Downloads/a.mp4')
  await flush()

  assert.equal(doneCalls, 1, 'held stops starting queued work, not reporting a finished run')
  assert.deepEqual(queue.currentOutcome().filepaths, ['/tmp/Downloads/a.mp4'])
})

test('runQueue propagates a post-processing stage from the download handler (2.5)', async () => {
  const stages: Array<PostprocessStage | undefined> = []
  const outcome = await runQueue(
    [{url: 'https://example.com/v'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: () => choice,
      onProcessing: stage => stages.push(stage),
    },
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: async (_opts: DownloadArgs & {ytdlp: string}, handlers) => {
        handlers.onProcessing('metadata')
        return '/tmp/Downloads/video.mp4'
      },
    },
  )
  assert.deepEqual(stages, ['metadata'])
  assert.deepEqual(outcome.filepaths, ['/tmp/Downloads/video.mp4'])
})

// ── 2.6 network state: a dropped connection is unfinished work, not a failure ──

test('runQueue: a network-down probe holds the run and never touches the next item', async () => {
  const probed: string[] = []
  const outcome = await runQueue(
    [{url: 'https://a.example/v'}, {url: 'https://b.example/v'}],
    {ytdlp: 'yt-dlp', outDir: '/tmp/Downloads', ffmpeg: {available: false}, choiceFor: () => choice},
    {
      probe: async (_ytdlp, url) => {
        probed.push(url)
        throw new Error('ERROR: Unable to download webpage: <urlopen error [Errno -3] Temporary failure in name resolution>')
      },
    },
  )
  assert.deepEqual(probed, ['https://a.example/v'], 'the second item must stay queued, not fail')
  assert.deepEqual(outcome.errors, [], 'a dropped connection is not an item failure')
  assert.equal(outcome.networkHold, true)
  assert.equal(outcome.cancelled, false)
})

test('runQueue: retries exhausted on a network-down error hold instead of failing', async () => {
  let attempts = 0
  const outcome = await runQueue(
    [{url: 'https://a.example/v'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: () => choice,
      maxRetryAttempts: 2,
    },
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: async () => {
        attempts++
        throw new Error('ERROR: unable to download video data: <urlopen error [Errno 101] Network is unreachable>')
      },
      sleep: async () => {},
    },
  )
  assert.equal(attempts, 3, 'the first attempt plus two fresh-extraction retries')
  assert.deepEqual(outcome.errors, [])
  assert.equal(outcome.networkHold, true)
})

test('runQueue: a 403 after retries is still a failure — the offline classifier must not eat it', async () => {
  const outcome = await runQueue(
    [{url: 'https://a.example/v'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: () => choice,
      maxRetryAttempts: 1,
    },
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: async () => {
        throw new Error('ERROR: Unable to download webpage: HTTP Error 403: Forbidden')
      },
      sleep: async () => {},
    },
  )
  assert.equal(outcome.networkHold, undefined)
  assert.ok(outcome.errors.length > 0, 'a site error is still recorded as a failure')
  assert.match(outcome.errors.join(' '), /403/)
})

test('runQueue: a proxy failure fails closed — recorded, never held, never stripped', async () => {
  const seenArgs: Array<string[] | undefined> = []
  const outcome = await runQueue(
    [{url: 'https://a.example/v'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: () => choice,
      maxRetryAttempts: 1,
      extraArgs: ['--proxy', 'http://127.0.0.1:8080'],
    },
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: async opts => {
        seenArgs.push(opts.extraArgs)
        throw new Error('ERROR: Unable to download webpage: <urlopen error Tunnel connection failed: 502 Bad Gateway>')
      },
      sleep: async () => {},
    },
  )
  assert.equal(outcome.networkHold, undefined, 'a down proxy is a failure, not a network hold')
  assert.equal(outcome.errors.length, 1)
  assert.match(outcome.errors[0] ?? '', /Tunnel connection failed/)
  assert.equal(seenArgs.length, 2)
  for (const args of seenArgs) {
    assert.deepEqual(args, ['--proxy', 'http://127.0.0.1:8080'], 'every retry keeps the proxy — never a direct-connection fallback')
  }
})

test('runQueue: a mid-playlist network cut holds with the entries already fetched', async () => {
  const outcome = await runQueue(
    [{url: 'https://a.example/playlist'}],
    {ytdlp: 'yt-dlp', outDir: '/tmp/Downloads', ffmpeg: {available: false}, choiceFor: () => playlistChoice},
    {
      probe: async () => ({
        info: {...info(), _type: 'playlist', playlist_count: 3},
        infoJsonPath: '/tmp/info.json',
      }),
      download: async opts => {
        if (opts.playlistIndex === 1) return '/tmp/Downloads/entry1.mp4'
        throw new Error('ERROR: unable to download video data: getaddrinfo failed')
      },
      sleep: async () => {},
    },
  )
  assert.deepEqual(outcome.filepaths, ['/tmp/Downloads/entry1.mp4'], 'what already landed is kept')
  assert.deepEqual(outcome.errors, [], 'the cut is not a per-entry failure')
  assert.equal(outcome.networkHold, true)
})

test('parallelQueue: a network-down item returns to queued and the pool holds itself', async () => {
  let offline = true
  let choiceCalls = 0
  const states: string[] = []
  let holds = 0
  let done: DoneInfo | undefined
  let drainCalls = 0
  const queue = makeParallelQueue(
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: async () => {
        if (offline) throw new Error('ERROR: unable to download video data: <urlopen error [Errno 101] Network is unreachable>')
        return '/tmp/Downloads/video.mp4'
      },
      sleep: async () => {},
    },
    {
      maxRetryAttempts: 1,
      choiceFor: () => {
        choiceCalls++
        return pqChoice
      },
      onItemState: (_itemId, status) => states.push(status),
      onNetworkHold: () => holds++,
      onAllDone: outcome => {
        drainCalls++
        done = outcome
      },
    },
  )
  queue.start({url: 'https://a.example/v'})
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(holds, 1, 'the app hears the connection dropped')
  assert.equal(queue.isHeld(), true)
  assert.equal(states.includes('error'), false, 'nothing failed — the item is unfinished work')
  assert.equal(states[states.length - 1], 'queued', 'the item went back to the queue')
  assert.equal(drainCalls, 0, 'a held pool has not drained')
  assert.deepEqual(queue.currentOutcome().errors, [])

  // the connection is back and the user releases: the item finishes without
  // being asked for its format a second time
  offline = false
  queue.release()
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(choiceCalls, 1, 'the requeued item reproduces its decision')
  assert.equal(states[states.length - 1], 'done')
  assert.deepEqual(done?.filepaths, ['/tmp/Downloads/video.mp4'])
  assert.deepEqual(done?.errors, [])
})

test('parallelQueue: a 403 still lands as an error row, not a network hold', async () => {
  const states: string[] = []
  let holds = 0
  const queue = makeParallelQueue(
    {
      probe: async () => ({info: info(), infoJsonPath: '/tmp/info.json'}),
      download: async () => {
        throw new Error('ERROR: Unable to download webpage: HTTP Error 403: Forbidden')
      },
      sleep: async () => {},
    },
    {
      maxRetryAttempts: 1,
      onItemState: (_itemId, status) => states.push(status),
      onNetworkHold: () => holds++,
    },
  )
  queue.start({url: 'https://a.example/v'})
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(holds, 0)
  assert.equal(queue.isHeld(), false)
  assert.equal(states[states.length - 1], 'error')
})

test('9.2: a choice selection downloads only the marked entries (per-entry window)', async () => {
  const calls: string[] = []
  const outcome = await runQueue(
    [{url: 'https://example.com/pl'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: () => ({...playlistChoice, playlistItems: [1, 3]}),
    },
    {
      probe: async () => ({
        info: {title: 'pl', playlist_id: 'PL123', playlist_count: 3},
        infoJsonPath: '/tmp/info.json',
      }),
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        calls.push(`download:${opts.playlistIndex}`)
        assert.equal(opts.playlistItems, undefined, 'the window scopes each entry; no spec rides along')
        return `/tmp/Downloads/entry-${opts.playlistIndex}.mp4`
      },
    },
  )
  assert.deepEqual(calls, ['download:1', 'download:3'])
  assert.equal(outcome.filepaths.length, 2)
})

test('9.2: the headless --playlist-items spec narrows the per-entry window', async () => {
  const calls: string[] = []
  await runQueue(
    [{url: 'https://example.com/pl'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: () => playlistChoice,
      playlistItems: '2',
    },
    {
      probe: async () => ({
        info: {title: 'pl', playlist_id: 'PL123', playlist_count: 3},
        infoJsonPath: '/tmp/info.json',
      }),
      download: async (opts: DownloadArgs & {ytdlp: string}) => {
        calls.push(`download:${opts.playlistIndex}`)
        return `/tmp/Downloads/entry-${opts.playlistIndex}.mp4`
      },
    },
  )
  assert.deepEqual(calls, ['download:2'])
})

test('9.2: unknown count hands the selection to yt-dlp as --playlist-items', async () => {
  const seen: Array<string | undefined> = []
  const outcome = await runQueue(
    [{url: 'https://example.com/pl'}],
    {
      ytdlp: 'yt-dlp',
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      choiceFor: () => ({...playlistChoice, playlistItems: [2, 3]}),
    },
    {
      probe: async () => ({
        info: {title: 'pl', playlist_id: 'PL123'},
        infoJsonPath: '/tmp/info.json',
      }),
      download: async (opts: DownloadArgs & {ytdlp: string}, handlers) => {
        seen.push(opts.playlistItems)
        handlers.onFile?.('/tmp/Downloads/entry-2.mp4')
        handlers.onFile?.('/tmp/Downloads/entry-3.mp4')
        return '/tmp/Downloads/entry-2.mp4'
      },
    },
  )
  assert.deepEqual(seen, ['2,3'])
  assert.equal(outcome.filepaths.length, 2)
})

test('9.2: runScriptable with --playlist-items downloads only the selected entries', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-out-'))
  const log = mock.method(console, 'log', () => {})
  const err = mock.method(process.stderr, 'write', () => true)
  try {
    const outDir = path.join(tmp, 'videos')
    const calls: string[] = []
    const outcome = await runScriptable(
      'yt-dlp',
      [{url: 'https://example.com/pl'}],
      {outDir, scriptable: 'best', playlistItems: '2'},
      {
        probe: async () => ({
          info: {title: 'pl', playlist_id: 'PL123', playlist_count: 3},
          infoJsonPath: '/tmp/info.json',
        }),
        download: async (opts: DownloadArgs & {ytdlp: string}) => {
          calls.push(`download:${opts.playlistIndex}`)
          return path.join(outDir, `entry-${opts.playlistIndex}.mp4`)
        },
        findFfmpeg: async () => ({available: false}),
      },
    )
    assert.deepEqual(calls, ['download:2'])
    assert.equal(outcome.filepaths.length, 1)
  } finally {
    log.mock.restore()
    err.mock.restore()
    fs.rmSync(tmp, {recursive: true, force: true})
  }
})
