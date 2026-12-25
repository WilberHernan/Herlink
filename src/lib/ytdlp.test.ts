import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {mock} from 'node:test'
import {getActiveLocale, setActiveLocale, t} from './i18n.js'
import test from 'node:test'
import {
  audioChoice,
  bestChoice,
  buildChoices,
  scoreVideo,
  buildDownloadArgs,
  download,
  ensureYtDlp,
  findAria2c,
  findFfmpeg,
  isBundledBinary,
  isBotCheckError,
  effectiveNoUpdate,
  isPlaylistInfo,
  maybeSelfUpdate,
  playlistOptions,
  postprocessStage,
  probe,
  resolveDownloadedPath,
  searchVideos,
  searchArgs,
  parseSearchEntries,
  createProgressState,
  parseProgressLine,
  parseAria2cProgressLine,
  resolveJsRuntime,
  parseImpersonateTargets,
  prepareAria2cShim,
  type DownloadChoice,
  type DownloadProgress,
  type VideoInfo,
} from './ytdlp.js'
import {formatBytes} from './format.js'
import {playlistItems} from './queue.js'
import {READ_CACHE_TTL_MS, clearReadCache} from './read-cache.js'

const previousReadCacheDir = process.env.HERLINK_READ_CACHE_DIR
const readCacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-ytdlp-cache-'))
process.env.HERLINK_READ_CACHE_DIR = readCacheRoot
test.beforeEach(async () => {
  await clearReadCache()
})
process.on('exit', () => {
  fs.rmSync(readCacheRoot, {recursive: true, force: true})
  if (previousReadCacheDir === undefined) delete process.env.HERLINK_READ_CACHE_DIR
  else process.env.HERLINK_READ_CACHE_DIR = previousReadCacheDir
})

const PREFIX = '/data/data/com.termux/files/usr'
const noop = () => {}
// A fake yt-dlp written as a shell script (or a shebang script) and spawned
// directly cannot run on Windows; those harnesses skip there with a reason.
const posixShell = process.platform === 'win32' ? 'POSIX shell-script fake binary' : false

// Switches the two env vars Termux detection reads, returning a restore fn
// (panel.test.ts style: always restore in finally).
function termuxEnv(on: boolean): () => void {
  const prevPrefix = process.env.PREFIX
  const prevAndroidRoot = process.env.ANDROID_ROOT
  if (on) {
    process.env.PREFIX = PREFIX
    process.env.ANDROID_ROOT = '/system'
  } else {
    delete process.env.PREFIX
    delete process.env.ANDROID_ROOT
  }
  return () => {
    if (prevPrefix === undefined) delete process.env.PREFIX
    else process.env.PREFIX = prevPrefix
    if (prevAndroidRoot === undefined) delete process.env.ANDROID_ROOT
    else process.env.ANDROID_ROOT = prevAndroidRoot
  }
}

// Scopes PATH to a single dir (or an empty string) so binary lookups only
// find the fakes we plant, returning a restore fn.
function withPath(dir: string): () => void {
  const prevPath = process.env.PATH
  process.env.PATH = dir
  return () => {
    if (prevPath === undefined) delete process.env.PATH
    else process.env.PATH = prevPath
  }
}

// Polls a marker file until it holds >= min non-empty lines, returning the
// count. SIGTERM delivery to a fake child is asynchronous, so the kill-all
// test polls instead of asserting immediately.
async function waitForFileLines(file: string, min: number, timeoutMs = 5000): Promise<number> {
  const deadline = Date.now() + timeoutMs
  let count = 0
  while (Date.now() < deadline) {
    try {
      count = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length
      if (count >= min) return count
    } catch {
      // marker file not written yet
    }
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  throw new Error(`timeout: expected >= ${min} lines in ${file}, saw ${count}`)
}

test('ensureYtDlp() on Termux without yt-dlp errors and never downloads', async () => {
  const restoreTermux = termuxEnv(true)
  const restorePath = withPath('/nonexistent')
  try {
    await assert.rejects(ensureYtDlp(noop), /pkg install python-yt-dlp/)
  } finally {
    restorePath()
    restoreTermux()
  }
})

test('ensureYtDlp() resolves a yt-dlp binary on PATH', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  try {
    fs.writeFileSync(path.join(bin, 'yt-dlp'), '#!/bin/sh\necho "2026.01.01"\nexit 0\n', {mode: 0o755})
    const restoreTermux = termuxEnv(true)
    const restorePath = withPath(bin)
    try {
      assert.equal(await ensureYtDlp(noop), 'yt-dlp')
    } finally {
      restorePath()
      restoreTermux()
    }
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('ensureYtDlp(): concurrent first-runs publish one intact binary through the engine lock', {skip: posixShell}, async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-home-'))
  const prevHome = process.env.HOME
  const prevUser = process.env.USERPROFILE
  const payload = '#!/bin/sh\necho 2026.10.26\nexit 0\n'
  const tag = '2026.10.26'
  try {
    process.env.HOME = home
    if (process.platform === 'win32') process.env.USERPROFILE = home
    const restoreTermux = termuxEnv(false)
    const restorePath = withPath('/nonexistent')
    try {
      const options = {fetchImpl: releaseFetch(tag, payload), platform: 'linux' as const, arch: 'x64'}
      await Promise.all([ensureYtDlp(noop, undefined, options), ensureYtDlp(noop, undefined, options)])
    } finally {
      restorePath()
      restoreTermux()
    }

    const local = path.join(home, '.herlink', 'bin', 'yt-dlp')
    assert.equal(fs.existsSync(local), true, 'the binary must be published')
    assert.deepEqual(fs.readdirSync(path.dirname(local)), ['yt-dlp'], 'no staging leftovers')
    if (process.platform !== 'win32') {
      const mode = fs.statSync(local).mode & 0o777
      assert.equal(mode, 0o755, `the published binary must be executable, got ${mode.toString(8)}`)
    }
    assert.equal(fs.readFileSync(local, 'utf8'), payload)
  } finally {
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
    if (prevUser === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = prevUser
    fs.rmSync(home, {recursive: true, force: true})
  }
})

test('isBotCheckError() flags a YouTube bot-check and leaves ordinary failures alone (REQ-027)', () => {
  // the two shapes the classifier accepts: the sign-in interstitial, and a
  // message already naming the cookie flag (the user tried it and it failed)
  assert.equal(
    isBotCheckError('Sign in to confirm you are not a bot. Use --cookies-from-browser or --cookies for the authentication.'),
    true,
  )
  assert.equal(isBotCheckError('ERROR: [youtube] abc: Sign in to confirm you are not a bot'), true)
  assert.equal(isBotCheckError('unable to download: pass --cookies-from-browser chrome'), true)
  // case-insensitive on both branches
  assert.equal(isBotCheckError('sign in to CONFIRM you are NOT a bot'), true)

  // ordinary failures must NOT be dressed up as a login problem, or the user
  // is told to log in when the real cause is a removed video or a dead format
  assert.equal(isBotCheckError('ERROR: [youtube] abc: Video unavailable'), false)
  assert.equal(isBotCheckError('ERROR: [youtube] abc: This video has been removed by the uploader'), false)
  assert.equal(isBotCheckError('ERROR: [youtube] abc: No video formats found!'), false)
  assert.equal(isBotCheckError('HTTP Error 429: Too Many Requests'), false)
  assert.equal(isBotCheckError(''), false)
  // "Sign in if you've been granted access" is a PRIVATE video, not a bot
  // check — signing in with cookies will not fix it
  assert.equal(isBotCheckError("Private video. Sign in if you've been granted access to this video"), false)
})

test('one access object carries cookies and the user agent to BOTH probe() and download() (REQ-028)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-dl-'))
  const real = path.join(outDir, 'v.mp4')
  const log = path.join(outDir, 'argv.log')
  const cookieFile = path.join(outDir, 'cookies.txt')
  try {
    fs.writeFileSync(cookieFile, '# Netscape HTTP Cookie File\n')
    fs.writeFileSync(real, 'x')
    // the fake appends a marker then its own argv, so the log holds one block
    // per spawn — that is the real wire format, not a re-implementation of the
    // builder, which is the whole point of the assertion
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      [
        '#!/bin/sh',
        `printf -- '=== call\\n' >> ${log}`,
        `printf '%s\\n' "$@" >> ${log}`,
        `if printf '%s\\n' "$@" | grep -qx -- '-J'; then printf '{"title":"v"}'; else printf '%s\\n' '${real}'; fi`,
      ].join('\n'),
      {mode: 0o755},
    )
    const fake = path.join(bin, 'fake-ytdlp')

    const access = {
      cookies: cookieFile,
      cookiesFromBrowser: 'firefox',
      userAgent: 'Mozilla/5.0 (herlink test)',
    }
    const probeResult = await probe(fake, 'https://example.com/v', undefined, access, true)
    assert.equal(probeResult.info.title, 'v', 'the probe resolved')
    await download(
      {ytdlp: fake, url: 'https://example.com/v', choice, outDir, ffmpeg: {available: false}, access},
      {onProgress: noop, onProcessing: noop},
    )

    const blocks = fs
      .readFileSync(log, 'utf8')
      .split('=== call\n')
      .map(block => block.split('\n').filter(Boolean))
      .filter(block => block.length > 0)
    assert.equal(blocks.length, 2, `expected one argv block per spawn, got ${blocks.length}`)

    for (const [index, argv] of blocks.entries()) {
      const which = index === 0 ? 'probe' : 'download'
      assert.equal(argv.includes('--cookies'), true, `${which} must pass --cookies`)
      assert.equal(argv[argv.indexOf('--cookies') + 1], cookieFile, `${which} must pass the cookies path`)
      assert.equal(argv.includes('--cookies-from-browser'), true, `${which} must pass --cookies-from-browser`)
      assert.equal(argv[argv.indexOf('--cookies-from-browser') + 1], 'firefox', `${which} must pass the browser`)
      assert.equal(argv.includes('--add-headers'), true, `${which} must pass the user agent header`)
      assert.equal(
        argv[argv.indexOf('--add-headers') + 1],
        'User-Agent:Mozilla/5.0 (herlink test)',
        `${which} must pass the user agent value`,
      )
    }
    assert.ok(blocks[0]!.includes('-J'), 'the first call is the probe')
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
    fs.rmSync(outDir, {recursive: true, force: true})
  }
})

test('a bot check tells the user what to run, and says more when cookies are already set (REQ-028)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const message =
    "ERROR: [youtube] sec162JMp7s: Sign in to confirm you're not a bot. Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies."
  const fake = (extra: string) => {
    fs.writeFileSync(path.join(bin, 'fake-ytdlp'), `#!/bin/sh\nprintf '%s\\n' '${message.replace(/'/g, "'\\''")}' >&2\nexit 1\n`, {
      mode: 0o755,
    })
    return path.join(bin, 'fake-ytdlp') + extra
  }
  try {
    // no cookies supplied yet — the message must name the working route first
    await assert.rejects(
      download(
        {ytdlp: fake(''), url: 'https://youtu.be/x', choice, outDir: '/tmp/Downloads', ffmpeg: {available: false}},
        {onProgress: noop, onProcessing: noop},
      ),
      (error: Error) => {
        assert.match(error.message, /no sos un bot/)
        assert.match(error.message, /--cookies-from-browser firefox/, 'Firefox must be the first suggestion')
        assert.match(error.message, /--cookies cookies\.txt/, 'the file route must be offered too')
        // yt-dlp's own wall of FAQ links is noise once we have an instruction
        assert.equal(error.message.includes('wiki/FAQ'), false, `FAQ links leaked: ${error.message}`)
        assert.equal(error.message.includes('ERROR:'), false, `raw prefix leaked: ${error.message}`)
        return true
      },
    )

    // cookies already supplied — "pass cookies" would be useless advice
    const cookieFile = path.join(bin, 'cookies.txt')
    fs.writeFileSync(cookieFile, '# Netscape HTTP Cookie File\n')
    await assert.rejects(
      download(
        {
          ytdlp: fake(''),
          url: 'https://youtu.be/x',
          choice,
          outDir: '/tmp/Downloads',
          ffmpeg: {available: false},
          access: {cookiesFromBrowser: 'chrome'},
        },
        {onProgress: noop, onProcessing: noop},
      ),
      (error: Error) => {
        assert.match(error.message, /ya le pasaste cookies/, 'must acknowledge the cookies are already set')
        assert.match(error.message, /firefox/, 'the advice must be to switch browser')
        return true
      },
    )
    assert.ok(fs.existsSync(cookieFile))
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('extra args land LAST, so they can override a template but never displace herlink (REQ-030)', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const args = buildDownloadArgs({
      url: 'https://www.youtube.com/watch?v=abc',
      choice,
      outDir: path.join(os.tmpdir(), 'Download'),
      ffmpeg: {available: true},
      extraArgs: ['--user-agent', 'Mozilla/5.0', '--extractor-args', 'youtube:player_client=web_safari'],
    })
    // the last four elements are the user's, verbatim and unsplit
    assert.deepEqual(args.slice(-4), [
      '--user-agent',
      'Mozilla/5.0',
      '--extractor-args',
      'youtube:player_client=web_safari',
    ])
    // herlink's own flags are all still present, i.e. nothing was displaced
    assert.ok(args.includes('--print'), 'herlink keeps its own --print')
    assert.ok(args.includes('--no-quiet'), 'herlink keeps --no-quiet')
    assert.ok(args.includes('--no-warnings'), 'herlink keeps --no-warnings')
    assert.ok(args.includes('--progress'), 'herlink keeps its own --progress')
    // the playlist flag lives on the playlist branch, so assert it there where
    // it actually belongs rather than on a plain single-video run
    const playlist = buildDownloadArgs({
      url: 'https://www.youtube.com/playlist?list=X',
      choice,
      outDir: path.join(os.tmpdir(), 'Download'),
      ffmpeg: {available: true},
      playlist: true,
      extraArgs: ['--user-agent=Mozilla/5.0'],
    })
    assert.ok(playlist.includes('--no-abort-on-error'), 'extra args must not displace the playlist flag')
    // and none of the refused options could sneak in
    assert.equal(args.includes('--ignore-errors'), false)
    assert.equal(args.includes('-i'), false)
  } finally {
    restoreTermux()
  }
})

test('no extra args means the argv is byte-identical to before (REQ-030)', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const base = {url: 'https://example.com/v', choice, outDir: '/tmp/Downloads', ffmpeg: {available: true}}
    assert.deepEqual(buildDownloadArgs(base), buildDownloadArgs({...base, extraArgs: []}))
    assert.deepEqual(buildDownloadArgs(base), buildDownloadArgs({...base, extraArgs: undefined}))
  } finally {
    restoreTermux()
  }
})

test('sections emit one flag per spec, and precise cut maps to keyframes (3.4)', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const base = {url: 'https://example.com/v', choice, outDir: '/tmp/Downloads', ffmpeg: {available: true}}
    const args = buildDownloadArgs({
      ...base,
      sections: ['*1:10-2:20', 'intro'],
      preciseCut: true,
    })
    // one --download-sections per range, in order, before all the other flags
    const positions = [
      args.indexOf('--download-sections'),
      args.lastIndexOf('--download-sections'),
    ]
    assert.deepEqual(
      [args[positions[0]! + 1], args[positions[1]! + 1]],
      ['*1:10-2:20', 'intro'],
    )
    assert.equal(args.filter(a => a === '--download-sections').length, 2)
    assert.ok(args.includes('--force-keyframes-at-cuts'))

    const noPrecise = buildDownloadArgs({...base, sections: ['*10-20']})
    assert.equal(noPrecise.includes('--force-keyframes-at-cuts'), false)
    // no sections at all: nothing new in the argv
    assert.deepEqual(
      buildDownloadArgs({...base, preciseCut: true}),
      buildDownloadArgs(base),
    )
  } finally {
    restoreTermux()
  }
})

test('a section download never selects aria2c, even when it is available (3.4)', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const base = {
      url: 'https://example.com/v',
      choice,
      outDir: '/tmp/Downloads',
      ffmpeg: {available: true},
      aria2c: {available: true},
    }
    // with no cut herlink still accelerates the plain download
    assert.ok(buildDownloadArgs(base).includes('--downloader'))
    // with a cut yt-dlp must keep FFmpegFD or it aborts the partial download
    const cut = buildDownloadArgs({...base, sections: ['*10-20']})
    assert.equal(cut.includes('--downloader'), false)
    assert.equal(cut.includes('aria2c'), false)
  } finally {
    restoreTermux()
  }
})

test('downloading sections without ffmpeg fails before spawning yt-dlp (3.4)', async () => {
  const restoreTermux = termuxEnv(false)
  try {
    await assert.rejects(
      download(
        {
          url: 'https://example.com/v',
          choice,
          outDir: '/tmp/Downloads',
          ffmpeg: {available: false},
          sections: ['*10-20'],
          ytdlp: '/nonexistent/ytdlp',
        },
        {onProgress: () => {}, onProcessing: () => {}},
      ),
      /ffmpeg/,
    )
  } finally {
    restoreTermux()
  }
})

test('P3: dropping SponsorBlock says the real reason, not a missing ffmpeg (REQ-029)', () => {
  const restoreTermux = termuxEnv(false)
  const prevWrite = process.stderr.write
  const lines: string[] = []
  // capture the warning instead of polluting the test output
  process.stderr.write = ((chunk: string | Uint8Array) => {
    lines.push(String(chunk))
    return true
  }) as typeof process.stderr.write
  try {
    const base = {
      url: 'https://www.youtube.com/watch?v=abc',
      outDir: path.join(os.tmpdir(), 'Download'),
      sponsorblockRemove: 'sponsor',
    }
    // audio kind WITH ffmpeg available: the old message claimed ffmpeg was not
    // installed, which was simply false
    const args = buildDownloadArgs({...base, choice: audioChoice({title: 'v'}), ffmpeg: {available: true}})
    assert.equal(args.includes('--sponsorblock-remove'), false, 'still dropped for audio')
    const said = lines.join('')
    assert.match(said, /solo aplica a videos/, 'must name the real reason')
    assert.equal(/no está disponible|no encontrado/.test(said), false, `must NOT blame ffmpeg: ${said}`)

    // video kind WITHOUT ffmpeg: here the ffmpeg message is the right one
    lines.length = 0
    buildDownloadArgs({...base, choice, ffmpeg: {available: false}})
    assert.match(lines.join(''), /no está disponible/, 'a genuinely missing ffmpeg must still say so')
  } finally {
    process.stderr.write = prevWrite
    restoreTermux()
  }
})

test('P4: the bot-check hint names the working client, not only the cookies (REQ-028)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  try {
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      `#!/bin/sh\nprintf 'ERROR: [youtube] x: Sign in to confirm you are not a bot\\n' >&2\nexit 1\n`,
      {mode: 0o755},
    )
    await assert.rejects(
      download(
        {ytdlp: path.join(bin, 'fake-ytdlp'), url: 'https://youtu.be/x', choice, outDir: '/tmp/Downloads', ffmpeg: {available: false}},
        {onProgress: noop, onProcessing: noop},
      ),
      (error: Error) => {
        // cookies alone often do not clear the check; the client pairing is the
        // part that was missing
        assert.match(error.message, /firefox/, 'Firefox stays the first suggestion')
        assert.match(error.message, /web_safari/, 'the alternate player client must be offered')
        assert.match(error.message, /--arg --extractor-args=youtube:player_client=web_safari/, 'and be copy-pasteable')
        return true
      },
    )
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('REQ-032: --aria2c hands the download to aria2c, and does not duplicate yt-dlp tuning', () => {
  const restoreTermux = termuxEnv(false)
  const writeMock = mock.method(process.stderr, 'write', () => true)
  try {
    const args = buildDownloadArgs({
      url: 'https://example.com/v',
      choice,
      outDir: path.join(os.tmpdir(), 'Downloads'),
      ffmpeg: {available: true},
      aria2c: {available: true},
    })
    const index = args.indexOf('--downloader')
    assert.notEqual(index, -1, '--downloader must be present')
    assert.equal(args[index + 1], 'aria2c')
    // yt-dlp's Aria2cFD already builds -x16 -j16 -s16 --min-split-size 1M
    // --file-allocation=none --no-conf --summary-interval=0 etc. Repeating them
    // here would only let them drift from the yt-dlp the user actually runs.
    assert.equal(args.includes('--downloader-args'), false, 'yt-dlp applies its own tuning')
    // and the progress contract is stated, because ExternalFD only hooks
    // progress once at the end
    const said = writeMock.mock.calls.map(call => String(call.arguments[0])).join('')
    assert.match(said, /el avance lo reporta aria2c/, 'the readout-paced bar must be announced, not discovered')
  } finally {
    writeMock.mock.restore()
    restoreTermux()
  }
})

test('prepareAria2cShim wraps the real aria2c in stdbuf -oL (8.2)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const prevPath = process.env.PATH
  let dir: string | undefined
  try {
    const fake = path.join(bin, 'aria2c')
    fs.writeFileSync(fake, '#!/bin/sh\nexit 0\n', {mode: 0o755})
    process.env.PATH = `${bin}${path.delimiter}${prevPath ?? ''}`
    dir = await prepareAria2cShim()
    assert.ok(dir, 'a shim dir must be created when stdbuf and aria2c exist')
    const shim = fs.readFileSync(path.join(dir, 'aria2c'), 'utf8')
    assert.match(shim, /^#!\/bin\/sh\nexec stdbuf -oL /)
    assert.ok(shim.includes(fake), 'the shim must exec the real binary by absolute path, never itself')
    assert.ok((fs.statSync(path.join(dir, 'aria2c')).mode & 0o111) !== 0, 'the shim must be executable')
  } finally {
    if (prevPath === undefined) delete process.env.PATH
    else process.env.PATH = prevPath
    if (dir) fs.rmSync(dir, {recursive: true, force: true})
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('download() puts the aria2c shim dir first on PATH (8.2)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-out-'))
  const pathOut = path.join(bin, 'path.txt')
  const final = path.join(outDir, 'video.mp4')
  try {
    fs.writeFileSync(final, 'data')
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      [
        '#!/bin/sh',
        `printf "%s\n" "$PATH" > "${pathOut}"`,
        `printf "${final}\n"`,
        'exit 0',
      ].join('\n'),
      {mode: 0o755},
    )
    const filepath = await download(
      {
        ytdlp: path.join(bin, 'fake-ytdlp'),
        url: 'https://example.com/v',
        choice,
        outDir,
        ffmpeg: {available: false},
        aria2cShimDir: '/tmp/herlink-shim-test',
      },
      {onProgress: noop, onProcessing: noop},
    )
    assert.equal(filepath, final)
    assert.ok(
      fs.readFileSync(pathOut, 'utf8').startsWith('/tmp/herlink-shim-test' + path.delimiter),
      'yt-dlp must find the shim before the real aria2c',
    )
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
    fs.rmSync(outDir, {recursive: true, force: true})
  }
})

test('buildDownloadArgs passes the resolved JS runtime, unless the user picked one (8.2)', () => {
  const base = {
    url: 'https://example.com/v',
    choice,
    outDir: '/tmp/Downloads',
    ffmpeg: {available: false},
  }
  const mine = buildDownloadArgs({...base, jsRuntime: 'node:/usr/bin/node'})
  const at = mine.indexOf('--js-runtimes')
  assert.notEqual(at, -1)
  assert.equal(mine[at + 1], 'node:/usr/bin/node')
  const theirs = buildDownloadArgs({
    ...base,
    jsRuntime: 'node:/usr/bin/node',
    extraArgs: ['--js-runtimes', 'deno'],
  })
  assert.equal(theirs.filter(arg => arg === '--js-runtimes').length, 1, 'my runtime must not stack on top of theirs')
  assert.equal(theirs[theirs.indexOf('--js-runtimes') + 1], 'deno')
  assert.equal(buildDownloadArgs(base).includes('--js-runtimes'), false, 'no resolved runtime, no flag')
})

test('buildDownloadArgs passes --impersonate, empty string included (8.6)', () => {
  const base = {
    url: 'https://example.com/v',
    choice,
    outDir: '/tmp/Downloads',
    ffmpeg: {available: false},
  }
  const any = buildDownloadArgs({...base, impersonate: ''})
  const atAny = any.indexOf('--impersonate')
  assert.notEqual(atAny, -1, 'bare impersonate must reach yt-dlp as an empty value')
  assert.equal(any[atAny + 1], '')
  const chrome = buildDownloadArgs({...base, impersonate: 'chrome'})
  assert.equal(chrome[chrome.indexOf('--impersonate') + 1], 'chrome')
  assert.equal(buildDownloadArgs(base).includes('--impersonate'), false, 'no flag requested, nothing passed')
})

test('parseImpersonateTargets reads the table the binary prints (8.6)', () => {
  const stdout = [
    '[info] Available impersonate targets',
    'Client          OS           Source',
    '--------------------------------------',
    'Chrome-133      Macos-15     curl_cffi',
    'Safari-18.4     Ios-18.4     curl_cffi',
    'Firefox-144     Macos-26     curl_cffi',
    '',
  ].join('\n')
  assert.deepEqual(parseImpersonateTargets(stdout), ['Chrome-133', 'Safari-18.4', 'Firefox-144'])
  assert.deepEqual(
    parseImpersonateTargets('[info] Available impersonate targets\nClient  OS  Source\n---\nTor  -  curl_cffi>=0.11 (unavailable)\n'),
    [],
    'rows marked unavailable are not targets a user can pick (8.11 sweep)',
  )
  assert.deepEqual(parseImpersonateTargets('nope'), [])
  assert.deepEqual(parseImpersonateTargets(''), [])
})

test('buildDownloadArgs passes --concurrent-fragments when set (8.11)', () => {
  const base = {
    url: 'https://example.com/v',
    choice,
    outDir: '/tmp/Downloads',
    ffmpeg: {available: false},
  }
  const parallel = buildDownloadArgs({...base, concurrentFragments: 4})
  assert.equal(parallel[parallel.indexOf('--concurrent-fragments') + 1], '4')
  assert.equal(buildDownloadArgs(base).includes('--concurrent-fragments'), false, 'yt-dlp default (1) when unset')
})

test('buildDownloadArgs passes --rate-limit untouched (8.3)', () => {
  const base = {
    url: 'https://example.com/v',
    choice,
    outDir: '/tmp/Downloads',
    ffmpeg: {available: false},
  }
  const capped = buildDownloadArgs({...base, limitRate: '50K'})
  assert.equal(capped[capped.indexOf('--rate-limit') + 1], '50K')
  assert.equal(buildDownloadArgs(base).includes('--rate-limit'), false, 'no cap requested, no flag')
})

test('resolveJsRuntime prefers a deno already on PATH', async () => {
  const rt = await resolveJsRuntime('yt-dlp', {denoWorks: async () => true})
  assert.equal(rt.kind, 'deno')
  assert.equal(rt.arg, undefined, 'yt-dlp finds deno by itself')
})

test('resolveJsRuntime lends my node when the binary knows the flag', async () => {
  const rt = await resolveJsRuntime('yt-dlp', {
    denoWorks: async () => false,
    supportsFlag: async () => true,
    nodeVersion: '24.1.0',
    nodePath: '/x/node',
  })
  assert.deepEqual(rt, {kind: 'node', arg: 'node:/x/node'})
})

test('resolveJsRuntime stays out when the binary predates the flag or node is old', async () => {
  const oldBinary = await resolveJsRuntime('yt-dlp', {
    denoWorks: async () => false,
    supportsFlag: async () => false,
    nodeVersion: '24.1.0',
    nodePath: '/x/node',
  })
  assert.deepEqual(oldBinary, {kind: 'none'})
  const oldNode = await resolveJsRuntime('yt-dlp', {
    denoWorks: async () => false,
    supportsFlag: async () => true,
    nodeVersion: '20.18.0',
    nodePath: '/x/node',
  })
  assert.deepEqual(oldNode, {kind: 'none'})
})

test('searchArgs passes --impersonate when one was resolved (8.6)', () => {
  const mine = searchArgs('gatos', {impersonate: 'chrome'})
  assert.equal(mine.argv[mine.argv.indexOf('--impersonate') + 1], 'chrome')
  const any = searchArgs('gatos', {impersonate: ''})
  assert.equal(any.argv[any.argv.indexOf('--impersonate') + 1], '')
})

test('searchArgs passes the JS runtime unless the user picked one (8.2)', () => {
  const mine = searchArgs('gatos', {jsRuntime: 'node:/x/node'})
  assert.equal(mine.argv[mine.argv.indexOf('--js-runtimes') + 1], 'node:/x/node')
  const theirs = searchArgs('gatos', {jsRuntime: 'node:/x/node', extraArgs: ['--js-runtimes=deno']})
  assert.equal(theirs.argv.includes('node:/x/node'), false)
})

test('REQ-032: without --aria2c the argv is byte-identical to before', () => {
  const restoreTermux = termuxEnv(false)
  const writeMock = mock.method(process.stderr, 'write', () => true)
  try {
    const base = {
      url: 'https://example.com/v',
      choice,
      outDir: path.join(os.tmpdir(), 'Downloads'),
      ffmpeg: {available: true},
    }
    assert.deepEqual(buildDownloadArgs(base), buildDownloadArgs({...base, aria2c: {available: false}}))
    const args = buildDownloadArgs({...base, aria2c: {available: false}})
    assert.equal(args.includes('--downloader'), false, 'not requested → native downloader')
  } finally {
    writeMock.mock.restore()
    restoreTermux()
  }
})

test('REQ-032: --aria2c without aria2c installed says what is missing and how to get it', () => {
  const restoreTermux = termuxEnv(false)
  const writeMock = mock.method(process.stderr, 'write', () => true)
  try {
    const args = buildDownloadArgs({
      url: 'https://example.com/v',
      choice,
      outDir: path.join(os.tmpdir(), 'Downloads'),
      ffmpeg: {available: true},
      aria2c: {available: false},
    })
    // the request is honoured by degrading, never by failing the download
    assert.equal(args.includes('--downloader'), false, 'nothing to hand over to')
    const said = writeMock.mock.calls.map(call => String(call.arguments[0])).join('')
    assert.match(said, /aria2c no está disponible/)
    assert.match(said, /apt install aria2/, 'and how to install it')
    assert.match(said, /pacman -S aria2/, 'Arch install command is shown too')
    assert.equal(/barra de progreso en vivo/.test(said), false, 'no progress notice when nothing changed')
  } finally {
    writeMock.mock.restore()
    restoreTermux()
  }
})

test('REQ-032: on Termux the missing-aria2c hint names pkg, not apt', () => {
  const restoreTermux = termuxEnv(true)
  const writeMock = mock.method(process.stderr, 'write', () => true)
  try {
    buildDownloadArgs({
      url: 'https://example.com/v',
      choice,
      outDir: path.join(os.tmpdir(), 'Downloads'),
      ffmpeg: {available: true},
      aria2c: {available: false},
    })
    const said = writeMock.mock.calls.map(call => String(call.arguments[0])).join('')
    assert.match(said, /pkg install aria2/, 'Termux installs with pkg')
    assert.equal(/apt install/.test(said), false, 'apt is wrong on Termux')
  } finally {
    writeMock.mock.restore()
    restoreTermux()
  }
})

test('findAria2c() reports availability by probing the binary with the flag yt-dlp uses', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  try {
    const restoreTermux = termuxEnv(false)
    const prevPath = process.env.PATH
    try {
      process.env.PATH = bin
      assert.deepEqual(await findAria2c(), {available: false}, 'absent binary → unavailable')
      fs.writeFileSync(path.join(bin, 'aria2c'), '#!/bin/sh\nexit 0\n', {mode: 0o755})
      // Aria2cFD.AVAILABLE_OPT is '-v', so that is the probe herlink must use
      assert.deepEqual(await findAria2c(), {available: true})
    } finally {
      if (prevPath === undefined) delete process.env.PATH
      else process.env.PATH = prevPath
      restoreTermux()
    }
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('REQ-031 RULE: an mp3 with --embed-thumbnail leaves no loose .jpg and carries the cover inside', () => {
  const restoreTermux = termuxEnv(false)
  const writeMock = mock.method(process.stderr, 'write', () => true)
  try {
    const args = buildDownloadArgs({
      url: 'https://example.com/v',
      choice: audioChoice({title: 'v'}),
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: true},
      embedMetadata: true,
      embedThumbnail: true,
    })
    // the cover goes INSIDE the mp3: yt-dlp's EmbedThumbnailPP has an explicit
    // mp3 branch that writes an ID3v2 APIC frame through ffmpeg
    assert.ok(args.includes('--embed-thumbnail'), 'the cover must be embedded')
    // and nothing may make yt-dlp also keep the intermediate on disk. This is
    // the whole rule: yt-dlp (init.py) sets already_have_thumbnail from the
    // USER's --write-thumbnail and only then forces the download. herlink
    // passes the explicit no- flags so a user config cannot override them.
    assert.equal(
      args.includes('--write-thumbnail'),
      false,
      'herlink must never pass --write-thumbnail: it is what leaves a loose .jpg',
    )
    assert.ok(args.includes('--no-write-thumbnail'), 'the no-thumbnail default must be explicit')
    assert.ok(args.includes('--no-keep-video'), 'the no-intermediate default must be explicit')
    assert.equal(args.includes('--write-all-thumbnails'), false)
    // metadata goes inside for audio too, per the rule
    assert.ok(args.includes('--embed-metadata'), 'metadata is embedded in both formats')
  } finally {
    writeMock.mock.restore()
    restoreTermux()
  }
})

test('REQ-031 RULE: subs are never embedded in an mp3, and the user is told they are files (REQ-031)', () => {
  const restoreTermux = termuxEnv(false)
  // own capture array rather than the mock's call list, so it can be reset
  const said: string[] = []
  const prevWrite = process.stderr.write
  process.stderr.write = ((chunk: string | Uint8Array) => {
    said.push(String(chunk))
    return true
  }) as typeof process.stderr.write
  try {
    const args = buildDownloadArgs({
      url: 'https://example.com/v',
      choice: audioChoice({title: 'v'}),
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: true},
      subs: 'es',
    })
    // yt-dlp documents --embed-subs as "only for mp4, webm and mkv videos"
    assert.equal(args.includes('--embed-subs'), false, 'an mp3 has no subtitle track')
    // the request is honoured as separate files, never silently dropped
    assert.ok(args.includes('--write-subs'), 'subs must still be written as files')
    assert.equal(args[args.indexOf('--sub-langs') + 1], 'es')
    assert.match(said.join(''), /archivo aparte/, 'the user must be told they are files, not embedded')

    // --no-embed-subs is the user saying "don't warn me either"
    said.length = 0
    const quiet = buildDownloadArgs({
      url: 'https://example.com/v',
      choice: audioChoice({title: 'v'}),
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: true},
      subs: 'es',
      embedSubs: false,
    })
    assert.ok(quiet.includes('--write-subs'), 'the files are still written')
    assert.equal(said.join(''), '', '--no-embed-subs silences the notice')
  } finally {
    process.stderr.write = prevWrite
    restoreTermux()
  }
})

test('REQ-031 RULE: a video embeds subs and the thumbnail, and never writes a loose thumbnail', () => {
  const restoreTermux = termuxEnv(false)
  const writeMock = mock.method(process.stderr, 'write', () => true)
  try {
    const args = buildDownloadArgs({
      url: 'https://example.com/watch?v=x',
      choice,
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: true},
      subs: 'es',
      embedMetadata: true,
    })
    assert.ok(args.includes('--embed-subs'), 'video subs go inside the mp4')
    assert.ok(args.includes('--embed-thumbnail'))
    assert.equal(args.includes('--write-thumbnail'), false)
    assert.equal(writeMock.mock.callCount(), 0, 'a video embeds silently, no notice needed')
  } finally {
    writeMock.mock.restore()
    restoreTermux()
  }
})

test('REQ-031 RULE: the three embed switches are independent (REQ-031)', () => {
  const restoreTermux = termuxEnv(false)
  const writeMock = mock.method(process.stderr, 'write', () => true)
  try {
    const base = {
      url: 'https://example.com/watch?v=x',
      choice,
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: true},
      embedMetadata: true,
    }
    // metadata off, thumbnail on — the pairing the old coupling could not express
    const thumbOnly = buildDownloadArgs({...base, embedMetadata: false, embedThumbnail: true})
    assert.equal(thumbOnly.includes('--embed-metadata'), false)
    assert.ok(thumbOnly.includes('--embed-thumbnail'), 'the thumbnail can live on its own')

    // thumbnail off, metadata on
    const metaOnly = buildDownloadArgs({...base, embedThumbnail: false})
    assert.ok(metaOnly.includes('--embed-metadata'))
    assert.equal(metaOnly.includes('--embed-thumbnail'), false)

    // both off
    const neither = buildDownloadArgs({...base, embedMetadata: false, embedThumbnail: false})
    assert.equal(neither.includes('--embed-metadata'), false)
    assert.equal(neither.includes('--embed-thumbnail'), false)
  } finally {
    writeMock.mock.restore()
    restoreTermux()
  }
})

test('REQ-034: a size is labelled only when it is exact', () => {
  const restoreTermux = termuxEnv(false)
  // expected strings come from the app's own formatter, not hand-computed MB:
  // it divides by 1024 while labelling KB/MB/GB, so guessing decimal values here
  // asserts the wrong thing
  const size = (bytes: number) => ` · ${formatBytes(bytes)}`
  const hasSize = (label: string) => /KB|MB|GB/.test(label)
  try {
    // exact: the server stated a contentLength. No marker, like yt-dlp's own
    // `filesize` column.
    const exact = buildChoices({
      title: 'v',
      duration: 100,
      formats: [{format_id: '1', ext: 'mp4', vcodec: 'avc1', acodec: 'none', height: 1080, filesize: 50_000_000}],
    })
    assert.ok(exact[0]!.label.endsWith(size(50_000_000)), `exact must be clean, got ${exact[0]!.label}`)
    assert.equal(exact[0]!.label.includes('≈'), false, 'an exact size must not wear the ≈ marker')

    // REQ-040: filesize_approx is peak-bitrate derived and is no longer
    // labelled at all. yt-dlp still derives it — herlink passes
    // --compat-options manifest-filesize-approx — but a wrong number behind a
    // marker is still a wrong number in a column the eye ranks by.
    const approx = buildChoices({
      title: 'v',
      duration: 100,
      formats: [{format_id: '1', ext: 'mp4', vcodec: 'avc1', acodec: 'none', height: 1080, filesize_approx: 50_000_000}],
    })
    assert.equal(hasSize(approx[0]!.label), false, `approx must not be labelled, got ${approx[0]!.label}`)

    // approximate by formula: duration × tbr × 1000/8, verbatim from
    // filesize_from_tbr in yt_dlp/utils/_utils.py
    const fromTbr = buildChoices({
      title: 'v',
      duration: 100,
      formats: [{format_id: '1', ext: 'mp4', vcodec: 'avc1', acodec: 'none', height: 1080, tbr: 4000}],
    })
    // 100s × 4000kbps × 1000/8 = 50 000 000 bytes
    assert.equal(hasSize(fromTbr[0]!.label), false, `tbr-derived must not be labelled, got ${fromTbr[0]!.label}`)

    // an HLS/m3u8 format has no contentLength, so its tbr-derived size is
    // max-bitrate based and must never be shown
    const manifest = buildChoices({
      title: 'v',
      duration: 100,
      formats: [
        {
          format_id: 'm3u8',
          ext: 'mp4',
          vcodec: 'avc1',
          acodec: 'none',
          height: 1080,
          tbr: 4000,
          manifest_url: 'https://example.com/manifest.m3u8',
        },
      ],
    })
    assert.equal(hasSize(manifest[0]!.label), false, `a fragmented format has no exact size, got ${manifest[0]!.label}`)

    // nothing to go on at all → no size segment rather than a fabricated 0
    const unknown = buildChoices({
      title: 'v',
      formats: [{format_id: '1', ext: 'mp4', vcodec: 'avc1', acodec: 'none', height: 1080}],
    })
    assert.equal(hasSize(unknown[0]!.label), false, `no size means no label, got ${unknown[0]!.label}`)
  } finally {
    restoreTermux()
  }
})

test('REQ-038: a combined format reports the video stream size, never the sum', () => {
  const restoreTermux = termuxEnv(false)
  const size = (bytes: number) => formatBytes(bytes)
  try {
    // the reported case: bestvideo 10 MB + bestaudio 2 MB. Summing reported
    // 12 MB, which compounds an overcount — for HLS the video figure is already
    // derived from the MAXIMUM bitrate (yt-dlp YoutubeDL.py:2978) and the audio
    // is a few percent of the weight on top of it.
    const combined = buildChoices({
      title: 'v',
      duration: 100,
      formats: [
        {format_id: 'v', ext: 'mp4', vcodec: 'avc1', acodec: 'none', height: 1080, filesize: 10_000_000},
        {format_id: 'a', ext: 'm4a', vcodec: 'none', acodec: 'mp4a', abr: 128, filesize: 2_000_000},
      ],
    })
    assert.ok(
      combined[0]!.label.endsWith(` · ${size(10_000_000)}`),
      `the video stream alone must be shown, got ${combined[0]!.label}`,
    )
    assert.equal(
      combined[0]!.label.endsWith(` · ${size(12_000_000)}`),
      false,
      `the 10+2 sum must never be shown, got ${combined[0]!.label}`,
    )
    // exact when the video is exact: nothing approximate is being folded in
    assert.equal(combined[0]!.label.includes('≈'), false, `got ${combined[0]!.label}`)

    // a video with no exact filesize shows no size at all, not even its own
    // estimate — the audio's exact filesize does not lend it credibility
    const estimated = buildChoices({
      title: 'v',
      duration: 100,
      formats: [
        {format_id: 'v', ext: 'mp4', vcodec: 'avc1', acodec: 'none', height: 1080, filesize_approx: 10_000_000},
        {format_id: 'a', ext: 'm4a', vcodec: 'none', acodec: 'mp4a', abr: 128, filesize: 2_000_000},
      ],
    })
    assert.equal(
      /KB|MB|GB/.test(estimated[0]!.label),
      false,
      `an estimated video must show no size, got ${estimated[0]!.label}`,
    )

    // a single muxed stream uses its own filesize — unchanged by all this
    const muxed = buildChoices({
      title: 'v',
      duration: 100,
      formats: [
        {format_id: 'v', ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a', height: 1080, filesize: 40_000_000},
        {format_id: 'a', ext: 'm4a', vcodec: 'none', acodec: 'mp4a', abr: 128, filesize: 1_600_000},
      ],
    })
    assert.ok(
      muxed[0]!.label.endsWith(` · ${size(40_000_000)}`),
      `a muxed format uses its own filesize, got ${muxed[0]!.label}`,
    )
  } finally {
    restoreTermux()
  }
})

test('REQ-040: an m3u8 format without a filesize renders no size number at all', () => {
  const restoreTermux = termuxEnv(false)
  // The shape measured on https://youtu.be/nUiWXGA8pAI: 63 formats, the 38
  // carrying a real contentLength are protocol https, and all 21 m3u8_native
  // ones lack filesize. Their tbr is the HLS BANDWIDTH — a peak, not an average
  // (RFC 8216 4.3.4.2) — so the estimate overstated a 144p row by 7.8x, 61.6 MB
  // advertised against 7.9 MB delivered.
  const noNumber = /KB|MB|GB|≈/
  try {
    const manifest = buildChoices({
      title: 'v',
      duration: 721,
      formats: [
        {
          format_id: '603',
          ext: 'mp4',
          vcodec: 'vp09.00.11.08',
          acodec: 'none',
          height: 144,
          tbr: 716.157,
          filesize_approx: 64_543_649,
          manifest_url: 'https://manifest.googlevideo.com/api/manifest/hls_playlist/expire/1/id/x/itag/603/index.m3u8',
        },
      ],
    })
    assert.equal(
      noNumber.test(manifest[0]!.label),
      false,
      `a manifest format must show no size, got ${manifest[0]!.label}`,
    )
    // the pickable facts survive, which is why dropping the number is not
    // dropping the row: height and container are still there. vp09 is not
    // MP4-compatible, so this height is offered as mkv (REQ-037) — the label is
    // exactly the height and the container, with nothing appended
    assert.equal(manifest[0]!.label, '144p · mkv', `got ${manifest[0]!.label}`)

    // the exact twin of that same height, delivered progressively, still gets
    // its size — itag 160 reported 5.4 MB and that is where the bytes landed
    const progressive = buildChoices({
      title: 'v',
      duration: 721,
      formats: [
        {format_id: '160', ext: 'mp4', vcodec: 'avc1.4d400c', acodec: 'none', height: 144, tbr: 63, filesize: 5_400_000},
      ],
    })
    assert.ok(
      progressive[0]!.label.endsWith(` · ${formatBytes(5_400_000)}`),
      `a contentLength format keeps its size, got ${progressive[0]!.label}`,
    )
  } finally {
    restoreTermux()
  }
})

test('REQ-035: bitrate decides quality; the codec only breaks ties', () => {
  // The bug this pins: mp4/avc used to add 10 000 and 5 000 on top of a tbr
  // measured in low thousands, so a 2500 kbps H.264 stream outranked a
  // 6000 kbps VP9 one — 2.4x less data, chosen for its file extension.
  const vp9High = {format_id: 'vp9', ext: 'webm', vcodec: 'vp9', height: 1080, tbr: 6000}
  const avcLow = {format_id: 'avc', ext: 'mp4', vcodec: 'avc1', height: 1080, tbr: 2500}

  assert.ok(
    scoreVideo(vp9High) > scoreVideo(avcLow),
    `6000 kbps VP9 must beat 2500 kbps avc1, got ${scoreVideo(vp9High)} vs ${scoreVideo(avcLow)}`,
  )

  // at equal bitrate the compatible codec still wins — convenience breaks ties
  const vp9Same = {format_id: 'vp9', ext: 'webm', vcodec: 'vp9', height: 1080, tbr: 6000}
  const avcSame = {format_id: 'avc', ext: 'mp4', vcodec: 'avc1', height: 1080, tbr: 6000}
  assert.ok(
    scoreVideo(avcSame) > scoreVideo(vp9Same),
    'with the same data, H.264 in mp4 should still be preferred for playback',
  )
  // and a small real difference in bitrate still beats the container bonus
  const avcSlightlyBetter = {...avcSame, tbr: 6100}
  assert.ok(
    scoreVideo(avcSlightlyBetter) > scoreVideo(vp9Same),
    'a genuine 100 kbps edge is worth more than the container',
  )
})

test('REQ-035: the chosen format for a height is the highest-bitrate one', () => {
  const restoreTermux = termuxEnv(false)
  try {
    // The pick is read off the container now that REQ-040 stopped labelling a
    // size without an exact filesize, and these fixtures carry none. That is a
    // sound proxy rather than a weakened one: a VP9 pick is offered as mkv and
    // an H.264 pick as mp4 (REQ-037), so the container reports the winner.
    // Asserting on a ≈ size that is no longer printed would test nothing.
    const avc = {format_id: 'avc', ext: 'mp4', vcodec: 'avc1', acodec: 'none', height: 1080, tbr: 2500}
    const vp9 = {format_id: 'vp9', ext: 'webm', vcodec: 'vp9', acodec: 'none', height: 1080, tbr: 6000}

    const choices = buildChoices({title: 'v', duration: 100, formats: [avc, vp9]})
    // one choice per height, plus the trailing audio choice
    assert.equal(choices.length, 2, `expected one video choice plus the audio one, got ${choices.length}`)
    assert.equal(
      choices[0]!.label,
      '1080p · mkv',
      `the 6000 kbps VP9 stream must win over the 2500 kbps avc one, got ${choices[0]!.label}`,
    )

    // control: the same fixture without the high-bitrate stream. If the pick
    // were decided by anything other than bitrate, this would still read mkv —
    // so the pair together is what actually proves bitrate is the deciding term
    const control = buildChoices({title: 'v', duration: 100, formats: [avc]})
    assert.equal(
      control[0]!.label,
      '1080p · mp4',
      `removing the VP9 candidate must fall back to avc and read mp4, got ${control[0]!.label}`,
    )
  } finally {
    restoreTermux()
  }
})

test('REQ-037: an mp4 merge prefers AAC, because Opus inside mp4 is a compatibility trap', () => {
  const info = (vcodec: string, ext: string): VideoInfo => ({
    title: 'v',
    duration: 100,
    formats: [{format_id: vcodec, ext, vcodec, acodec: 'none', height: 1080, tbr: 3000}],
  })
  const sortOf = (choices: DownloadChoice[]) => choices[0]!.args[choices[0]!.args.indexOf('-S') + 1]

  // yt-dlp's own mp4 preset pairs --merge-output-format mp4 with acodec:aac
  // (yt_dlp/options.py:156). herlink merged to mp4 without it, so a real 1080p
  // download came out as H.264 + Opus inside an MP4 container, which plenty of
  // players, phones, browsers and editors refuse to decode.
  assert.equal(
    sortOf(buildChoices(info('avc1', 'mp4'), {available: true})),
    'vcodec:avc,acodec:aac',
    'an mp4 target must prefer an mp4-compatible audio codec',
  )

  // mkv carries Opus perfectly well, so forcing aac there would throw away a
  // better codec for nothing — the preference is conditional on the container
  assert.equal(
    sortOf(buildChoices(info('vp9', 'webm'), {available: true})),
    'vcodec:avc',
    'an mkv target must not downgrade the audio codec',
  )
})

test('buildDownloadArgs() sends SponsorBlock only for a video, and only with ffmpeg (REQ-029)', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const base = {
      url: 'https://www.youtube.com/watch?v=abc',
      choice,
      outDir: path.join(os.tmpdir(), 'Download'),
      ffmpeg: {available: true},
      sponsorblockRemove: 'sponsor,intro',
    }
    // happy path: video + ffmpeg → both the value and the flag are present
    const withFfmpeg = buildDownloadArgs(base)
    assert.equal(withFfmpeg[withFfmpeg.indexOf('--sponsorblock-remove') + 1], 'sponsor,intro')
    assert.equal(withFfmpeg.includes('--sponsorblock-mark'), false, 'mark was not asked for')

    // mark can be sent alongside remove; yt-dlp resolves the overlap
    const both = buildDownloadArgs({...base, sponsorblockMark: 'all'})
    assert.equal(both[both.indexOf('--sponsorblock-remove') + 1], 'sponsor,intro')
    assert.equal(both[both.indexOf('--sponsorblock-mark') + 1], 'all')

    // no ffmpeg → dropped with a warning, never a failed download
    const noFfmpeg = buildDownloadArgs({...base, ffmpeg: {available: false}})
    assert.equal(noFfmpeg.includes('--sponsorblock-remove'), false, 'SponsorBlock needs ffmpeg to cut')
    assert.equal(noFfmpeg.includes('--sponsorblock-mark'), false)

    // audio kind → never relevant, even with ffmpeg present
    const audio = buildDownloadArgs({...base, choice: audioChoice({title: 'v'})})
    assert.equal(audio.includes('--sponsorblock-remove'), false, 'SponsorBlock is a YouTube video feature')

    // not requested → nothing emitted
    const off = buildDownloadArgs({url: base.url, choice, outDir: base.outDir, ffmpeg: {available: true}})
    assert.equal(off.includes('--sponsorblock-remove'), false)
    assert.equal(off.includes('--sponsorblock-mark'), false)
  } finally {
    restoreTermux()
  }
})

test('buildDownloadArgs() passes both --cookies and --cookies-from-browser through (REQ-028)', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const args = buildDownloadArgs({
      url: 'https://example.com/v',
      choice,
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      access: {cookies: '/tmp/cookies.txt', cookiesFromBrowser: 'firefox'},
    })
    const flagIndex = (flag: string) => args.indexOf(flag)
    assert.notEqual(flagIndex('--cookies'), -1, '--cookies must be present')
    assert.notEqual(flagIndex('--cookies-from-browser'), -1, '--cookies-from-browser must be present')
    assert.equal(args[flagIndex('--cookies') + 1], '/tmp/cookies.txt')
    assert.equal(args[flagIndex('--cookies-from-browser') + 1], 'firefox')
    // the url is the positional FIRST element by design; the cookie options must
    // arrive as real flags after it, never as bare positionals that yt-dlp
    // would read as extra urls
    assert.equal(args[0], 'https://example.com/v')
    assert.ok(flagIndex('--cookies') > 0)
  } finally {
    restoreTermux()
  }
})

test('findFfmpeg() on Termux without ffmpeg reports unavailable and stays silent (D4)', async () => {
  // it runs while Ink owns the terminal: a hint printed to stderr lands on top
  // of the frame. The picker carries the same hint inline instead.
  const restoreTermux = termuxEnv(true)
  const restorePath = withPath('/nonexistent')
  const writeMock = mock.method(process.stderr, 'write', () => true)
  try {
    const status = await findFfmpeg()
    assert.deepEqual(status, {available: false})
    assert.equal(writeMock.mock.callCount(), 0)
  } finally {
    writeMock.mock.restore()
    restorePath()
    restoreTermux()
  }
})

test('findFfmpeg() on Termux with ffmpeg on PATH reports available with no location and no hint (D4)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  try {
    fs.writeFileSync(path.join(bin, 'ffmpeg'), '#!/bin/sh\nexit 0\n', {mode: 0o755})
    const restoreTermux = termuxEnv(true)
    const restorePath = withPath(bin)
    const writeMock = mock.method(process.stderr, 'write', () => true)
    try {
      const status = await findFfmpeg()
      // PATH ffmpeg: available, but no location — yt-dlp finds it itself
      assert.deepEqual(status, {available: true})
      assert.equal(writeMock.mock.callCount(), 0)
    } finally {
      writeMock.mock.restore()
      restorePath()
      restoreTermux()
    }
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

const choice: DownloadChoice = {label: '1080p · mp4', kind: 'video', args: ['-f', 'bv*+ba/b']}

const VIDEO_INFO: VideoInfo = {
  title: 'test',
  formats: [
    {format_id: '1', vcodec: 'avc1', acodec: 'mp4a', height: 720, ext: 'mp4'},
    {format_id: '2', vcodec: 'avc1', acodec: 'none', height: 1080, ext: 'mp4'},
    {format_id: '3', acodec: 'mp4a', vcodec: 'none', abr: 128, ext: 'm4a'},
  ],
}

test('isPlaylistInfo() detects playlists via extractor_key, _type and playlist_id (D7)', () => {
  // --no-playlist first-entry JSON keeps extractor_key "Youtube" — the
  // playlist_id is the reliable signal (D7)
  assert.equal(isPlaylistInfo({title: 'x', extractor_key: 'Youtube', playlist_id: 'PL123'}), true)
  assert.equal(isPlaylistInfo({title: 'x', extractor_key: 'Youtube:playlist'}), true)
  assert.equal(isPlaylistInfo({title: 'x', _type: 'playlist'}), true)
})

test('isPlaylistInfo() returns false for a plain single video', () => {
  assert.equal(isPlaylistInfo({title: 'x'}), false)
  assert.equal(isPlaylistInfo({title: 'x', extractor_key: 'Youtube'}), false)
  assert.equal(isPlaylistInfo({title: 'x', _type: 'video'}), false)
})

test('playlistOptions() returns max-quality and standard 360p choices with the count (REQ-018)', () => {
  const options = playlistOptions({title: 'x', playlist_id: 'PL123', playlist_count: 5})
  assert.equal(options.length, 4, 'three download options plus the 9.2 entry-picker lead-in')
  assert.deepEqual(options[0], {
    kind: 'video',
    label: 'Lista · MAX (5)',
    args: [
      '-f',
      'bv*[height<=1080]+ba/b[height<=1080]/b',
      '-S',
      'vcodec:avc',
      '--merge-output-format',
      'mp4',
      '--user-agent',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0',
    ],
    playlist: true,
  })
  assert.deepEqual(options[1], {
    kind: 'video',
    label: 'Lista · 360p (5)',
    args: ['-f', 'bv*[height<=360]+ba/b[height<=360]', '--merge-output-format', 'mp4'],
    playlist: true,
  })
  assert.deepEqual(options[2], {
    kind: 'audio',
    label: 'Lista · AUDIO (5)',
    args: ['-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0'],
    playlist: true,
  })
  assert.deepEqual(options[3], {
    kind: 'video',
    label: 'Elegir videos (5)',
    args: [],
    playlist: true,
    pickEntries: true,
  })
  assert.deepEqual(playlistOptions({title: 'x'}), [], 'single videos get no playlist options')
})

test('playlistOptions() falls back to a generic label when the count is unknown (D13)', () => {
  const options = playlistOptions({title: 'x', extractor_key: 'X:playlist'})
  assert.equal(options.length, 4)
  assert.equal(options[0]!.label, 'Lista · MAX (todos)')
  assert.equal(options[1]!.label, 'Lista · 360p (todos)')
  assert.equal(options[2]!.label, 'Lista · AUDIO (todos)')
  assert.equal(options[3]!.label, 'Elegir videos (todos)')
  assert.equal(options[0]!.playlist, true)
  assert.equal(options[1]!.playlist, true)
  assert.equal(options[2]!.playlist, true)
  assert.equal(options[3]!.pickEntries, true)
})

test('playlist labels follow the active locale, including the unknown-count fallback', () => {
  const previous = getActiveLocale()
  try {
    setActiveLocale('en')
    const options = playlistOptions({title: 'x', playlist_id: 'PL123', playlist_count: 2})
    assert.deepEqual(
      options.map(option => option.label),
      ['Playlist · MAX (2)', 'Playlist · 360p (2)', 'Playlist · AUDIO (2)', 'Choose videos (2)'],
    )
    const unknown = playlistOptions({title: 'x', extractor_key: 'X:playlist'})
    assert.deepEqual(
      unknown.map(option => option.label),
      ['Playlist · MAX (all)', 'Playlist · 360p (all)', 'Playlist · AUDIO (all)', 'Choose videos (all)'],
    )
  } finally {
    setActiveLocale(previous)
  }
})

test('playlistItems() expands a playlist url into per-entry items with 1-based indexes (D8)', () => {
  assert.deepEqual(playlistItems('https://example.com/pl', 3), [
    {url: 'https://example.com/pl', playlistIndex: 1},
    {url: 'https://example.com/pl', playlistIndex: 2},
    {url: 'https://example.com/pl', playlistIndex: 3},
  ])
  assert.deepEqual(playlistItems('https://example.com/pl', 1), [{url: 'https://example.com/pl', playlistIndex: 1}])
})

test('playlistItems() with a zero count yields no items (REQ-019)', () => {
  assert.deepEqual(playlistItems('https://example.com/pl', 0), [])
})

test('bestChoice() returns the top video and audioChoice() the mp3 option', () => {
  const best = bestChoice(VIDEO_INFO)
  assert.equal(best.kind, 'video')
  assert.ok(best.args.some(a => a.includes('1080')), 'top fixture height must be the best choice')
  // no formats at all — falls back to the "mejor disponible" video choice
  assert.equal(bestChoice({title: 'sin formatos'}).kind, 'video')
  const audio = audioChoice(VIDEO_INFO)
  assert.equal(audio.kind, 'audio')
  assert.ok(audio.args.includes('-x'))
  assert.ok(audio.args.includes('mp3'))
})

test('buildChoices() labels VP9-only heights as mkv not mp4 (BUG-1: no H.264 above 1080p on YouTube)', () => {
  // A 2160p format that is VP9-only cannot be merged into MP4 (`[mov] vp9 only
  // supported in MP4` — yt-dlp #10500). It must surface as mkv so the download
  // actually succeeds instead of failing at the merge step.
  const info: VideoInfo = {
    title: 'vp9-2160',
    formats: [
      {format_id: '10', vcodec: 'vp09', acodec: 'none', height: 2160, ext: 'webm'},
      {format_id: '11', vcodec: 'avc1', acodec: 'none', height: 1080, ext: 'mp4'},
      {format_id: '12', acodec: 'mp4a', vcodec: 'none', abr: 128, ext: 'm4a'},
    ],
  }
  const choices = buildChoices(info)
  const vp9 = choices.find(c => c.kind === 'video' && c.label.includes('2160'))
  assert.ok(vp9, '2160p choice must exist')
  assert.ok(vp9.label.includes('mkv'), `2160p label must say mkv, got: ${vp9.label}`)
  assert.ok(vp9.args.includes('--merge-output-format') && vp9.args.includes('mkv'), 'VP9 choice must merge to mkv')
  const h264 = choices.find(c => c.kind === 'video' && c.label.includes('1080'))
  assert.ok(h264, '1080p H.264 choice must exist')
  assert.ok(h264!.label.includes('mp4'), '1080p H.264 choice must stay mp4')
  assert.ok(h264!.args.includes('mp4'), 'H.264 choice must merge to mp4')
})

test('buildChoices() is identical whether or not ffmpeg answers (BUG-3 regression)', () => {
  // A half-upgraded ffmpeg exits non-zero, and gating the picker on that
  // emptied it down to audio for EVERY video. Availability is a warning; it
  // must never subtract a choice or rewrite an argument.
  const info: VideoInfo = {
    title: 'same-list',
    formats: [
      {format_id: '1', vcodec: 'avc1', acodec: 'mp4a', height: 720, ext: 'mp4'},
      {format_id: '3', acodec: 'mp4a', vcodec: 'none', abr: 128, ext: 'm4a'},
    ],
  }
  assert.deepEqual(buildChoices(info, {available: false}), buildChoices(info, {available: true}))
  assert.deepEqual(buildChoices(info, {available: false}), buildChoices(info))
})

test('buildChoices() keeps a split-only video resolution even with ffmpeg unreachable', () => {
  // the real shape of a modern YouTube video: every stream is either video-only
  // or audio-only. The resolution still belongs in the list — hiding it turned
  // a repairable environment problem into "this video has no video".
  const dashOnly: VideoInfo = {
    title: 'dash',
    formats: [
      {format_id: '137', vcodec: 'avc1.640028', acodec: 'none', height: 1080, ext: 'mp4'},
      {format_id: '140', vcodec: 'none', acodec: 'mp4a.40.2', abr: 128, ext: 'm4a'},
    ],
  }
  for (const ffmpeg of [{available: false}, {available: true}, undefined]) {
    const choices = buildChoices(dashOnly, ffmpeg)
    assert.ok(
      choices.some(choice => choice.kind === 'video' && choice.label.startsWith('1080p')),
      `1080p must stay on offer (ffmpeg=${JSON.stringify(ffmpeg)})`,
    )
    assert.ok(choices.some(choice => choice.kind === 'audio'))
  }
})

test('buildChoices() labels the merge target, not the source container', () => {
  const progressive: VideoInfo = {
    title: 'progressive',
    formats: [
      {format_id: '18', vcodec: 'avc1', acodec: 'mp4a', height: 360, ext: 'mp4'},
      {format_id: '43', vcodec: 'vp8', acodec: 'vorbis', height: 360, ext: 'webm'},
    ],
  }
  const mergeTarget = (args: readonly string[]) =>
    args[args.indexOf('--merge-output-format') + 1]
  for (const ffmpeg of [{available: false}, {available: true}]) {
    const [video] = buildChoices(progressive, ffmpeg)
    // the H.264/mp4 candidate beats VP9/webm at equal height, so this height
    // really does land in mp4 — the label has to say so, ffmpeg or not
    assert.equal(video!.label, '360p · mp4')
    assert.equal(mergeTarget(video!.args), 'mp4')
  }
  // no H.264 at this height (YouTube above 1080p): VP9 cannot go into MP4, so
  // the label and the flag both switch to mkv instead of promising a broken file
  const vp9Only: VideoInfo = {
    title: 'vp9',
    formats: [{format_id: '308', vcodec: 'vp9', acodec: 'none', height: 1440, ext: 'webm'}],
  }
  const [vp9] = buildChoices(vp9Only, {available: false})
  assert.equal(vp9!.label, '1440p · mkv')
  assert.equal(mergeTarget(vp9!.args), 'mkv')
})

test('a selector failure without ffmpeg names the missing muxer and the command', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-dl-'))
  const message =
    'ERROR: [youtube] 5wgnAEL3Cls: Requested format is not available. Use --list-formats for a list of available formats'
  try {
    fs.writeFileSync(path.join(bin, 'fake-ytdlp'), `#!/bin/sh\nprintf '%s\\n' '${message.replace(/'/g, "'\\''")}' >&2\nexit 1\n`, {
      mode: 0o755,
    })
    const fake = path.join(bin, 'fake-ytdlp')
    const run = (available: boolean) =>
      download(
        {ytdlp: fake, url: 'https://youtu.be/5wgnAEL3Cls', choice, outDir, ffmpeg: {available}},
        {onProgress: noop, onProcessing: noop},
      ).then(
        () => '',
        (error: Error) => error.message,
      )

    const without = await run(false)
    assert.match(without, /ffmpeg/i, `the reason must name ffmpeg, got: ${without}`)
    assert.match(without, /pkg install ffmpeg/, `the message must carry the fix, got: ${without}`)

    // with ffmpeg installed the same text means something else entirely — a
    // changed site, not a missing tool — so it is passed through untouched
    const withFfmpeg = await run(true)
    assert.match(withFfmpeg, /Requested format is not available/)
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
    fs.rmSync(outDir, {recursive: true, force: true})
  }
})

test('buildDownloadArgs() adds --restrict-filenames on Termux shared storage', () => {
  const restoreTermux = termuxEnv(true)
  try {
    const args = buildDownloadArgs({
      url: 'https://example.com/v',
      choice,
      outDir: path.join(os.homedir(), 'storage', 'downloads'),
      ffmpeg: {available: false},
    })
    assert.ok(args.includes('--restrict-filenames'))
  } finally {
    restoreTermux()
  }
})

test('buildDownloadArgs() skips --restrict-filenames on Termux outside shared storage', () => {
  const restoreTermux = termuxEnv(true)
  try {
    const args = buildDownloadArgs({
      url: 'https://example.com/v',
      choice,
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: false},
    })
    assert.ok(!args.includes('--restrict-filenames'))
  } finally {
    restoreTermux()
  }
})

test('buildDownloadArgs() pins the desktop sequence and adds no --restrict-filenames', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const args = buildDownloadArgs(
      {
        url: 'https://example.com/v',
        choice,
        outDir: path.join(os.homedir(), 'Downloads'),
        ffmpeg: {available: false},
      },
    )
    // golden array — pins the exact desktop argument sequence so any future
    // reordering, drop, or unconditional insertion fails this test (REQ-08)
    assert.deepEqual(args, [
      'https://example.com/v',
      '-f',
      'bv*+ba/b',
      '--continue',
      '--no-keep-video',
      '--no-write-thumbnail',
      // Rate limiting and retry for reliability
      '--sleep-requests',
      '1',
      '--extractor-retries',
      '3',
      '--retries',
      '10',
      '--fragment-retries',
      '10',
      '--retry-sleep',
      '1',
      '--socket-timeout',
      '30',
      '--no-playlist',
      '--no-warnings',
      '--newline',
      '--no-quiet',
      '--progress',
      '--progress-template',
      'download:HERLINK|%(info.format_id)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s',
      '--print',
      'after_move:filepath',
      '--no-simulate',
      '-o',
      path.join(os.homedir(), 'Downloads', '%(title).60s [%(height)sp].%(ext)s'),
    ])
  } finally {
    restoreTermux()
  }
})

test('buildDownloadArgs() adds --continue after the choice args when resume is set', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const args = buildDownloadArgs(
      {
        url: 'https://example.com/v',
        choice,
        outDir: path.join(os.homedir(), 'Downloads'),
        ffmpeg: {available: false},
        resume: true,
      },
    )
    // golden array — --continue lands right after choice.args, before the tail
    assert.deepEqual(args, [
      'https://example.com/v',
      '-f',
      'bv*+ba/b',
      '--continue',
      '--no-keep-video',
      '--no-write-thumbnail',
      // Rate limiting and retry for reliability
      '--sleep-requests',
      '1',
      '--extractor-retries',
      '3',
      '--retries',
      '10',
      '--fragment-retries',
      '10',
      '--retry-sleep',
      '1',
      '--socket-timeout',
      '30',
      '--no-playlist',
      '--no-warnings',
      '--newline',
      '--no-quiet',
      '--progress',
      '--progress-template',
      'download:HERLINK|%(info.format_id)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s',
      '--print',
      'after_move:filepath',
      '--no-simulate',
      '-o',
      path.join(os.homedir(), 'Downloads', '%(title).60s [%(height)sp].%(ext)s'),
    ])
  } finally {
    restoreTermux()
  }
})

test('buildDownloadArgs() inserts --cookies right after the url when cookies are set', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const args = buildDownloadArgs(
      {
        url: 'https://example.com/v',
        choice,
        outDir: path.join(os.homedir(), 'Downloads'),
        ffmpeg: {available: false},
        access: {cookies: '/tmp/cookies.txt'},
      },
    )
    // golden array — --cookies <file> lands between the url and choice.args
    assert.deepEqual(args, [
      'https://example.com/v',
      '--cookies',
      '/tmp/cookies.txt',
      '-f',
      'bv*+ba/b',
      '--continue',
      '--no-keep-video',
      '--no-write-thumbnail',
      // Rate limiting and retry for reliability
      '--sleep-requests',
      '1',
      '--extractor-retries',
      '3',
      '--retries',
      '10',
      '--fragment-retries',
      '10',
      '--retry-sleep',
      '1',
      '--socket-timeout',
      '30',
      '--no-playlist',
      '--no-warnings',
      '--newline',
      '--no-quiet',
      '--progress',
      '--progress-template',
      'download:HERLINK|%(info.format_id)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s',
      '--print',
      'after_move:filepath',
      '--no-simulate',
      '-o',
      path.join(os.homedir(), 'Downloads', '%(title).60s [%(height)sp].%(ext)s'),
    ])
  } finally {
    restoreTermux()
  }
})

test('buildDownloadArgs() keeps a cookies path starting with "-" as its own argv element', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const args = buildDownloadArgs({
      url: 'https://example.com/v',
      choice,
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: false},
      access: {cookies: '-strange-cookies'},
    })
    // spawn() receives separate argv elements — never a merged "--cookies=-x"
    const flagIndex = args.indexOf('--cookies')
    assert.notEqual(flagIndex, -1, '--cookies must be present')
    assert.equal(args[flagIndex + 1], '-strange-cookies')
  } finally {
    restoreTermux()
  }
})

test('probe() passes --cookies <file> to the yt-dlp argv (REQ-007)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const argsOut = path.join(bin, 'args.txt')
  try {
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$FAKE_ARGS_OUT"\nprintf \'{"title":"fake"}\'\n',
      {mode: 0o755},
    )
    const prev = process.env.FAKE_ARGS_OUT
    process.env.FAKE_ARGS_OUT = argsOut
    try {
      const {info, infoJsonPath} = await probe(
        path.join(bin, 'fake-ytdlp'),
        'https://example.com/v',
        undefined,
        {cookies: '/tmp/cookies.txt'},
      )
      assert.equal(info.title, 'fake')
      const argv = fs.readFileSync(argsOut, 'utf8').trim().split('\n')
      assert.ok(argv.includes('--cookies'))
      assert.equal(argv[argv.indexOf('--cookies') + 1], '/tmp/cookies.txt')
      await fs.promises.rm(infoJsonPath, {force: true})
    } finally {
      if (prev === undefined) delete process.env.FAKE_ARGS_OUT
      else process.env.FAKE_ARGS_OUT = prev
    }
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('probe() passes --js-runtimes when a runtime was resolved (8.2)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const argsOut = path.join(bin, 'args.txt')
  try {
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$FAKE_ARGS_OUT"\nprintf \'{"title":"fake"}\'\n',
      {mode: 0o755},
    )
    const prev = process.env.FAKE_ARGS_OUT
    process.env.FAKE_ARGS_OUT = argsOut
    try {
      const {infoJsonPath} = await probe(path.join(bin, 'fake-ytdlp'), 'https://example.com/v', undefined, undefined, false, {
        jsRuntime: 'node:/x/node',
        impersonate: 'chrome',
      })
      const argv = fs.readFileSync(argsOut, 'utf8').trim().split('\n')
      assert.equal(argv[argv.indexOf('--js-runtimes') + 1], 'node:/x/node')
      assert.equal(argv[argv.indexOf('--impersonate') + 1], 'chrome')
      await fs.promises.rm(infoJsonPath, {force: true})
    } finally {
      if (prev === undefined) delete process.env.FAKE_ARGS_OUT
      else process.env.FAKE_ARGS_OUT = prev
    }
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('probe() omits --cookies when none are given', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const argsOut = path.join(bin, 'args.txt')
  try {
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$FAKE_ARGS_OUT"\nprintf \'{"title":"fake"}\'\n',
      {mode: 0o755},
    )
    const prev = process.env.FAKE_ARGS_OUT
    process.env.FAKE_ARGS_OUT = argsOut
    try {
      const {info, infoJsonPath} = await probe(path.join(bin, 'fake-ytdlp'), 'https://example.com/v')
      assert.equal(info.title, 'fake')
      const argv = fs.readFileSync(argsOut, 'utf8').trim().split('\n')
      assert.ok(!argv.includes('--cookies'))
      await fs.promises.rm(infoJsonPath, {force: true})
    } finally {
      if (prev === undefined) delete process.env.FAKE_ARGS_OUT
      else process.env.FAKE_ARGS_OUT = prev
    }
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})


test('probe() reuses the read cache and skips a second extraction', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const calls = path.join(bin, 'calls.txt')
  try {
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      '#!/bin/sh\nprintf "x\\n" >> "$FAKE_CALLS"\nprintf \'{"title":"cached"}\'\n',
      {mode: 0o755},
    )
    const prev = process.env.FAKE_CALLS
    process.env.FAKE_CALLS = calls
    try {
      const first = await probe(path.join(bin, 'fake-ytdlp'), 'https://example.com/cache-hit')
      const second = await probe(path.join(bin, 'fake-ytdlp'), 'https://example.com/cache-hit')
      assert.equal(fs.readFileSync(calls, 'utf8').trim().split('\n').length, 1, 'only the first probe may spawn')
      assert.equal(second.info.title, 'cached')
      assert.equal(second.infoJsonPath, first.infoJsonPath)
      assert.equal(second.cached, true)
      assert.equal(fs.existsSync(second.infoJsonPath), true)
    } finally {
      if (prev === undefined) delete process.env.FAKE_CALLS
      else process.env.FAKE_CALLS = prev
    }
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('probe() re-extracts when extra args change the extraction surface', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const calls = path.join(bin, 'calls.txt')
  const argsOut = path.join(bin, 'args.txt')
  try {
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      '#!/bin/sh\nprintf "x\\n" >> "$FAKE_CALLS"\nprintf \'%s\\n\' "$@" >> "$FAKE_ARGS"\nprintf \'{"title":"args"}\'\n',
      {mode: 0o755},
    )
    const prevCalls = process.env.FAKE_CALLS
    const prevArgs = process.env.FAKE_ARGS
    process.env.FAKE_CALLS = calls
    process.env.FAKE_ARGS = argsOut
    try {
      const fake = path.join(bin, 'fake-ytdlp')
      await probe(fake, 'https://example.com/cache-args', undefined, undefined, false, {
        extraArgs: ['--proxy=http://127.0.0.1:8080'],
      })
      await probe(fake, 'https://example.com/cache-args', undefined, undefined, false, {
        extraArgs: ['--proxy=http://127.0.0.1:9090'],
      })
      assert.equal(fs.readFileSync(calls, 'utf8').trim().split('\n').length, 2, 'different proxy must miss the cache')
      assert.match(fs.readFileSync(argsOut, 'utf8'), /--proxy=http:\/\/127\.0\.0\.1:9090/)
    } finally {
      if (prevCalls === undefined) delete process.env.FAKE_CALLS
      else process.env.FAKE_CALLS = prevCalls
      if (prevArgs === undefined) delete process.env.FAKE_ARGS
      else process.env.FAKE_ARGS = prevArgs
    }
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('probe() re-extracts after the read-cache TTL expires', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const calls = path.join(bin, 'calls.txt')
  try {
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      '#!/bin/sh\nprintf "x\\n" >> "$FAKE_CALLS"\nprintf \'{"title":"expiry"}\'\n',
      {mode: 0o755},
    )
    const prev = process.env.FAKE_CALLS
    process.env.FAKE_CALLS = calls
    try {
      const fake = path.join(bin, 'fake-ytdlp')
      const first = await probe(fake, 'https://example.com/cache-expiry')
      const old = new Date(Date.now() - READ_CACHE_TTL_MS - 1_000)
      fs.utimesSync(first.infoJsonPath, old, old)
      const second = await probe(fake, 'https://example.com/cache-expiry')
      assert.equal(fs.readFileSync(calls, 'utf8').trim().split('\n').length, 2, 'expired entry must re-extract')
      assert.equal(second.cached, true)
    } finally {
      if (prev === undefined) delete process.env.FAKE_CALLS
      else process.env.FAKE_CALLS = prev
    }
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('buildDownloadArgs replays a cached probe with --load-info-json', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const base = {
      url: 'https://example.com/v',
      choice,
      outDir: '/tmp/Downloads',
      ffmpeg: {available: false},
      infoJsonPath: '/tmp/herlink-info-cache.json',
    }
    const args = buildDownloadArgs(base)
    assert.deepEqual(args.slice(0, 2), ['--load-info-json', '/tmp/herlink-info-cache.json'])
    assert.equal(args.includes('https://example.com/v'), false, 'the URL is ignored by --load-info-json')
    assert.ok(args.includes('--no-playlist'))

    const playlist = buildDownloadArgs({...base, playlist: true})
    assert.equal(playlist.includes('--load-info-json'), false, 'playlists keep the URL path')
    assert.ok(playlist.includes('https://example.com/v'))
  } finally {
    restoreTermux()
  }
})

const AUDIO_CHOICE: DownloadChoice = {
  label: 'solo audio · mp3',
  kind: 'audio',
  args: ['-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0'],
}

const DESKTOP_TAIL = [
  // Rate limiting and retry for reliability
  '--sleep-requests',
  '1',
  '--extractor-retries',
  '3',
  '--retries',
  '10',
  '--fragment-retries',
  '10',
  '--retry-sleep',
  '1',
  '--socket-timeout',
  '30',
  '--no-playlist',
  '--no-warnings',
  '--newline',
  '--no-quiet',
  '--progress',
  '--progress-template',
  'download:HERLINK|%(info.format_id)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s',
  '--print',
  'after_move:filepath',
  '--no-simulate',
  '-o',
  path.join(os.homedir(), 'Downloads', '%(title).60s [%(height)sp].%(ext)s'),
]

test('buildDownloadArgs() embeds metadata + thumbnail with ffmpeg and passes --ffmpeg-location (REQ-009)', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const args = buildDownloadArgs(
      {
        url: 'https://example.com/v',
        choice,
        outDir: path.join(os.homedir(), 'Downloads'),
        ffmpeg: {available: true, location: '/usr/bin/ffmpeg'},
        embedMetadata: true,
      },
    )
    // golden array — embed block lands between choice.args and the tail;
    // --ffmpeg-location comes from ffmpeg.location at the very end
    assert.deepEqual(args, [
      'https://example.com/v',
      '-f',
      'bv*+ba/b',
      '--continue',
      '--no-keep-video',
      '--no-write-thumbnail',
      '--embed-metadata',
      '--embed-thumbnail',
      ...DESKTOP_TAIL,
      '--ffmpeg-location',
      '/usr/bin/ffmpeg',
    ])
  } finally {
    restoreTermux()
  }
})

test('buildDownloadArgs() skips embed flags without ffmpeg and says nothing on stderr (REQ-011)', () => {
  const restoreTermux = termuxEnv(false)
  const writeMock = mock.method(process.stderr, 'write', () => true)
  try {
    const args = buildDownloadArgs({
      url: 'https://example.com/v',
      choice,
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: false},
      embedMetadata: true,
    })
    assert.ok(!args.includes('--embed-metadata'), 'embed flags must be skipped, not passed to yt-dlp')
    assert.ok(!args.includes('--embed-thumbnail'))
    // stderr is not a place to talk during a render: the write lands on top of
    // the Ink frame and the screen tears. The picker explains the missing
    // ffmpeg before the run, which is where the user can still act on it.
    assert.equal(writeMock.mock.callCount(), 0, 'no stderr chatter while the interface is drawing')
  } finally {
    writeMock.mock.restore()
    restoreTermux()
  }
})

test('buildDownloadArgs() omits embed flags when embedMetadata is off even with ffmpeg (REQ-010)', () => {
  const restoreTermux = termuxEnv(false)
  const writeMock = mock.method(process.stderr, 'write', () => true)
  try {
    const args = buildDownloadArgs({
      url: 'https://example.com/v',
      choice,
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: true},
      embedMetadata: false,
    })
    // the off-switch resolved at parse (D3) — nothing to embed, no warn
    assert.ok(!args.includes('--embed-metadata'))
    assert.ok(!args.includes('--embed-thumbnail'))
    assert.equal(writeMock.mock.callCount(), 0)
  } finally {
    writeMock.mock.restore()
    restoreTermux()
  }
})

test('buildDownloadArgs() writes --write-subs --sub-langs and --embed-subs with ffmpeg (REQ-012/013)', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const args = buildDownloadArgs(
      {
        url: 'https://example.com/v',
        choice,
        outDir: path.join(os.homedir(), 'Downloads'),
        ffmpeg: {available: true},
        subs: 'es,en',
      },
    )
    // golden array — subs block lands between choice.args and the tail
    assert.deepEqual(args, [
      'https://example.com/v',
      '-f',
      'bv*+ba/b',
      '--continue',
      '--no-keep-video',
      '--no-write-thumbnail',
      '--write-subs',
      '--sub-langs',
      'es,en',
      '--embed-subs',
      '--compat-options',
      'no-keep-subs',
      ...DESKTOP_TAIL,
    ])
  } finally {
    restoreTermux()
  }
})

test('buildDownloadArgs() --subs with no langs writes --write-subs only plus --embed-subs (REQ-012)', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const args = buildDownloadArgs({
      url: 'https://example.com/v',
      choice,
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: true},
      subs: '',
    })
    assert.ok(args.includes('--write-subs'))
    assert.ok(!args.includes('--sub-langs'), 'no langs → all auto-downloadable subs')
    assert.ok(args.includes('--embed-subs'))
    assert.ok(args.includes('--compat-options'))
    assert.ok(args.includes('no-keep-subs'), 'the sidecar must be deleted after embedding')
  } finally {
    restoreTermux()
  }
})

test('buildDownloadArgs() leaves --embed-subs alone when no sidecar was requested', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const args = buildDownloadArgs({
      url: 'https://example.com/v',
      choice,
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: true},
      embedSubs: true,
    })
    assert.ok(args.includes('--embed-subs'))
    assert.ok(!args.includes('--write-subs'), 'yt-dlp fetches the subs itself for --embed-subs')
    assert.ok(!args.includes('no-keep-subs'), 'nothing was written, so nothing needs deleting')
  } finally {
    restoreTermux()
  }
})

test('buildDownloadArgs() omits --embed-subs without ffmpeg and says nothing on stderr (REQ-013)', () => {
  const restoreTermux = termuxEnv(false)
  const writeMock = mock.method(process.stderr, 'write', () => true)
  try {
    const args = buildDownloadArgs({
      url: 'https://example.com/v',
      choice,
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: false},
      subs: 'es',
    })
    // subs still download — only embedding is skipped
    assert.ok(args.includes('--write-subs'))
    assert.ok(args.includes('--sub-langs'))
    assert.equal(args[args.indexOf('--sub-langs') + 1], 'es')
    assert.ok(!args.includes('--embed-subs'))
    assert.ok(!args.includes('no-keep-subs'), 'without an embed there is no sidecar to delete')
    // same rule as the embed flags: the frame is never written over
    assert.equal(writeMock.mock.callCount(), 0)
  } finally {
    writeMock.mock.restore()
    restoreTermux()
  }
})

test('buildDownloadArgs() writes subs as files for an audio-only choice, never embeds them (REQ-014, REQ-031)', () => {
  const restoreTermux = termuxEnv(false)
  const writeMock = mock.method(process.stderr, 'write', () => true)
  try {
    const args = buildDownloadArgs({
      url: 'https://example.com/v',
      choice: AUDIO_CHOICE,
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: true},
      subs: 'es',
    })
    // BEHAVIOUR CHANGE (REQ-031): this used to assert that an audio download
    // emitted no subs flags at all and warned about nothing — the user's request
    // was dropped silently. The mandated rule is that an mp3 has no subtitle
    // track, so the files ARE written and the user is told they are files.
    assert.ok(args.includes('--write-subs'), 'the requested subs must be written as separate files')
    assert.equal(args[args.indexOf('--sub-langs') + 1], 'es')
    assert.ok(!args.includes('--embed-subs'), 'but never embedded — an mp3 cannot hold them')
    assert.ok(!args.includes('no-keep-subs'), 'the sidecar is the only copy, so it must stay')
    const said = writeMock.mock.calls.map(call => String(call.arguments[0])).join('')
    assert.match(said, /archivo aparte/, 'and the difference must be stated, not implied')

    // with no --subs at all, an audio download stays silent and untouched
    const noSubs = buildDownloadArgs({
      url: 'https://example.com/v',
      choice: AUDIO_CHOICE,
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: true},
    })
    assert.ok(!noSubs.includes('--write-subs'))
    assert.ok(!noSubs.includes('--embed-subs'))
  } finally {
    writeMock.mock.restore()
    restoreTermux()
  }
})

test('buildDownloadArgs() tags resolution in video filenames but not audio (multi-res)', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const video = buildDownloadArgs({
      url: 'https://example.com/v',
      choice,
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: false},
    })
    const outTemplateIdx = video.indexOf('-o')
    assert.match(video[outTemplateIdx + 1]!, /\[%\(height\)sp\]\.%\(ext\)s$/, 'video filename must carry [1080p]-style resolution')

    const audio = buildDownloadArgs({
      url: 'https://example.com/v',
      choice: AUDIO_CHOICE,
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: false},
    })
    const audioTemplate = audio[audio.indexOf('-o') + 1]!
    assert.equal(audioTemplate, path.join(os.homedir(), 'Downloads', '%(title).60s.%(ext)s'), 'audio keeps a plain title (no resolution)')
  } finally {
    restoreTermux()
  }
})

test('buildDownloadArgs() pins the full block order: cookies, choice, resume, subs, embed (D5)', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const args = buildDownloadArgs(
      {
        url: 'https://example.com/v',
        choice,
        outDir: path.join(os.homedir(), 'Downloads'),
        ffmpeg: {available: true},
        resume: true,
        access: {cookies: '/tmp/cookies.txt'},
        embedMetadata: true,
        subs: 'es',
      },
    )
    assert.deepEqual(args, [
      'https://example.com/v',
      '--cookies',
      '/tmp/cookies.txt',
      '-f',
      'bv*+ba/b',
      '--continue',
      '--no-keep-video',
      '--no-write-thumbnail',
      '--write-subs',
      '--sub-langs',
      'es',
      // REQ-031: --embed-subs moved out of the subs block and into the embed
      // block, so all three embed switches sit together. yt-dlp is order-blind
      // here; grouping them is what makes the per-feature ffmpeg warning
      // possible.
      '--embed-metadata',
      '--embed-thumbnail',
      '--embed-subs',
      '--compat-options',
      'no-keep-subs',
      ...DESKTOP_TAIL,
    ])
  } finally {
    restoreTermux()
  }
})

test('buildDownloadArgs() with a playlistIndex pins --playlist-start/end and omits --no-playlist (D8)', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const args = buildDownloadArgs(
      {
        url: 'https://example.com/pl',
        choice,
        outDir: path.join(os.homedir(), 'Downloads'),
        ffmpeg: {available: false},
        playlistIndex: 2,
      },
    )
    // golden array — the playlist window replaces --no-playlist in place
    assert.deepEqual(args, [
      'https://example.com/pl',
      '-f',
      'bv*+ba/b',
      '--continue',
      '--no-keep-video',
      '--no-write-thumbnail',
      // Rate limiting and retry for reliability
      '--sleep-requests',
      '1',
      '--extractor-retries',
      '3',
      '--retries',
      '10',
      '--fragment-retries',
      '10',
      '--retry-sleep',
      '1',
      '--socket-timeout',
      '30',
      '--no-abort-on-error',
      '--playlist-start',
      '2',
      '--playlist-end',
      '2',
      ...DESKTOP_TAIL.slice(DESKTOP_TAIL.indexOf('--no-warnings')),
    ])
  } finally {
    restoreTermux()
  }
})

test('buildDownloadArgs() in playlist mode without an index downloads the whole playlist in one run (D13)', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const args = buildDownloadArgs(
      {
        url: 'https://example.com/pl',
        choice,
        outDir: path.join(os.homedir(), 'Downloads'),
        ffmpeg: {available: false},
        playlist: true,
      },
    )
    // D13: playlist_count unknown — single yt-dlp run, no --no-playlist and no
    // per-entry window; --no-abort-on-error so a removed entry is skipped
    // instead of aborting the whole playlist
    assert.deepEqual(args, [
      'https://example.com/pl',
      '-f',
      'bv*+ba/b',
      '--continue',
      '--no-keep-video',
      '--no-write-thumbnail',
      // Rate limiting and retry for reliability
      '--sleep-requests',
      '1',
      '--extractor-retries',
      '3',
      '--retries',
      '10',
      '--fragment-retries',
      '10',
      '--retry-sleep',
      '1',
      '--socket-timeout',
      '30',
      '--no-abort-on-error',
      ...DESKTOP_TAIL.slice(DESKTOP_TAIL.indexOf('--no-warnings')),
    ])
  } finally {
    restoreTermux()
  }
})

test('buildDownloadArgs() adds --no-abort-on-error only for playlist runs (D13)', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const base = {
      url: 'https://example.com/pl',
      choice,
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: false},
    }
    // whole-playlist single run (playlist_count unknown) — must keep going
    // past a removed entry
    assert.ok(buildDownloadArgs({...base, playlist: true}).includes('--no-abort-on-error'))
    // per-entry runs need it too: the entry itself may be the removed one
    assert.ok(buildDownloadArgs({...base, playlistIndex: 2}).includes('--no-abort-on-error'))
    // plain single-video download — never pass it, a failure must stay fatal
    assert.ok(!buildDownloadArgs(base).includes('--no-abort-on-error'))
    // -i/--ignore-errors (ignoreerrors=True) makes YoutubeDL.run_pp swallow
    // PostProcessingError, so a failed ffmpeg merge would be announced as a
    // successful download; it must never be used
    assert.ok(!buildDownloadArgs({...base, playlist: true}).includes('--ignore-errors'))
    assert.ok(!buildDownloadArgs({...base, playlistIndex: 2}).includes('--ignore-errors'))
    // --ignore-no-formats-error downgrades the error to a warning and then
    // writes an empty file (formats_to_download = [{}]) — never wanted here
    assert.ok(!buildDownloadArgs({...base, playlist: true}).includes('--ignore-no-formats-error'))
    assert.ok(!buildDownloadArgs({...base, playlistIndex: 2}).includes('--ignore-no-formats-error'))
  } finally {
    restoreTermux()
  }
})

test('isBundledBinary() identifies only the ~/.herlink/bin copy (REQ-020)', () => {
  // the bundled standalone binary lives under ~/.herlink/bin (call-time HOME
  // read, termux.ts style)
  assert.equal(isBundledBinary(path.join(os.homedir(), '.herlink', 'bin', 'yt-dlp')), true)
  assert.equal(isBundledBinary(path.join(os.homedir(), '.herlink', 'bin', 'yt-dlp.exe')), true, 'win32 name')
  assert.equal(isBundledBinary('yt-dlp'), false, 'PATH resolution result is never bundled')
  assert.equal(isBundledBinary('/usr/local/bin/yt-dlp'), false, 'a user-managed copy is not bundled')
})

test('effectiveNoUpdate() adds --no-update for the bundled binary (REQ-022 s2)', () => {
  const bundled = path.join(os.homedir(), '.herlink', 'bin', 'yt-dlp')
  const pathBinary = '/usr/local/bin/yt-dlp'
  // bundled → true regardless of the user flag (herlink manages freshness)
  assert.equal(effectiveNoUpdate(false, bundled), true)
  assert.equal(effectiveNoUpdate(true, bundled), true)
  // PATH copy → only the explicit user flag
  assert.equal(effectiveNoUpdate(false, pathBinary), false)
  assert.equal(effectiveNoUpdate(true, pathBinary), true)
})

function releaseFetch(tag: string, payload: string, stats?: {downloads: number}): typeof fetch {
  const assetName = 'yt-dlp_linux'
  const sums = `${createHash('sha256').update(payload).digest('hex')}  ${assetName}\n`
  return async input => {
    const url = String(input)
    if (url.endsWith('/releases/latest')) {
      return new Response(
        JSON.stringify({
          tag_name: tag,
          assets: [
            {
              name: assetName,
              size: Buffer.byteLength(payload),
              browser_download_url: 'https://example.test/yt-dlp_linux',
            },
            {
              name: 'SHA2-256SUMS',
              size: sums.length,
              browser_download_url: 'https://example.test/SHA2-256SUMS',
            },
          ],
        }),
        {status: 200, headers: {'content-type': 'application/json'}},
      )
    }
    if (url === 'https://example.test/yt-dlp_linux') {
      if (stats) stats.downloads += 1
      return new Response(payload, {status: 200})
    }
    if (url === 'https://example.test/SHA2-256SUMS') return new Response(sums, {status: 200})
    return new Response('not found', {status: 404})
  }
}

// Plants a fake yt-dlp at <tmpHome>/.herlink/bin/yt-dlp and points $HOME at
// <tmpHome> so the bundled-path guard resolves to the fake (call-time read).
// Forces desktop env — Termux installs must never self-update (REQ-020).
// Returns a restore fn that always runs in finally.
function withFakeBundledBinary(script: string): {binary: string; restore: () => void} {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-home-'))
  const binDir = path.join(home, '.herlink', 'bin')
  fs.mkdirSync(binDir, {recursive: true})
  const binary = path.join(binDir, 'yt-dlp')
  fs.writeFileSync(binary, script, {mode: 0o755})
  const prevHome = process.env.HOME
  const prevUser = process.env.USERPROFILE
  process.env.HOME = home
  if (process.platform === 'win32') process.env.USERPROFILE = home
  const restoreTermux = termuxEnv(false)
  return {
    binary,
    restore: () => {
      restoreTermux()
      if (prevHome === undefined) delete process.env.HOME
      else process.env.HOME = prevHome
      if (prevUser === undefined) delete process.env.USERPROFILE
      else process.env.USERPROFILE = prevUser
      fs.rmSync(home, {recursive: true, force: true})
    },
  }
}

test('maybeSelfUpdate() skips a PATH yt-dlp (REQ-020)', async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const argsOut = path.join(bin, 'args.txt')
  try {
    fs.writeFileSync(
      path.join(bin, 'yt-dlp'),
      '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$FAKE_ARGS_OUT"\necho "yt-dlp is up to date (x)"\nexit 0\n',
      {mode: 0o755},
    )
    const prev = process.env.FAKE_ARGS_OUT
    process.env.FAKE_ARGS_OUT = argsOut
    const restorePath = withPath(bin)
    const restoreTermux = termuxEnv(false)
    try {
      const result = await maybeSelfUpdate('yt-dlp')
      assert.deepEqual(result, {checked: false, reason: 'not-bundled'})
      assert.equal(fs.existsSync(argsOut), false, '-U must never run for a PATH binary')
    } finally {
      restoreTermux()
      restorePath()
      if (prev === undefined) delete process.env.FAKE_ARGS_OUT
      else process.env.FAKE_ARGS_OUT = prev
    }
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('maybeSelfUpdate() skips a Termux pkg install (REQ-020)', async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const argsOut = path.join(bin, 'args.txt')
  try {
    fs.writeFileSync(
      path.join(bin, 'yt-dlp'),
      '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$FAKE_ARGS_OUT"\necho "yt-dlp is up to date (x)"\nexit 0\n',
      {mode: 0o755},
    )
    const prev = process.env.FAKE_ARGS_OUT
    process.env.FAKE_ARGS_OUT = argsOut
    const restorePath = withPath(bin)
    const restoreTermux = termuxEnv(true)
    try {
      const result = await maybeSelfUpdate('yt-dlp')
      assert.deepEqual(result, {checked: false, reason: 'termux'})
      assert.equal(fs.existsSync(argsOut), false, '-U must never run for a Termux pkg install')
    } finally {
      restoreTermux()
      restorePath()
      if (prev === undefined) delete process.env.FAKE_ARGS_OUT
      else process.env.FAKE_ARGS_OUT = prev
    }
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('maybeSelfUpdate() reports checked when the bundled binary is current, silently', {skip: posixShell}, async () => {
  const tag = '2026.01.01'
  const fake = withFakeBundledBinary(`#!/bin/sh\necho '${tag}'\nexit 0\n`)
  const statuses: string[] = []
  try {
    const result = await maybeSelfUpdate(fake.binary, status => statuses.push(status), {
      fetchImpl: releaseFetch(tag, `#!/bin/sh\necho '${tag}'\nexit 0\n`),
      platform: 'linux',
      arch: 'x64',
    })
    assert.deepEqual(result, {checked: true})
    assert.equal(statuses.length, 0, 'up to date must stay silent')
  } finally {
    fake.restore()
  }
})

test('maybeSelfUpdate() reports the new version and emits status when updated', {skip: posixShell}, async () => {
  const tag = '2026.08.10'
  const payload = `#!/bin/sh\necho '${tag}'\nexit 0\n`
  const fake = withFakeBundledBinary("#!/bin/sh\necho '2026.01.01'\nexit 0\n")
  const statuses: string[] = []
  try {
    const result = await maybeSelfUpdate(fake.binary, status => statuses.push(status), {
      fetchImpl: releaseFetch(tag, payload),
      platform: 'linux',
      arch: 'x64',
    })
    assert.deepEqual(result, {checked: true, updated: tag})
    assert.equal(statuses.length, 2, 'download and update progress surface')
    assert.match(statuses.at(-1)!, /2026\.08\.10/)
  } finally {
    fake.restore()
  }
})

test('maybeSelfUpdate() reports a failed network check without throwing', {skip: posixShell}, async () => {
  const fake = withFakeBundledBinary("#!/bin/sh\necho '2026.01.01'\nexit 0\n")
  const statuses: string[] = []
  try {
    const result = await maybeSelfUpdate(fake.binary, status => statuses.push(status), {
      fetchImpl: async () => {
        throw new Error('offline')
      },
      platform: 'linux',
      arch: 'x64',
    })
    assert.deepEqual(result, {checked: false, reason: 'failed'})
    assert.equal(statuses.length, 0)
  } finally {
    fake.restore()
  }
})


test('buildDownloadArgs() adds --no-update after the choice args when requested (REQ-022)', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const args = buildDownloadArgs(
      {
        url: 'https://example.com/v',
        choice,
        outDir: path.join(os.homedir(), 'Downloads'),
        ffmpeg: {available: false},
        noUpdate: true,
      },
    )
    // golden array — --no-update lands between choice.args and the tail,
    // suppressing yt-dlp's 90-day stale warning (REQ-022)
    assert.deepEqual(args, [
      'https://example.com/v',
      '-f',
      'bv*+ba/b',
      '--continue',
      '--no-keep-video',
      '--no-write-thumbnail',
      '--no-update',
      // Rate limiting and retry for reliability
      '--sleep-requests',
      '1',
      '--extractor-retries',
      '3',
      '--retries',
      '10',
      '--fragment-retries',
      '10',
      '--retry-sleep',
      '1',
      '--socket-timeout',
      '30',
      ...DESKTOP_TAIL.slice(DESKTOP_TAIL.indexOf('--no-playlist')),
    ])
  } finally {
    restoreTermux()
  }
})

test('probe() passes --no-update to the yt-dlp argv (REQ-022)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const argsOut = path.join(bin, 'args.txt')
  try {
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$FAKE_ARGS_OUT"\nprintf \'{"title":"fake"}\'\n',
      {mode: 0o755},
    )
    const prev = process.env.FAKE_ARGS_OUT
    process.env.FAKE_ARGS_OUT = argsOut
    try {
      const fake = path.join(bin, 'fake-ytdlp')
      const withFlag = await probe(fake, 'https://example.com/v', undefined, undefined, true)
      const argv = fs.readFileSync(argsOut, 'utf8').trim().split('\n')
      assert.ok(argv.includes('--no-update'), 'probe must carry --no-update when requested')
      assert.equal(argv.at(-1), 'https://example.com/v', 'the url must stay the last argv element')
      await fs.promises.rm(withFlag.infoJsonPath, {force: true})

      const withoutFlag = await probe(fake, 'https://example.com/v')
      const plainArgv = fs.readFileSync(argsOut, 'utf8').trim().split('\n')
      assert.ok(!plainArgv.includes('--no-update'), 'no --no-update without the flag')
      await fs.promises.rm(withoutFlag.infoJsonPath, {force: true})
    } finally {
      if (prev === undefined) delete process.env.FAKE_ARGS_OUT
      else process.env.FAKE_ARGS_OUT = prev
    }
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('probe() resolves with usable stdout when yt-dlp exits non-zero due to a removed playlist entry', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  try {
    const playlistJson = JSON.stringify({title: 'playlist', _type: 'playlist', playlist_count: 8, entries: []})
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      [
        '#!/bin/sh',
        `printf '%s' '${playlistJson}'`,
        'printf "ERROR: [youtube] abc: This video has been removed for violating YouTube\'s Terms of Service\\n" >&2',
        'exit 1',
      ].join('\n'),
      {mode: 0o755},
    )
    const {info, infoJsonPath} = await probe(path.join(bin, 'fake-ytdlp'), 'https://example.com/pl')
    assert.equal(info.title, 'playlist')
    assert.equal(info._type, 'playlist')
    await fs.promises.rm(infoJsonPath, {force: true})
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('probe() still rejects on non-zero exit when stdout is not usable JSON', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  try {
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      [
        '#!/bin/sh',
        'printf "ERROR: network is down\\n" >&2',
        'exit 1',
      ].join('\n'),
      {mode: 0o755},
    )
    await assert.rejects(
      probe(path.join(bin, 'fake-ytdlp'), 'https://example.com/v'),
      /network is down/,
    )
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('process exit kills every live child and skips completed ones (REQ-par-018)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const startedFile = path.join(bin, 'started.log')
  const termFile = path.join(bin, 'term.log')
  const prevStarted = process.env.FAKE_STARTED_FILE
  const prevTerm = process.env.FAKE_TERM_FILE
  const prevFast = process.env.FAKE_EXIT_FAST
  try {
    // fake yt-dlp as a real program (not a shell — Android mksh defers traps
    // while waiting on a foreground child, so a shell fake would never
    // observe SIGTERM in the test window): appends a "started" marker, traps
    // SIGTERM into a "term" marker synchronously, exits fast (printing valid
    // JSON) when FAKE_EXIT_FAST=1, else stays alive until the exit handler
    // kills it
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      [
        `#!${process.execPath}`,
        'const fs = require("node:fs")',
        'fs.appendFileSync(process.env.FAKE_STARTED_FILE, "started\\n")',
        'process.on("SIGTERM", () => {',
        '  fs.appendFileSync(process.env.FAKE_TERM_FILE, "term\\n")',
        '  process.exit(0)',
        '})',
        'if (process.env.FAKE_EXIT_FAST === "1") {',
        '  process.stdout.write(\'{"title":"fake"}\')',
        '  process.exit(0)',
        '}',
        'setInterval(() => {}, 1000)',
      ].join('\n'),
      {mode: 0o755},
    )
    process.env.FAKE_STARTED_FILE = startedFile
    process.env.FAKE_TERM_FILE = termFile
    delete process.env.FAKE_EXIT_FAST

    const fake = path.join(bin, 'fake-ytdlp')
    // two children that must stay alive: one probe, one download
    const aliveProbe = probe(fake, 'https://a.example/v').catch(() => {})
    const aliveDownload = download(
      {ytdlp: fake, url: 'https://b.example/v', choice, outDir: '/tmp/Downloads', ffmpeg: {available: false}},
      {onProgress: noop, onProcessing: noop},
    ).catch(() => {})
    await waitForFileLines(startedFile, 2)

    // one child that completes before the exit — its close must remove it
    // from the Set so the exit handler never SIGTERMs a dead pid (s2)
    process.env.FAKE_EXIT_FAST = '1'
    const {infoJsonPath} = await probe(fake, 'https://c.example/v')
    delete process.env.FAKE_EXIT_FAST
    assert.equal(await waitForFileLines(startedFile, 3), 3)

    process.emit('exit')

    assert.equal(await waitForFileLines(termFile, 2), 2, 'both live children must receive SIGTERM')
    const terms = fs.readFileSync(termFile, 'utf8').split('\n').filter(Boolean).length
    assert.equal(terms, 2, 'the completed child must not be killed')
    await aliveProbe
    await aliveDownload
    await fs.promises.rm(infoJsonPath, {force: true})
  } finally {
    if (prevStarted === undefined) delete process.env.FAKE_STARTED_FILE
    else process.env.FAKE_STARTED_FILE = prevStarted
    if (prevTerm === undefined) delete process.env.FAKE_TERM_FILE
    else process.env.FAKE_TERM_FILE = prevTerm
    if (prevFast === undefined) delete process.env.FAKE_EXIT_FAST
    else process.env.FAKE_EXIT_FAST = prevFast
    // If any assertion above failed before process.emit('exit'), the two live
    // fakes were never SIGTERM'd — their open pipes would hold the runner's
    // event loop open indefinitely. Emitting 'exit' re-runs ytdlp's kill-all
    // handler (idempotent: the Set is already empty on the success path).
    process.emit('exit')
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('download() fires onFile per printed filepath and onSkip per ERROR: line on a successful playlist run (D13)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  // A real per-test download dir. This test asserts on files that must EXIST,
  // so it cannot hardcode an ambient absolute path: /tmp is absent and / is
  // read-only on Android/Termux, which made resolveDownloadedPath legitimately
  // return '' (LOW-2) and failed here while passing on Linux/macOS CI.
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-dl-'))
  const one = path.join(outDir, 'one.mp4')
  const two = path.join(outDir, 'two.mp4')
  const prevExit = process.env.FAKE_EXIT
  try {
    // fake yt-dlp writes two real files, prints their after_move filepaths on
    // stdout and a removed-video ERROR on stderr, then exits with $FAKE_EXIT
    // (yt-dlp exits 1 even with --no-abort-on-error when an entry was skipped —
    // such a run is partial success); the printed files really exist so
    // resolveDownloadedPath keeps them (LOW-2)
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      [
        '#!/bin/sh',
        `printf '%s' x > '${one}'`,
        `printf '%s' x > '${two}'`,
        `printf '%s\\n' '${one}'`,
        `printf '%s\\n' '${two}'`,
        'printf "ERROR: [youtube] abcdef: This video has been removed for violating YouTube\'s Terms of Service\\n" >&2',
        'exit "$FAKE_EXIT"',
      ].join('\n'),
      {mode: 0o755},
    )
    const fake = path.join(bin, 'fake-ytdlp')
    for (const code of ['0', '1']) {
      process.env.FAKE_EXIT = code
      const filepaths: string[] = []
      const skipped: string[] = []
      const filepath = await download(
        {
          ytdlp: fake,
          url: 'https://example.com/pl',
          choice,
          outDir,
          ffmpeg: {available: false},
          playlist: true,
        },
        {
          onProgress: noop,
          onProcessing: noop,
          onFile: fp => filepaths.push(fp),
          onSkip: message => skipped.push(message),
        },
      )
      assert.deepEqual(filepaths, [one, two], 'onFile must fire for every printed filepath')
      assert.deepEqual(skipped, [
        "abcdef: This video has been removed for violating YouTube's Terms of Service — https://example.com/pl",
      ], 'onSkip must carry the cleaned removed-video message with the playlist url appended (C10)')
      assert.equal(filepath, two, 'the promise must resolve with the last printed filepath')
    }
  } finally {
    if (prevExit === undefined) delete process.env.FAKE_EXIT
    else process.env.FAKE_EXIT = prevExit
    fs.rmSync(bin, {recursive: true, force: true})
    fs.rmSync(outDir, {recursive: true, force: true})
  }
})

test('probe() gives two same-ms probes distinct cache files (REQ-par-002 s2)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const nowMock = mock.method(Date, 'now', () => 1_700_000_000_000)
  try {
    fs.writeFileSync(path.join(bin, 'fake-ytdlp'), '#!/bin/sh\nprintf \'{"title":"fake"}\'\n', {mode: 0o755})
    const [a, b] = await Promise.all([
      probe(path.join(bin, 'fake-ytdlp'), 'https://a.example/v'),
      probe(path.join(bin, 'fake-ytdlp'), 'https://b.example/v'),
    ])
    assert.notEqual(a.infoJsonPath, b.infoJsonPath, 'different URLs must yield different cache files')
    for (const {infoJsonPath} of [a, b]) {
      assert.match(
        path.basename(infoJsonPath),
        /^herlink-info-[0-9a-f]{64}\.json$/,
        'cache file must be keyed by the extraction identity',
      )
      const parsed = JSON.parse(fs.readFileSync(infoJsonPath, 'utf8'))
      assert.equal(parsed.title, 'fake', 'each probe must write its own parseable info file')
    }
    await fs.promises.rm(a.infoJsonPath, {force: true})
    await fs.promises.rm(b.infoJsonPath, {force: true})
  } finally {
    nowMock.mock.restore()
    fs.rmSync(bin, {recursive: true, force: true})
  }
})
test('buildDownloadArgs() includes hardened retry defaults --retries 10 --fragment-retries 10 --retry-sleep 1 --socket-timeout 30 (P0-1)', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const args = buildDownloadArgs({
      url: 'https://example.com/v',
      choice,
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: false},
    })
    assert.equal(args[args.indexOf('--retries') + 1], '10')
    assert.equal(args[args.indexOf('--fragment-retries') + 1], '10')
    assert.equal(args[args.indexOf('--retry-sleep') + 1], '1')
    assert.equal(args[args.indexOf('--socket-timeout') + 1], '30')
    // order: sleep-requests -> extractor-retries -> retries -> fragment-retries -> retry-sleep -> socket-timeout
    const sleepIdx = args.indexOf('--sleep-requests')
    const extrIdx = args.indexOf('--extractor-retries')
    const retriesIdx = args.indexOf('--retries')
    const fragIdx = args.indexOf('--fragment-retries')
    const rsIdx = args.indexOf('--retry-sleep')
    const sockIdx = args.indexOf('--socket-timeout')
    assert.ok(sleepIdx < extrIdx && extrIdx < retriesIdx && retriesIdx < fragIdx && fragIdx < rsIdx && rsIdx < sockIdx)
  } finally {
    restoreTermux()
  }
})

test('buildDownloadArgs() respects custom retry values and fragment:exp retry-sleep', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const args = buildDownloadArgs({
      url: 'https://example.com/v',
      choice,
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: false},
      retries: 5,
      fragmentRetries: 7,
      retrySleep: 'fragment:exp=1:20',
      socketTimeout: 60,
    })
    assert.equal(args[args.indexOf('--retries') + 1], '5')
    assert.equal(args[args.indexOf('--fragment-retries') + 1], '7')
    assert.equal(args[args.indexOf('--retry-sleep') + 1], 'fragment:exp=1:20')
    assert.equal(args[args.indexOf('--socket-timeout') + 1], '60')
  } finally {
    restoreTermux()
  }
})

test('buildDownloadArgs() adds --download-archive and --break-on-existing when set (P0-2)', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const args = buildDownloadArgs({
      url: 'https://example.com/v',
      choice,
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: false},
      downloadArchive: '/tmp/archive.txt',
      breakOnExisting: true,
    })
    assert.equal(args[args.indexOf('--download-archive') + 1], '/tmp/archive.txt')
    assert.ok(args.includes('--break-on-existing'))
    // archive/break land after socket-timeout but before --no-playlist
    const sockIdx = args.indexOf('--socket-timeout')
    const archIdx = args.indexOf('--download-archive')
    const breakIdx = args.indexOf('--break-on-existing')
    const playlistIdx = args.indexOf('--no-playlist')
    assert.ok(sockIdx < archIdx && archIdx < breakIdx && breakIdx < playlistIdx)
  } finally {
    restoreTermux()
  }
})

test('buildDownloadArgs() omits --download-archive and --break-on-existing by default (P0-2)', () => {
  const restoreTermux = termuxEnv(false)
  try {
    const args = buildDownloadArgs({
      url: 'https://example.com/v',
      choice,
      outDir: path.join(os.homedir(), 'Downloads'),
      ffmpeg: {available: false},
    })
    assert.ok(!args.includes('--download-archive'))
    assert.ok(!args.includes('--break-on-existing'))
  } finally {
    restoreTermux()
  }
})

test('probe() passes hardened retry flags and optional archive/break (P0-1/P0-2)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const argsOut = path.join(bin, 'args.txt')
  try {
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$FAKE_ARGS_OUT"\nprintf \'{"title":"fake"}\'\n',
      {mode: 0o755},
    )
    const prev = process.env.FAKE_ARGS_OUT
    process.env.FAKE_ARGS_OUT = argsOut
    try {
      const fake = path.join(bin, 'fake-ytdlp')
      // default retries
      const r1 = await probe(fake, 'https://example.com/v')
      let argv = fs.readFileSync(argsOut, 'utf8').trim().split('\n')
      assert.equal(argv[argv.indexOf('--retries') + 1], '10')
      assert.equal(argv[argv.indexOf('--fragment-retries') + 1], '10')
      assert.equal(argv[argv.indexOf('--retry-sleep') + 1], '1')
      assert.equal(argv[argv.indexOf('--socket-timeout') + 1], '30')
      await fs.promises.rm(r1.infoJsonPath, {force: true})
      // custom + archive + break
      const r2 = await probe(fake, 'https://example.com/v', undefined, undefined, false, {
        retries: 5,
        fragmentRetries: 7,
        retrySleep: 'fragment:exp=1:20',
        socketTimeout: 60,
        downloadArchive: '/tmp/archive.txt',
        breakOnExisting: true,
      })
      argv = fs.readFileSync(argsOut, 'utf8').trim().split('\n')
      assert.equal(argv[argv.indexOf('--retries') + 1], '5')
      assert.equal(argv[argv.indexOf('--fragment-retries') + 1], '7')
      assert.equal(argv[argv.indexOf('--retry-sleep') + 1], 'fragment:exp=1:20')
      assert.equal(argv[argv.indexOf('--socket-timeout') + 1], '60')
      assert.equal(argv[argv.indexOf('--download-archive') + 1], '/tmp/archive.txt')
      assert.ok(argv.includes('--break-on-existing'))
      await fs.promises.rm(r2.infoJsonPath, {force: true})
    } finally {
      if (prev === undefined) delete process.env.FAKE_ARGS_OUT
      else process.env.FAKE_ARGS_OUT = prev
    }
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('download() spawn errors surface the real cause, never the synthesized message (C1)', async () => {
  let caught: Error | undefined
  try {
    await download(
      {
        ytdlp: '/definitely/missing/yt-dlp',
        url: 'https://example.com/v',
        choice,
        outDir: '/tmp/Downloads',
        ffmpeg: {available: false},
      },
      {onProgress: noop, onProcessing: noop},
    )
  } catch (error) {
    caught = error instanceof Error ? error : new Error(String(error))
  }
  assert.ok(caught, 'a missing binary must reject download()')
  assert.match(caught!.message, /ENOENT/, 'the real spawn error must surface (C1)')
  assert.doesNotMatch(
    caught!.message,
    /Falló la descarga/,
    'the close-path synthesized message must never mask the spawn error',
  )
})

test('download() resolves "" and surfaces skips when yt-dlp exits 0 without printing a filepath (C3)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  try {
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      ['#!/bin/sh', 'printf "ERROR: [youtube] abcdef: Video unavailable\\n" >&2', 'exit 0'].join('\n'),
      {mode: 0o755},
    )
    const skipped: string[] = []
    const filepath = await download(
      {
        ytdlp: path.join(bin, 'fake-ytdlp'),
        url: 'https://example.com/v',
        choice,
        outDir: '/tmp/Downloads',
        ffmpeg: {available: false},
      },
      {onProgress: noop, onProcessing: noop, onSkip: message => skipped.push(message)},
    )
    assert.equal(filepath, '', 'an empty successful run must resolve "" (C3)')
    assert.deepEqual(
      skipped,
      ['abcdef: Video unavailable — https://example.com/v'],
      'stderr ERROR lines surface as skips with the url suffix (C10)',
    )
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('download() rejects with the config message on exit code 2 — never partial success (C11)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  try {
    fs.writeFileSync(path.join(bin, 'fake-ytdlp'), '#!/bin/sh\nexit 2\n', {mode: 0o755})
    await assert.rejects(
      download(
        {
          ytdlp: path.join(bin, 'fake-ytdlp'),
          url: 'https://example.com/v',
          choice,
          outDir: '/tmp/Downloads',
          ffmpeg: {available: false},
          playlist: true,
        },
        {onProgress: noop, onProcessing: noop},
      ),
      /La configuración de la descarga no es válida/,
      'exit 2 must surface the config message, even inside a playlist run',
    )
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('download() rejects a lone video with a clean sentence naming the url (F6)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const url = 'https://youtu.be/dQw4w9WgXcQ'
  try {
    // the shape yt-dlp prints for a removed video: ERROR: [youtube] <id>: <text>
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      [
        '#!/bin/sh',
        `printf 'ERROR: [youtube] dQw4w9WgXcQ: This video has been removed for violating YouTube\\x27s Terms of Service\\n' >&2`,
        'exit 1',
      ].join('\n'),
      {mode: 0o755},
    )
    await assert.rejects(
      download(
        {
          ytdlp: path.join(bin, 'fake-ytdlp'),
          url,
          choice,
          outDir: '/tmp/Downloads',
          ffmpeg: {available: false},
        },
        {onProgress: noop, onProcessing: noop},
      ),
      (error: Error) => {
        // the extractor tag AND the bare id are gone…
        assert.equal(error.message.includes('ERROR:'), false, `raw yt-dlp prefix leaked: ${error.message}`)
        assert.equal(error.message.includes('[youtube]'), false, `extractor tag leaked: ${error.message}`)
        assert.equal(error.message.includes('dQw4w9WgXcQ:'), false, `bare id prefix leaked: ${error.message}`)
        // …but the sentence and the url the user needs are there
        assert.match(error.message, /This video has been removed/)
        assert.ok(error.message.includes(url), `the url must be named: ${error.message}`)
        return true
      },
    )
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('download() keeps the extractor id on playlist skips — only the lone path is cleaned (F6/C10)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-dl-'))
  const url = 'https://example.com/pl'
  const real = path.join(outDir, 'two.mp4')
  try {
    // a D13 whole-playlist run: the id is the ONLY thing telling the skipped
    // entries apart, so cleaning it here would be a regression, not a fix
    fs.writeFileSync(real, 'x')
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      [
        '#!/bin/sh',
        `printf '%s' x > '${real}'`,
        `printf '%s\\n' '${real}'`,
        `printf 'ERROR: [youtube] abcdef: This video has been removed\\n' >&2`,
        'exit 1',
      ].join('\n'),
      {mode: 0o755},
    )
    const skipped: string[] = []
    await download(
      {ytdlp: path.join(bin, 'fake-ytdlp'), url, choice, outDir, ffmpeg: {available: false}, playlist: true},
      {onProgress: noop, onProcessing: noop, onSkip: message => skipped.push(message)},
    )
    assert.deepEqual(
      skipped,
      ['abcdef: This video has been removed — https://example.com/pl'],
      'the playlist skip must keep the entry id',
    )
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
    fs.rmSync(outDir, {recursive: true, force: true})
  }
})

test('download() turns a full disk into an instruction, not an errno (F12)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  try {
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      [
        '#!/bin/sh',
        `printf 'ERROR: unable to write data: [Errno 28] No space left on device\\n' >&2`,
        'exit 1',
      ].join('\n'),
      {mode: 0o755},
    )
    await assert.rejects(
      download(
        {ytdlp: path.join(bin, 'fake-ytdlp'), url: 'https://example.com/v', choice, outDir: '/tmp/Downloads', ffmpeg: {available: false}},
        {onProgress: noop, onProcessing: noop},
      ),
      (error: Error) => {
        assert.equal(error.message, t('ytdlp.noSpace'))
        assert.equal(error.message.includes('Errno'), false, 'the raw errno must not reach the user')
        return true
      },
    )
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('download() resolves a still-existing destination when the printed path was merged away (B2)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-out-'))
  const vanished = path.join(outDir, 'video.mp4') // printed, never created
  const moved = path.join(outDir, 'video.mkv') // the file actually on disk
  try {
    fs.writeFileSync(moved, 'merged')
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      ['#!/bin/sh', `printf "${vanished}\\n"`, `printf "[download] Destination: ${moved}\\n"`, 'exit 0'].join('\n'),
      {mode: 0o755},
    )
    const filepath = await download(
      {
        ytdlp: path.join(bin, 'fake-ytdlp'),
        url: 'https://example.com/v',
        choice,
        outDir,
        ffmpeg: {available: false},
      },
      {onProgress: noop, onProcessing: noop},
    )
    assert.equal(filepath, moved, 'must fall back to the last destination that still exists (B2)')
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
    fs.rmSync(outDir, {recursive: true, force: true})
  }
})

test('download() folds aria2c readout ticks into live progress (7.4)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-out-'))
  const final = path.join(outDir, 'video.mp4')
  try {
    fs.writeFileSync(final, 'data')
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      [
        '#!/bin/sh',
        `printf "[#abc123 35MiB/160MiB(22%%) CN:16 DL:16MiB ETA:7s]\n"`,
        `printf "[#abc123 70MiB/160MiB(43%%) CN:16 DL:20MiB ETA:4s]\n"`,
        `printf "${final}\n"`,
        'exit 0',
      ].join('\n'),
      {mode: 0o755},
    )
    const seen: DownloadProgress[] = []
    const filepath = await download(
      {
        ytdlp: path.join(bin, 'fake-ytdlp'),
        url: 'https://example.com/v',
        choice,
        outDir,
        ffmpeg: {available: false},
      },
      {onProgress: prog => seen.push(prog), onProcessing: noop},
    )
    assert.equal(filepath, final)
    assert.ok(
      seen.some(
        prog =>
          prog.downloadedBytes === 35 * 1024 * 1024 &&
          prog.totalBytes === 160 * 1024 * 1024 &&
          prog.speed === 16 * 1024 * 1024 &&
          prog.eta === 7,
      ),
      `the first readout tick must surface as progress, got ${JSON.stringify(seen)}`,
    )
    assert.ok(
      seen.some(prog => prog.downloadedBytes === 70 * 1024 * 1024),
      'the buffered second tick flushes instead of being lost',
    )
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
    fs.rmSync(outDir, {recursive: true, force: true})
  }
})

test('download() leaves no subtitle, thumbnail or intermediate sidecar after a successful merge (2.2)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-out-'))
  const final = path.join(outDir, 'video.mp4')
  const subtitle = path.join(outDir, 'video.es.vtt')
  const thumbnail = path.join(outDir, 'video.jpg')
  const intermediate = path.join(outDir, 'video.f137.mp4')
  try {
    // A fake that behaves like yt-dlp: it creates the sidecar only when the
    // flags ask for one, and honours no-keep-subs by deleting it. Without the
    // compat flag the .vtt survives beside the video and this test fails.
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      [
        '#!/bin/sh',
        `printf x > '${final}'`,
        `case " $* " in *" --write-subs "*) printf x > '${subtitle}' ;; esac`,
        `case " $* " in *" --compat-options no-keep-subs "*) rm -f '${subtitle}' ;; esac`,
        `case " $* " in *" --write-thumbnail "*) printf x > '${thumbnail}' ;; esac`,
        `case " $* " in *" --keep-video "*) printf x > '${intermediate}' ;; esac`,
        `printf '%s\n' '${final}'`,
        'exit 0',
      ].join('\n'),
      {mode: 0o755},
    )
    const filepath = await download(
      {
        ytdlp: path.join(bin, 'fake-ytdlp'),
        url: 'https://example.com/v',
        choice,
        outDir,
        ffmpeg: {available: true},
        subs: 'es',
      },
      {onProgress: noop, onProcessing: noop},
    )
    assert.equal(filepath, final)
    assert.deepEqual(
      fs.readdirSync(outDir),
      ['video.mp4'],
      'a successful download must be one file: no .vtt, .jpg or intermediate',
    )
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
    fs.rmSync(outDir, {recursive: true, force: true})
  }
})

test('download() captures "[download] ... has already been downloaded" archive hits (MED-1)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-out-'))
  const abs = path.join(outDir, 'video.mp4')
  const rel = path.relative(process.cwd(), abs)
  try {
    // the fake yt-dlp writes the file, then prints an absolute archive hit and
    // a relative archive hit (a relative -o template prints relative paths)
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      [
        '#!/bin/sh',
        `mkdir -p "${path.dirname(abs)}"`,
        `printf '%s' x > "${abs}"`,
        `printf '[download] ${abs} has already been downloaded\\n'`,
        `printf '[download] ${rel} has already been downloaded\\n'`,
        'exit 0',
      ].join('\n'),
      {mode: 0o755},
    )
    const filepaths: string[] = []
    const filepath = await download(
      {
        ytdlp: path.join(bin, 'fake-ytdlp'),
        url: 'https://example.com/v',
        choice,
        outDir: '/tmp/Downloads',
        ffmpeg: {available: false},
      },
      {onProgress: noop, onProcessing: noop, onFile: fp => filepaths.push(fp)},
    )
    assert.deepEqual(filepaths, [abs, rel], 'every archive-hit path must fire onFile (MED-1)')
    assert.equal(filepath, rel, 'the promise must resolve with the last archive-hit path')
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
    fs.rmSync(outDir, {recursive: true, force: true})
  }
})

test('download() captures a bare relative filepath line when the file exists (MED-1)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-out-'))
  const abs = path.join(outDir, 'rel.mp4')
  const rel = path.relative(process.cwd(), abs)
  try {
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      [
        '#!/bin/sh',
        `mkdir -p "${path.dirname(abs)}"`,
        `printf '%s' x > "${abs}"`,
        `printf '${rel}\\n'`,
        'exit 0',
      ].join('\n'),
      {mode: 0o755},
    )
    const filepaths: string[] = []
    const filepath = await download(
      {
        ytdlp: path.join(bin, 'fake-ytdlp'),
        url: 'https://example.com/v',
        choice,
        outDir: '/tmp/Downloads',
        ffmpeg: {available: false},
      },
      {onProgress: noop, onProcessing: noop, onFile: fp => filepaths.push(fp)},
    )
    assert.deepEqual(filepaths, [rel], 'a real relative file must fire onFile (MED-1)')
    assert.equal(filepath, rel, 'the promise must resolve with the existing relative path')
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
    fs.rmSync(outDir, {recursive: true, force: true})
  }
})

test('download() ignores a bare relative line that is not a real file (MED-1 guard)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  try {
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      ['#!/bin/sh', `printf './definitely-missing-${process.pid}.mp4\\n'`, 'exit 0'].join('\n'),
      {mode: 0o755},
    )
    const filepaths: string[] = []
    const filepath = await download(
      {
        ytdlp: path.join(bin, 'fake-ytdlp'),
        url: 'https://example.com/v',
        choice,
        outDir: '/tmp/Downloads',
        ffmpeg: {available: false},
      },
      {onProgress: noop, onProcessing: noop, onFile: fp => filepaths.push(fp)},
    )
    assert.equal(filepath, '', 'an unverifiable relative line must keep C3 "" semantics (MED-1)')
    assert.deepEqual(filepaths, [], 'no onFile may fire for a line that is not a real file (MED-1)')
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('download() resolves "" when the printed path and every destination no longer exist (LOW-2)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const vanished = path.join(os.tmpdir(), `herlink-gone-${process.pid}-${Date.now()}.mp4`)
  try {
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      ['#!/bin/sh', `printf "${vanished}\\n"`, `printf "[download] Destination: ${vanished}\\n"`, 'exit 0'].join('\n'),
      {mode: 0o755},
    )
    const filepath = await download(
      {
        ytdlp: path.join(bin, 'fake-ytdlp'),
        url: 'https://example.com/v',
        choice,
        outDir: '/tmp/Downloads',
        ffmpeg: {available: false},
      },
      {onProgress: noop, onProcessing: noop},
    )
    assert.equal(filepath, '', 'a printed path that exists nowhere must report "" (LOW-2)')
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('probe() surfaces the config message on exit code 2 without stderr (LOW-1)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  try {
    fs.writeFileSync(path.join(bin, 'fake-ytdlp'), '#!/bin/sh\nexit 2\n', {mode: 0o755})
    await assert.rejects(
      probe(path.join(bin, 'fake-ytdlp'), 'https://example.com/v'),
      /La configuración de la descarga no es válida/,
      'exit 2 must surface the config message, mirroring download() (LOW-1)',
    )
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
  }
})

test('probe() falls back to ~/.cache/herlink when cache and tmpdir are unwritable (B1)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-bin-'))
  const tmpdirMock = mock.method(os, 'tmpdir', () => '/nonexistent-herlink-tmp')
  const prevCache = process.env.HERLINK_READ_CACHE_DIR
  process.env.HERLINK_READ_CACHE_DIR = '/nonexistent-herlink-cache'
  const fallbackDir = process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'herlink', 'cache')
    : path.join(os.homedir(), '.cache', 'herlink')
  try {
    fs.writeFileSync(path.join(bin, 'fake-ytdlp'), '#!/bin/sh\nprintf \'{"title":"fake"}\'\n', {mode: 0o755})
    const result = await probe(path.join(bin, 'fake-ytdlp'), 'https://example.com/v')
    assert.equal(result.info.title, 'fake')
    assert.equal(result.cached, false, 'a temp fallback must never be replayed by the queue')
    assert.ok(result.infoJsonPath.startsWith(fallbackDir), 'the info json must land in ~/.cache/herlink (B1)')
    assert.equal(fs.existsSync(result.infoJsonPath), true, 'the fallback info file must exist')
    const parsed = JSON.parse(fs.readFileSync(result.infoJsonPath, 'utf8'))
    assert.equal(parsed.title, 'fake', 'the fallback file must be the parseable probe output')
    await fs.promises.rm(result.infoJsonPath, {force: true})
  } finally {
    if (prevCache === undefined) delete process.env.HERLINK_READ_CACHE_DIR
    else process.env.HERLINK_READ_CACHE_DIR = prevCache
    tmpdirMock.mock.restore()
    fs.rmSync(bin, {recursive: true, force: true})
  }
})


test('REQ-053: a progress value reported as NA on a later tick is not dropped (REQ-053)', {skip: posixShell}, async () => {
  // yt-dlp emits %(progress.speed)s and %(progress.eta)s as NA on the ticks
  // where it cannot compute them. Passing that through verbatim made the field
  // undefined for that tick only, and since the line is centred, a segment
  // appearing and vanishing changed its width and the row jumped sideways.
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-na-bin-'))
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-na-out-'))
  const real = path.join(outDir, 'v.mp4')
  try {
    fs.writeFileSync(real, 'x')
    // three ticks: a real speed, then NA, then NA again — the flicker, exactly
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      [
        '#!/bin/sh',
        'echo "HERLINK|137|1000000|12000000|NA|100|NA"',
        'echo "HERLINK|137|2000000|12000000|NA|200|NA"',
        'echo "HERLINK|137|3000000|12000000|NA|NA|NA"',
        `printf '%s\\n' '${real}'`,
      ].join('\n'),
      {mode: 0o755},
    )
    const seen: DownloadProgress[] = []
    await download(
      {
        ytdlp: path.join(bin, 'fake-ytdlp'),
        url: 'https://example.com/v',
        choice: {label: 'v', kind: 'video', args: []},
        outDir,
        ffmpeg: {available: false},
      },
      {
        onProgress: p => seen.push({...p}),
        onProcessing: () => {},
      },
    )
    // tick 1 reports a real speed, tick 2 a new one, tick 3 reports NA — so the
    // last tick must still carry tick 2's value. The invariant is that once a
    // value has been reported it never becomes undefined again.
    const speeds = seen.map(prog => prog.speed)
    assert.ok(speeds.length > 0, 'the fake must have produced progress ticks')
    assert.equal(speeds[0], 100, `the first tick keeps its own value, got ${JSON.stringify(speeds)}`)
    for (const speed of speeds.slice(1)) {
      assert.equal(speed, 200, `a reported speed must survive a later NA tick, got ${JSON.stringify(speeds)}`)
    }
    // and nothing ever goes back to undefined once known
    assert.equal(
      speeds.slice(1).some(speed => speed === undefined),
      false,
      `speed must never drop back to undefined, got ${JSON.stringify(speeds)}`,
    )
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
    fs.rmSync(outDir, {recursive: true, force: true})
  }
})

// ── 2.5 progress and stages ─────────────────────────────────────────────────

test('postprocessStage maps every post-processing marker class (2.5)', () => {
  assert.equal(postprocessStage('[Merger] Merging formats into "/x/v.mp4"'), 'merge')
  assert.equal(postprocessStage('[ExtractAudio] Destination: /x/a.mp3'), 'audio')
  assert.equal(postprocessStage('[Metadata] Adding metadata to "/x/v.mp4"'), 'metadata')
  assert.equal(postprocessStage('[EmbedThumbnail] Adding thumbnail to "/x/v.mp4"'), 'thumbnail')
  assert.equal(postprocessStage('[EmbedSubtitle] Embedding subtitles in "/x/v.mp4"'), 'subtitles')
  assert.equal(postprocessStage('[FixupM3u8] Fixing MPEG-TS in MP4 container of "/x/v.mp4"'), 'fixup')
  assert.equal(postprocessStage('[FixupM4a] Correcting container of "/x/a.m4a"'), 'fixup')
  assert.equal(postprocessStage('[MoveFiles] Moving file "/x/v.mp4"'), 'move')
  assert.equal(postprocessStage('[SponsorBlock] Marking chapters'), 'other')
  assert.equal(postprocessStage('[ModifyChapters] Removing chapters'), 'other')
  assert.equal(postprocessStage('[VideoConvertor] Converting video'), 'other')
  assert.equal(postprocessStage('[ThumbnailsConvertor] Converting thumbnail'), 'other')
  assert.equal(postprocessStage('[SubtitlesConvertor] Converting subtitles'), 'other')
  assert.equal(postprocessStage('[SplitChapters] Splitting chapters'), 'other')
  assert.equal(postprocessStage('[download] Destination: /x/v.mp4'), undefined)
  assert.equal(postprocessStage('[download] Destination: /x/[Merger] v.mp4'), undefined)
  assert.equal(postprocessStage('[Metadata] Adding metadata to "/x/[Merger] v.mp4"'), 'metadata')
  assert.equal(postprocessStage('[Merger] Merging formats into "/x/[Metadata] v.mp4"'), 'merge')
  assert.equal(postprocessStage('[download] 100% of 1.00MiB'), undefined)
  assert.equal(postprocessStage('some unrelated line'), undefined)
})

test('parseProgressLine latches speed and ETA across NA ticks (2.5)', () => {
  let state = createProgressState(1)
  state = parseProgressLine('HERLINK|137|1000000|12000000|NA|100|5', state)!
  assert.equal(state.speed, 100)
  assert.equal(state.eta, 5)
  state = parseProgressLine('HERLINK|137|2000000|12000000|NA|NA|NA', state)!
  assert.equal(state.speed, 100, 'a reported speed survives an NA tick')
  assert.equal(state.eta, 5, 'a reported ETA survives an NA tick')
})

test('parseProgressLine ignores lines that are not progress ticks (2.5)', () => {
  const state = createProgressState(1)
  assert.equal(parseProgressLine('[download] Destination: /x/v.mp4', state), undefined)
  assert.equal(parseProgressLine('HERLINK|137|NA|12000000|NA|100|5', state), undefined)
})

test('parseAria2cProgressLine reads a full readout tick (7.4)', () => {
  assert.deepEqual(parseAria2cProgressLine('[#2e838f 35MiB/160MiB(22%) CN:16 DL:16MiB ETA:7s]'), {
    gid: '2e838f',
    downloadedBytes: 35 * 1024 * 1024,
    totalBytes: 160 * 1024 * 1024,
    speed: 16 * 1024 * 1024,
    eta: 7,
  })
})

test('parseAria2cProgressLine handles bytes, fractions and a missing ETA (7.4)', () => {
  assert.deepEqual(parseAria2cProgressLine('[#abc123 512B/2KiB(25%) CN:4 DL:0B]'), {
    gid: 'abc123',
    downloadedBytes: 512,
    totalBytes: 2048,
    speed: 0,
  })
  const big = parseAria2cProgressLine('[#abc123 1.5GiB/4GiB(37%) CN:16 DL:1.5MiB ETA:1m18s]')
  assert.equal(big?.downloadedBytes, Math.round(1.5 * 1024 ** 3))
  assert.equal(big?.eta, 78)
})

test('parseAria2cProgressLine ignores everything that is not a readout tick (7.4)', () => {
  assert.equal(parseAria2cProgressLine('[download] Destination: /x/v.mp4'), undefined)
  assert.equal(parseAria2cProgressLine('[#abc123 nope]'), undefined)
  assert.equal(parseAria2cProgressLine('[#abc123 35MiB/160MiB(22%)]'), undefined, 'a truncated tick is not progress')
  assert.equal(parseAria2cProgressLine(''), undefined)
})

test('parseProgressLine rolls a new format into the next part (2.5)', () => {
  let state = createProgressState(2)
  state = parseProgressLine('HERLINK|137|100|100|NA|NA|NA', state)!
  assert.deepEqual([state.downloadedBytes, state.totalBytes, state.part], [100, 100, 0])
  state = parseProgressLine('HERLINK|251|0|200|NA|NA|NA', state)!
  assert.deepEqual(
    [state.downloadedBytes, state.totalBytes, state.part],
    [100, 300, 1],
    'the finished part adds its reported bytes and the new part starts at 0',
  )
  state = parseProgressLine('HERLINK|251|50|200|NA|NA|NA', state)!
  assert.deepEqual([state.downloadedBytes, state.totalBytes, state.part], [150, 300, 1])
})

test('parseProgressLine treats a same-format byte drop as a retry, not a new part (2.5)', () => {
  let state = createProgressState(2)
  state = parseProgressLine('HERLINK|137|100|100|NA|NA|NA', state)!
  state = parseProgressLine('HERLINK|251|0|200|NA|NA|NA', state)!
  state = parseProgressLine('HERLINK|251|50|200|NA|NA|NA', state)!
  assert.equal(state.downloadedBytes, 150)
  state = parseProgressLine('HERLINK|251|20|200|NA|NA|NA', state)!
  assert.equal(state.downloadedBytes, 120, 'the retry restarts this part, it does not add it twice')
  assert.equal(state.totalBytes, 300)
  assert.equal(state.part, 1)
})

test('parseProgressLine does not advance the part on a single-part retry (2.5)', () => {
  let state = createProgressState(1)
  state = parseProgressLine('HERLINK|137|50|200|NA|NA|NA', state)!
  state = parseProgressLine('HERLINK|137|20|200|NA|NA|NA', state)!
  assert.equal(state.part, 0)
  assert.equal(state.downloadedBytes, 20)
})

test('parseProgressLine carries the previous bytes forward when a formatId-less part drops (2.5)', () => {
  let state = createProgressState(1)
  state = parseProgressLine('HERLINK|NA|100|100|NA|NA|NA', state)!
  assert.equal(state.downloadedBytes, 100)
  state = parseProgressLine('HERLINK|NA|0|200|NA|NA|NA', state)!
  assert.equal(state.downloadedBytes, 100, 'the aggregate never regresses to zero')
})

test('download() surfaces post-processing stages to onProcessing (2.5)', {skip: posixShell}, async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-stage-bin-'))
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-stage-out-'))
  const real = path.join(outDir, 'v.mp4')
  try {
    fs.writeFileSync(real, 'x')
    fs.writeFileSync(
      path.join(bin, 'fake-ytdlp'),
      [
        '#!/bin/sh',
        'echo "[Metadata] Adding metadata to \\"/x/v.mp4\\""',
        'echo "[Merger] Merging formats into \\"${real}\\""',
        'echo "HERLINK|137|100|100|NA|NA|NA"',
        `printf '%s\\n' '${real}'`,
      ].join('\n'),
      {mode: 0o755},
    )
    const stages: Array<string | undefined> = []
    await download(
      {
        ytdlp: path.join(bin, 'fake-ytdlp'),
        url: 'https://example.com/v',
        choice: {label: 'v', kind: 'video', args: []},
        outDir,
        ffmpeg: {available: false},
      },
      {
        onProgress: () => {},
        onProcessing: stage => stages.push(stage),
      },
    )
    assert.deepEqual(stages, ['metadata', 'merge'])
  } finally {
    fs.rmSync(bin, {recursive: true, force: true})
    fs.rmSync(outDir, {recursive: true, force: true})
  }
})

// 3.1: a fake yt-dlp records argv and prints a canned flat-playlist JSON.
function fakeSearchBin(json: string, exitCode = 0): {bin: string; args: string; cleanup: () => void} {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-search-'))
  const args = path.join(dir, 'args.txt')
  const body =
    '#!/bin/sh\n' +
    'printf \'%s\\n\' "$@" > "$FAKE_ARGS_OUT"\n' +
    `printf '%s' "$FAKE_SEARCH_JSON"\n` +
    `printf '%s\\n' "$FAKE_SEARCH_ERR" >&2\n` +
    `exit ${exitCode}\n`
  fs.writeFileSync(path.join(dir, 'fake-ytdlp'), body, {mode: 0o755})
  const prevArgs = process.env.FAKE_ARGS_OUT
  const prevJson = process.env.FAKE_SEARCH_JSON
  const prevErr = process.env.FAKE_SEARCH_ERR
  process.env.FAKE_ARGS_OUT = args
  process.env.FAKE_SEARCH_JSON = json
  process.env.FAKE_SEARCH_ERR = ''
  return {
    bin: path.join(dir, 'fake-ytdlp'),
    args,
    cleanup: () => {
      if (prevArgs === undefined) delete process.env.FAKE_ARGS_OUT
      else process.env.FAKE_ARGS_OUT = prevArgs
      if (prevJson === undefined) delete process.env.FAKE_SEARCH_JSON
      else process.env.FAKE_SEARCH_JSON = prevJson
      if (prevErr === undefined) delete process.env.FAKE_SEARCH_ERR
      else process.env.FAKE_SEARCH_ERR = prevErr
      fs.rmSync(dir, {recursive: true, force: true})
    },
  }
}

test('searchVideos() uses ytsearchN: with --flat-playlist and parses entries (3.1)', {skip: posixShell}, async () => {
  const fake = fakeSearchBin(
    JSON.stringify({
      _type: 'playlist',
      entries: [
        {id: 'aaa', title: 'First', duration: 42, uploader: 'Chan'},
        {id: 'bbb', title: 'Second', url: 'https://example.com/watch?v=bbb'},
      ],
    }),
  )
  try {
    const results = await searchVideos(fake.bin, 'gatos en piano')
    assert.deepEqual(results, [
      {
        id: 'aaa',
        title: 'First',
        url: 'https://www.youtube.com/watch?v=aaa',
        duration: 42,
        uploader: 'Chan',
      },
      {id: 'bbb', title: 'Second', url: 'https://example.com/watch?v=bbb'},
    ])
    const argv = fs.readFileSync(fake.args, 'utf8').trim().split('\n')
    assert.ok(argv.includes('--flat-playlist'))
    assert.ok(!argv.includes('--no-playlist'))
    assert.equal(argv[argv.indexOf('--playlist-end') + 1], '10')
    assert.equal(argv[argv.length - 1], 'ytsearch10:gatos en piano')
  } finally {
    fake.cleanup()
  }
})

test('searchVideos() rejects an empty query before spawning (3.1)', async () => {
  const fake = fakeSearchBin('{"entries":[]}')
  try {
    await assert.rejects(() => searchVideos(fake.bin, '   '))
    assert.equal(fs.existsSync(fake.args), false)
  } finally {
    fake.cleanup()
  }
})

test('searchVideos() honours a custom limit and skips unusable entries (3.1)', {skip: posixShell}, async () => {
  const fake = fakeSearchBin(
    JSON.stringify({entries: [{title: 'no id'}, {id: 'ok', title: 'Ok'}]}),
  )
  try {
    const results = await searchVideos(fake.bin, 'piano', {limit: 3})
    assert.equal(results.length, 1)
    assert.equal(results[0].id, 'ok')
    const argv = fs.readFileSync(fake.args, 'utf8').trim().split('\n')
    assert.equal(argv[argv.indexOf('--playlist-end') + 1], '3')
    assert.equal(argv[argv.length - 1], 'ytsearch3:piano')
  } finally {
    fake.cleanup()
  }
})

test('searchVideos() reports a failed extraction with the query in context (3.1)', {skip: posixShell}, async () => {
  const fake = fakeSearchBin('', 1)
  try {
    await assert.rejects(() => searchVideos(fake.bin, 'piano'))
  } finally {
    fake.cleanup()
  }
})

test('searchArgs() builds ytsearchN with flat extraction and no --no-playlist (3.1)', () => {
  const {argv, pseudoUrl} = searchArgs('gatos en piano', {limit: 5, noUpdate: true, extraArgs: ['--proxy', 'x']})
  assert.equal(pseudoUrl, 'ytsearch5:gatos en piano')
  assert.deepEqual(argv, [
    '-J',
    '--flat-playlist',
    '--no-warnings',
    '--playlist-end',
    '5',
    '--no-update',
    '--proxy',
    'x',
    'ytsearch5:gatos en piano',
  ])
  assert.ok(!argv.includes('--no-playlist'))
  assert.equal(searchArgs('piano').argv.at(-1), 'ytsearch10:piano')
  assert.throws(() => searchArgs('   '), /búsqueda necesita un texto/)
})

test('parseSearchEntries() skips unusable entries and keeps the pipeline url (3.1)', () => {
  const results = parseSearchEntries(
    JSON.stringify({
      entries: [
        {id: 'aaa', title: 'First', duration: 42, channel: 'Chan'},
        {id: 'bbb', title: 'Second', url: 'https://example.com/watch?v=bbb'},
        {title: 'no id'},
        null,
      ],
    }),
  )
  assert.deepEqual(results, [
    {id: 'aaa', title: 'First', url: 'https://www.youtube.com/watch?v=aaa', duration: 42, uploader: 'Chan'},
    {id: 'bbb', title: 'Second', url: 'https://example.com/watch?v=bbb'},
  ])
  assert.throws(() => parseSearchEntries('not json'), /No se pudo leer/)
})

test('reported download path is canonical, and missing files stay unreported (3.2)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-realpath-'))
  try {
    const real = path.join(root, 'real')
    const link = path.join(root, 'link')
    fs.mkdirSync(real)
    fs.symlinkSync(real, link, 'dir')
    fs.writeFileSync(path.join(real, 'video.mp4'), '')
    const printed = path.join(link, 'video.mp4')
    assert.equal(resolveDownloadedPath(printed, []), fs.realpathSync(path.join(real, 'video.mp4')))
    assert.equal(
      resolveDownloadedPath(path.join(root, 'gone.mp4'), [path.join(root, 'also-gone.mp4')]),
      '',
    )
  } finally {
    fs.rmSync(root, {recursive: true, force: true})
  }
})
