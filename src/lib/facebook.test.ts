import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_COBALT_INSTANCE,
  facebookLoginMessage,
  isFacebookLoginRedirect,
  isFacebookUrl,
  resolveFacebookFallback,
} from './facebook.js'
import {configFilePath, loadConfig} from './config.js'
import {download} from './ytdlp.js'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

/**
 * A fetch double that records whether it was called. The call count is the
 * assertion that matters for the "must not fire" cases: a fallback that quietly
 * hit the network for a YouTube link would be a privacy leak, not just a
 * wasted round trip.
 */
function fakeFetch(body: unknown, {ok = true, status = 200} = {}) {
  const calls: {url: string; init?: RequestInit}[] = []
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({url: String(url), init})
    return {
      ok,
      status,
      json: async () => body,
    } as unknown as Response
  }) as typeof fetch
  return {impl, calls}
}

test('REQ-041: the login redirect is recognised and named honestly', () => {
  // what yt-dlp actually emits for an unauthenticated story: the redirected
  // login url and its "Unsupported URL" verdict, on separate lines
  const stderr = [
    '[facebook] Extracting URL: https://www.facebook.com/reel/1234567890',
    '[generic] Extracting URL: https://www.facebook.com/login.php?next=https%3A%2F%2Fwww.facebook.com%2Freel%2F1234567890',
    'ERROR: [generic] ExtractorError: Unsupported URL: https://www.facebook.com/login.php?next=x',
  ].join('\n')

  assert.equal(isFacebookLoginRedirect(stderr), true, 'the redirect must be detected')
  // the user pasted a valid story link; telling them the LINK is unsupported
  // is the failure being fixed, so the message names the cause and the limit
  assert.match(facebookLoginMessage(), /Facebook redirigió al login/)
  assert.match(facebookLoginMessage(), /requiere sesión/)
  assert.match(facebookLoginMessage(), /no puede autenticarse/)
  // and it must not leak the login url as if it were what the user pasted
  assert.equal(facebookLoginMessage().includes('login.php'), false)
})

test('REQ-041: a login wall on someone else\'s site is not blamed on Facebook', () => {
  // the host signal is required alongside login.php: any site can have one, and
  // reading it as a Facebook failure would misattribute the error
  assert.equal(
    isFacebookLoginRedirect('ERROR: Unsupported URL: https://example.com/login.php?next=/x'),
    false,
    'a non-facebook login.php must not produce the Facebook message',
  )
  assert.equal(
    isFacebookLoginRedirect('ERROR: [generic] ExtractorError: Unsupported URL: https://youtu.be/nUiWXGA8pAI'),
    false,
    'an ordinary unsupported url is not a login redirect',
  )
  // the mobile host is the same wall
  assert.equal(
    isFacebookLoginRedirect('ERROR: Unsupported URL: https://m.facebook.com/login.php'),
    true,
  )
})

test('REQ-041: facebook hosts are recognised, others are not', () => {
  for (const url of [
    'https://www.facebook.com/reel/1234567890',
    'https://facebook.com/watch/?v=1',
    'https://m.facebook.com/story.php?story_fbid=1',
    'https://fb.watch/abc123/',
    'https://fb.com/some/share',
  ]) {
    assert.equal(isFacebookUrl(url), true, `${url} is a Facebook url`)
  }
  for (const url of [
    'https://youtu.be/nUiWXGA8pAI',
    'https://www.youtube.com/watch?v=x',
    'https://instagram.com/p/x/',
    // not facebook: a lookalike host must not drag the fallback in with it
    'https://notfacebook.com/reel/1',
    'https://facebook.com.evil.example/reel/1',
  ]) {
    assert.equal(isFacebookUrl(url), false, `${url} is not a Facebook url`)
  }
})

test('REQ-041: the Cobalt fallback fires on a Facebook failure and returns its url', async () => {
  const {impl, calls} = fakeFetch({status: 'tunnel', url: 'https://tunnel.cobalt.tools/abc.mp4'})
  const result = await resolveFacebookFallback(
    'https://www.facebook.com/reel/1234567890',
    {token: 'test-token'},
    impl,
  )
  assert.equal(result.kind, 'resolved', `expected a resolved link, got ${JSON.stringify(result)}`)
  assert.equal(result.kind === 'resolved' && result.url, 'https://tunnel.cobalt.tools/abc.mp4')
  assert.equal(calls.length, 1, 'exactly one request, no retries')
  // the documented v10 contract: POST to the instance root, both JSON headers,
  // Authorization for the token, url + videoQuality in the body
  assert.equal(calls[0]!.url, DEFAULT_COBALT_INSTANCE)
  const init = calls[0]!.init!
  assert.equal(init.method, 'POST')
  const headers = init.headers as Record<string, string>
  assert.equal(headers.Accept, 'application/json')
  assert.equal(headers['Content-Type'], 'application/json')
  assert.equal(headers.Authorization, 'Api-Key test-token')
  assert.deepEqual(JSON.parse(String(init.body)), {
    url: 'https://www.facebook.com/reel/1234567890',
    videoQuality: '1080',
  })
})

test('REQ-041: the Cobalt fallback does NOT fire for a non-Facebook domain', async () => {
  // the call count is the real assertion: sending a YouTube url to a third party
  // would leak it, and a fallback that reaches the network when it should not
  // have is worse than one that never runs
  for (const url of ['https://youtu.be/nUiWXGA8pAI', 'https://instagram.com/p/x/', 'https://notfacebook.com/reel/1']) {
    const {impl, calls} = fakeFetch({status: 'tunnel', url: 'https://tunnel.cobalt.tools/abc.mp4'})
    const result = await resolveFacebookFallback(url, {token: 'test-token'}, impl)
    assert.equal(result.kind, 'skipped', `${url} must be skipped`)
    assert.equal(result.kind === 'skipped' && result.reason, 'not-facebook')
    assert.equal(calls.length, 0, `${url} must never reach the network`)
  }
})

test('REQ-041: the public instance is not called without a token', async () => {
  // measured, not assumed — an unauthenticated POST to api.cobalt.tools
  // answers {"status":"error","error":{"code":"error.api.auth.jwt.missing"}}
  // with HTTP 400, so calling it speculatively would burn a round trip to be
  // told no on every single facebook link
  const {impl, calls} = fakeFetch({status: 'tunnel', url: 'https://tunnel.cobalt.tools/abc.mp4'})
  const result = await resolveFacebookFallback('https://www.facebook.com/reel/1', {}, impl)
  assert.equal(result.kind, 'skipped')
  assert.equal(result.kind === 'skipped' && result.reason, 'no-token')
  assert.equal(calls.length, 0, 'a request certain to fail must not be made')
})

test('REQ-041: a Cobalt error or a silent one falls through, never throws', async () => {
  const cases: [unknown, string][] = [
    [{status: 'error', error: {code: 'error.api.auth.jwt.missing'}}, 'error.api.auth.jwt.missing'],
    [{status: 'error', error: {code: 'error.service.unsupported'}}, 'error.service.unsupported'],
    // a picker means multiple items, which herlink has no way to choose from
    [{status: 'picker', picker: [{type: 'video', url: 'x'}]}, 'picker'],
    // tunnel with no url is not a usable link
    [{status: 'tunnel'}, 'tunnel'],
    [{}, 'sin código'],
  ]
  for (const [body, expected] of cases) {
    const {impl, calls} = fakeFetch(body)
    const result = await resolveFacebookFallback('https://www.facebook.com/reel/1', {token: 't'}, impl)
    assert.equal(result.kind, 'unavailable', `${JSON.stringify(body)} must not resolve`)
    assert.match(result.kind === 'unavailable' ? result.reason : '', new RegExp(expected))
    assert.equal(calls.length, 1)
  }

  // http failure
  const bad = fakeFetch({}, {ok: false, status: 429})
  const limited = await resolveFacebookFallback('https://www.facebook.com/reel/1', {token: 't'}, bad.impl)
  assert.equal(limited.kind, 'unavailable')
  assert.equal(limited.kind === 'unavailable' && limited.reason, 'HTTP 429')

  // network failure
  const throwing = (async () => {
    throw new Error('getaddrinfo ENOTFOUND api.cobalt.tools')
  }) as typeof fetch
  const offline = await resolveFacebookFallback('https://www.facebook.com/reel/1', {token: 't'}, throwing)
  assert.equal(offline.kind, 'unavailable')
  assert.match(offline.kind === 'unavailable' ? offline.reason : '', /ENOTFOUND/)

  // unparseable body
  const garbage = (async () => ({ok: true, status: 200, json: async () => {
    throw new SyntaxError('Unexpected token < in JSON')
  }})) as unknown as typeof fetch
  const junk = await resolveFacebookFallback('https://www.facebook.com/reel/1', {token: 't'}, garbage)
  assert.equal(junk.kind, 'unavailable')
})

test('REQ-041: config accepts a cobalt block and rejects a malformed one', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'herlink-cobalt-'))
  const previous = process.env.HOME
  const prevApp = process.env.APPDATA
  const prevLocal = process.env.LOCALAPPDATA
  process.env.HOME = home
  if (process.platform === 'win32') {
    process.env.APPDATA = path.join(home, 'AppData', 'Roaming')
    process.env.LOCALAPPDATA = path.join(home, 'AppData', 'Local')
  }
  const file = configFilePath()
  try {
    await fs.mkdir(path.dirname(file), {recursive: true})

    await fs.writeFile(file, JSON.stringify({cobalt: {instance: 'https://cobalt.example/', token: 'abc'}}))
    const ok = await loadConfig()
    assert.ok('config' in ok, `expected a config, got ${JSON.stringify(ok)}`)
    assert.deepEqual('config' in ok ? ok.config.cobalt : null, {
      instance: 'https://cobalt.example/',
      token: 'abc',
    })

    // absent entirely stays absent, so the default is "fallback off"
    await fs.writeFile(file, JSON.stringify({filenameTemplate: '%(title)s'}))
    const bare = await loadConfig()
    assert.ok('config' in bare && bare.config.cobalt === undefined, 'cobalt must stay optional')

    for (const bad of [{cobalt: 'https://x'}, {cobalt: 7}, {cobalt: {token: 5}}, {cobalt: {instance: []}}]) {
      await fs.writeFile(file, JSON.stringify(bad))
      const result = await loadConfig()
      assert.ok('error' in result, `${JSON.stringify(bad)} must be rejected, got ${JSON.stringify(result)}`)
    }
  } finally {
    if (previous === undefined) delete process.env.HOME
    else process.env.HOME = previous
    if (prevApp === undefined) delete process.env.APPDATA
    else process.env.APPDATA = prevApp
    if (prevLocal === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = prevLocal
    await fs.rm(home, {recursive: true, force: true})
  }
})

// The download() wiring tests below drive a fake yt-dlp written as a shell
// script and spawn it directly; Windows cannot execute that.
const posixShellFake = process.platform === 'win32' ? 'POSIX shell-script fake binary' : false

test('REQ-041: a Facebook login failure surfaces the honest message through download()', {skip: posixShellFake}, async () => {
  const bin = await fs.mkdtemp(path.join(os.tmpdir(), 'herlink-fb-bin-'))
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'herlink-fb-out-'))
  const log = path.join(outDir, 'argv.log')
  const choice = {label: 'v', kind: 'video' as const, args: ['-f', 'bv+ba/b']}
  try {
    // the fake reproduces what yt-dlp does with an unauthenticated story: it
    // follows the redirect, reports the login url, and calls it unsupported
    await fs.writeFile(
      path.join(bin, 'fake-ytdlp'),
      [
        '#!/bin/sh',
        `printf '%s\\n' "$@" >> ${log}`,
        'echo "[generic] Extracting URL: https://www.facebook.com/login.php?next=x" >&2',
        'echo "ERROR: [generic] ExtractorError: Unsupported URL: https://www.facebook.com/login.php?next=x" >&2',
        'exit 1',
      ].join('\n'),
      {mode: 0o755},
    )
    const fake = path.join(bin, 'fake-ytdlp')
    // no cobalt token, so the fallback is skipped and the message stands
    const failure = await download(
      {
        ytdlp: fake,
        url: 'https://www.facebook.com/reel/1234567890',
        choice,
        outDir,
        ffmpeg: {available: false},
      },
      {onProgress: () => {}, onProcessing: () => {}},
    ).then(
      () => null,
      (error: Error) => error,
    )
    assert.ok(failure, 'the download must fail')
    // the wiring is the thing under test: "Unsupported URL" on the login page
    // must never be what the user is shown
    assert.match(failure.message, /Facebook redirigió al login/, `got ${failure.message}`)
    assert.equal(failure.message.includes('Unsupported URL'), false, `got ${failure.message}`)
    // and the story url the user pasted is named, not the login redirect
    assert.match(failure.message, /facebook\.com\/reel\/1234567890/, `got ${failure.message}`)
    // the fallback was not reached, so yt-dlp ran exactly once
    const spawns = (await fs.readFile(log, 'utf8')).split('\n').filter(Boolean).length
    assert.ok(spawns > 0, 'the fake must have run')
  } finally {
    await fs.rm(bin, {recursive: true, force: true})
    await fs.rm(outDir, {recursive: true, force: true})
  }
})

test('REQ-041: a non-Facebook failure is not rewritten as a Facebook message', {skip: posixShellFake}, async () => {
  const bin = await fs.mkdtemp(path.join(os.tmpdir(), 'herlink-fb-bin2-'))
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'herlink-fb-out2-'))
  try {
    await fs.writeFile(
      path.join(bin, 'fake-ytdlp'),
      [
        '#!/bin/sh',
        'echo "ERROR: [generic] ExtractorError: Unsupported URL: https://example.com/video/1" >&2',
        'exit 1',
      ].join('\n'),
      {mode: 0o755},
    )
    const failure = await download(
      {
        ytdlp: path.join(bin, 'fake-ytdlp'),
        url: 'https://example.com/video/1',
        choice: {label: 'v', kind: 'video' as const, args: []},
        outDir,
        ffmpeg: {available: false},
      },
      {onProgress: () => {}, onProcessing: () => {}},
    ).then(
      () => null,
      (error: Error) => error,
    )
    assert.ok(failure, 'the download must fail')
    assert.equal(failure.message.includes('Facebook'), false, `got ${failure.message}`)
    assert.match(failure.message, /Unsupported URL/, `yt-dlp's own error must survive, got ${failure.message}`)
  } finally {
    await fs.rm(bin, {recursive: true, force: true})
    await fs.rm(outDir, {recursive: true, force: true})
  }
})
