import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {parseArgs} from './args.js'
import {isThemeMode, normalizeThemeMode, themeFor} from '../theme.js'
import {getActiveLocale, setActiveLocale} from './i18n.js'

// parseArgs reads config.json for the saved language, so a developer with a real
// config would change every expectation below. Run the file in an empty HOME.
const ORIGINAL_HOME = process.env.HOME
const ORIGINAL_APPDATA = process.env.APPDATA
const ORIGINAL_LOCALAPPDATA = process.env.LOCALAPPDATA
const EMPTY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-args-'))
process.env.HOME = EMPTY_HOME
if (process.platform === 'win32') {
  process.env.APPDATA = path.join(EMPTY_HOME, 'AppData', 'Roaming')
  process.env.LOCALAPPDATA = path.join(EMPTY_HOME, 'AppData', 'Local')
}
test.after(() => {
  if (ORIGINAL_HOME === undefined) delete process.env.HOME
  else process.env.HOME = ORIGINAL_HOME
  if (ORIGINAL_APPDATA === undefined) delete process.env.APPDATA
  else process.env.APPDATA = ORIGINAL_APPDATA
  if (ORIGINAL_LOCALAPPDATA === undefined) delete process.env.LOCALAPPDATA
  else process.env.LOCALAPPDATA = ORIGINAL_LOCALAPPDATA
  fs.rmSync(EMPTY_HOME, {recursive: true, force: true})
})

test('parses a url and a spaced theme option without confusing the value for the url', async () => {
  assert.deepEqual(await parseArgs(['--theme', 'light', 'https://example.com/video']), {
    language: 'es',
    help: false,
    version: false,
    urls: ['https://example.com/video'],
    themeMode: 'light',
    embedMetadata: true,
    resume: true,
    noUpdate: false,
    retries: 10,
    fragmentRetries: 10,
    retrySleep: '1',
    socketTimeout: 30,
    aria2c: false,
    retryAll: false,
    breakOnExisting: false,
    extraArgs: [],
  })
})

test('parses an equals-style theme option after the url', async () => {
  assert.deepEqual(await parseArgs(['https://example.com/video', '--theme=dark']), {
    language: 'es',
    help: false,
    version: false,
    urls: ['https://example.com/video'],
    themeMode: 'dark',
    embedMetadata: true,
    resume: true,
    noUpdate: false,
    retries: 10,
    fragmentRetries: 10,
    retrySleep: '1',
    socketTimeout: 30,
    aria2c: false,
    retryAll: false,
    breakOnExisting: false,
    extraArgs: [],
  })
})

test('collects multiple positional urls in order', async () => {
  assert.deepEqual(await parseArgs(['https://a.example/v', 'https://b.example/v', 'https://c.example/v']), {
    language: 'es',
    help: false,
    version: false,
    urls: ['https://a.example/v', 'https://b.example/v', 'https://c.example/v'],
    embedMetadata: true,
    resume: true,
    noUpdate: false,
    retries: 10,
    fragmentRetries: 10,
    retrySleep: '1',
    socketTimeout: 30,
    aria2c: false,
    retryAll: false,
    breakOnExisting: false,
    extraArgs: [],
  })
})

test('rejects missing, invalid, and unknown options', async () => {
  assert.match((await parseArgs(['--theme'])).error ?? '', /necesita un valor/)
  assert.match((await parseArgs(['--theme', 'sepia'])).error ?? '', /Tema desconocido/)
  assert.match((await parseArgs(['--wat'])).error ?? '', /Opción desconocida/)
})

test('rejects a positional that is not a url, naming it (REQ-015)', async () => {
  const result = await parseArgs(['notaurl'])
  assert.ok(result.error)
  assert.match(result.error, /notaurl/)
  assert.match(result.error, /no parece una url válida/)
  assert.equal(result.urls.length, 0)
  // a valid url next to the junk still fails — no partial run
  const mixed = await parseArgs(['https://example.com/v', 'junk'])
  assert.ok(mixed.error)
  assert.match(mixed.error, /junk/)
})

test('--best and --mp3 are mutually exclusive', async () => {
  assert.match((await parseArgs(['--best', '--mp3', 'https://example.com/v'])).error ?? '', /mutuamente excluyentes/)
  assert.match((await parseArgs(['--mp3', '--best', 'https://example.com/v'])).error ?? '', /mutuamente excluyentes/)
})

test('--best without any url fails asking for one', async () => {
  assert.match((await parseArgs(['--best'])).error ?? '', /necesitan una url/)
  assert.match((await parseArgs(['--mp3'])).error ?? '', /necesitan una url/)
})

test('--best and --mp3 set the scriptable kind', async () => {
  const best = await parseArgs(['--best', 'https://example.com/v'])
  assert.equal(best.error, undefined)
  assert.equal(best.scriptable, 'best')
  const mp3 = await parseArgs(['--mp3', 'https://example.com/v'])
  assert.equal(mp3.error, undefined)
  assert.equal(mp3.scriptable, 'mp3')
})

test('--all sets retryAll, and parse keeps it apart from scriptable (7.3)', async () => {
  const all = await parseArgs(['--all'])
  assert.equal(all.error, undefined)
  assert.equal(all.retryAll, true)
  const plain = await parseArgs(['https://example.com/v'])
  assert.equal(plain.retryAll, false, 'a normal run never retries the history')
  // --all replays each failure's saved format, so --best/--mp3 cannot join:
  // the combination is a parse error with its own message (7.3)
  const both = await parseArgs(['--all', '--best'])
  assert.equal(both.retryAll, true)
  assert.equal(both.scriptable, 'best')
  assert.match(both.error ?? '', /no se combina/)
})

test('--arg repeats, survives spaces, and lands in extraArgs (REQ-030)', async () => {
  const result = await parseArgs([
    '--arg',
    '--user-agent',
    '--arg',
    '--extractor-args=youtube:player_client=web_safari',
    'https://a.example/v',
  ])
  assert.equal(result.error, undefined)
  // one --arg is one argv element; the = form carries a value without a second
  // token that yt-dlp would mistake for another url
  assert.deepEqual(result.extraArgs, ['--user-agent', '--extractor-args=youtube:player_client=web_safari'])
})

test('--arg without a value, and a bare non-dash value, both fail (REQ-030)', async () => {
  assert.match((await parseArgs(['--arg'])).error ?? '', /necesita un valor/)
  const bare = await parseArgs(['--arg', 'Mozilla', 'https://a.example/v'])
  assert.match(bare.error ?? '', /otra url/)
  // the error must name the = form, or the user has no idea what to type
  assert.match(bare.error ?? '', /--arg --esa-opción/)
})

test('--arg refuses the options that would break herlink (REQ-030)', async () => {
  for (const flag of ['-i', '--ignore-errors', '--abort-on-error', '--playlist-start', '--progress-template']) {
    const result = await parseArgs(['--arg', flag, 'https://a.example/v'])
    assert.match(result.error ?? '', /no se puede usar/, `${flag} must be refused at parse`)
  }
  const output = await parseArgs(['--arg', '-o', 'https://a.example/v'])
  assert.match(output.error ?? '', /carpeta de destino/)
})

test('--template resolves from the templates file, and --arg wins over it (REQ-030)', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-home-'))
  const prevHome = process.env.HOME
  const prevApp = process.env.APPDATA
  const prevLocal = process.env.LOCALAPPDATA
  try {
    const dir = process.platform === 'win32'
      ? path.join(home, 'AppData', 'Roaming', 'herlink')
      : path.join(home, '.config', 'herlink')
    fs.mkdirSync(dir, {recursive: true})
    if (process.platform === 'win32') {
      process.env.APPDATA = path.join(home, 'AppData', 'Roaming')
      process.env.LOCALAPPDATA = path.join(home, 'AppData', 'Local')
    }
    fs.writeFileSync(
      path.join(dir, 'templates.json'),
      JSON.stringify({solo: ['-f', 'bestaudio', '--extract-audio']}),
    )
    process.env.HOME = home
    const result = await parseArgs(['--template', 'solo', '--arg', '--user-agent=Mozilla 5.0', 'https://a.example/v'])
    assert.equal(result.error, undefined)
    // template first, then --arg: a later occurrence wins in yt-dlp
    assert.deepEqual(result.extraArgs, ['-f', 'bestaudio', '--extract-audio', '--user-agent=Mozilla 5.0'])
  } finally {
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
    if (prevApp === undefined) delete process.env.APPDATA
    else process.env.APPDATA = prevApp
    if (prevLocal === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = prevLocal
    fs.rmSync(home, {recursive: true, force: true})
  }
})

test('--template names a real template, listing the ones that exist (REQ-030)', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-home-'))
  const prevHome = process.env.HOME
  const prevApp = process.env.APPDATA
  const prevLocal = process.env.LOCALAPPDATA
  try {
    const dir = process.platform === 'win32'
      ? path.join(home, 'AppData', 'Roaming', 'herlink')
      : path.join(home, '.config', 'herlink')
    fs.mkdirSync(dir, {recursive: true})
    if (process.platform === 'win32') {
      process.env.APPDATA = path.join(home, 'AppData', 'Roaming')
      process.env.LOCALAPPDATA = path.join(home, 'AppData', 'Local')
    }
    fs.writeFileSync(path.join(dir, 'templates.json'), JSON.stringify({solo: ['-f', 'bestaudio'], hd: ['-f', 'bv*']}))
    process.env.HOME = home
    const missing = await parseArgs(['--template', 'nope', 'https://a.example/v'])
    assert.match(missing.error ?? '', /template desconocido/)
    assert.match(missing.error ?? '', /solo, hd/, 'the error must list what does exist')
  } finally {
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
    if (prevApp === undefined) delete process.env.APPDATA
    else process.env.APPDATA = prevApp
    if (prevLocal === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = prevLocal
    fs.rmSync(home, {recursive: true, force: true})
  }
})

test('--list-templates returns the file contents for the CLI to print (REQ-030)', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-home-'))
  const prevHome = process.env.HOME
  const prevApp = process.env.APPDATA
  const prevLocal = process.env.LOCALAPPDATA
  try {
    const dir = process.platform === 'win32'
      ? path.join(home, 'AppData', 'Roaming', 'herlink')
      : path.join(home, '.config', 'herlink')
    fs.mkdirSync(dir, {recursive: true})
    if (process.platform === 'win32') {
      process.env.APPDATA = path.join(home, 'AppData', 'Roaming')
      process.env.LOCALAPPDATA = path.join(home, 'AppData', 'Local')
    }
    fs.writeFileSync(path.join(dir, 'templates.json'), JSON.stringify({solo: ['-f', 'bestaudio']}))
    process.env.HOME = home
    const result = await parseArgs(['--list-templates'])
    assert.equal(result.error, undefined)
    assert.deepEqual(result.templates, {solo: ['-f', 'bestaudio']})
  } finally {
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
    if (prevApp === undefined) delete process.env.APPDATA
    else process.env.APPDATA = prevApp
    if (prevLocal === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = prevLocal
    fs.rmSync(home, {recursive: true, force: true})
  }
})

test('--sponsorblock-remove with no value means the default set, and a bad category fails (REQ-029)', async () => {
  const bare = await parseArgs(['--sponsorblock-remove', 'https://a.example/v'])
  assert.equal(bare.error, undefined)
  assert.ok(bare.sponsorblockRemove, 'a bare flag must still resolve to a set')
  assert.equal(bare.sponsorblockRemove!.includes('filler'), false, 'default excludes filler')

  // the value is consumed, never the url that follows it
  const explicit = await parseArgs(['--sponsorblock-remove', 'sponsor,intro', 'https://a.example/v'])
  assert.equal(explicit.sponsorblockRemove, 'sponsor,intro')
  assert.deepEqual(explicit.urls, ['https://a.example/v'])

  const typo = await parseArgs(['--sponsorblock-remove', 'esponzoro', 'https://a.example/v'])
  assert.match(typo.error ?? '', /desconocida/)
})

test('--download-sections repeats, accepts both forms, and validates each spec (3.4)', async () => {
  const result = await parseArgs([
    '--download-sections',
    '*1:10-2:20',
    '--download-sections=intro',
    'https://a.example/v',
  ])
  assert.equal(result.error, undefined)
  assert.deepEqual(result.sections, ['*1:10-2:20', 'intro'])

  const malformed = await parseArgs(['--download-sections', '*abc', 'https://a.example/v'])
  assert.match(malformed.error ?? '', /sección inválida/)

  const missing = await parseArgs(['--download-sections'])
  assert.match(missing.error ?? '', /necesita un valor/)

  const swallowedFlag = await parseArgs([
    '--download-sections',
    '--precise-cut',
    'https://a.example/v',
  ])
  assert.match(swallowedFlag.error ?? '', /necesita un valor/)
})

test('--precise-cut is opt-in and needs a section (3.4)', async () => {
  const plain = await parseArgs(['https://a.example/v'])
  assert.equal(plain.sections, undefined)
  assert.equal(plain.preciseCut, undefined)

  const precise = await parseArgs([
    '--download-sections',
    '*10-20',
    '--precise-cut',
    'https://a.example/v',
  ])
  assert.equal(precise.error, undefined)
  assert.equal(precise.preciseCut, true)

  const alone = await parseArgs(['--precise-cut', 'https://a.example/v'])
  assert.match(alone.error ?? '', /--precise-cut necesita/)
})

test('a raw cut passed through --arg is blocked so validation cannot be bypassed (3.4)', async () => {
  const raw = await parseArgs(['--arg', '--download-sections=*10-20', 'https://a.example/v'])
  assert.match(raw.error ?? '', /--download-sections/)

  const kf = await parseArgs(['--arg', '--force-keyframes-at-cuts', 'https://a.example/v'])
  assert.match(kf.error ?? '', /--force-keyframes-at-cuts/)

  const noKf = await parseArgs(['--arg', '--no-force-keyframes-at-cuts', 'https://a.example/v'])
  assert.match(noKf.error ?? '', /--no-force-keyframes-at-cuts/)
})

test('P1: a template carrying a blocked option fails at parse, naming the file to edit (REQ-030)', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-home-'))
  const prevHome = process.env.HOME
  const prevApp = process.env.APPDATA
  const prevLocal = process.env.LOCALAPPDATA
  try {
    const dir = process.platform === 'win32'
      ? path.join(home, 'AppData', 'Roaming', 'herlink')
      : path.join(home, '.config', 'herlink')
    fs.mkdirSync(dir, {recursive: true})
    if (process.platform === 'win32') {
      process.env.APPDATA = path.join(home, 'AppData', 'Roaming')
      process.env.LOCALAPPDATA = path.join(home, 'AppData', 'Local')
    }
    fs.writeFileSync(path.join(dir, 'templates.json'), JSON.stringify({malo: ['-f', 'bestaudio', '--paths=/otro']}))
    process.env.HOME = home
    const result = await parseArgs(['--template', 'malo', 'https://a.example/v'])
    assert.match(result.error ?? '', /malo/, 'the error must name the template')
    assert.match(result.error ?? '', /carpeta de destino/, 'and say what is wrong')
  } finally {
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
    if (prevApp === undefined) delete process.env.APPDATA
    else process.env.APPDATA = prevApp
    if (prevLocal === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = prevLocal
    fs.rmSync(home, {recursive: true, force: true})
  }
})

test('REQ-031: --filename-template validates, and the flag beats config.json', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-home-'))
  const prevHome = process.env.HOME
  const prevApp = process.env.APPDATA
  const prevLocal = process.env.LOCALAPPDATA
  try {
    const dir = process.platform === 'win32'
      ? path.join(home, 'AppData', 'Roaming', 'herlink')
      : path.join(home, '.config', 'herlink')
    fs.mkdirSync(dir, {recursive: true})
    if (process.platform === 'win32') {
      process.env.APPDATA = path.join(home, 'AppData', 'Roaming')
      process.env.LOCALAPPDATA = path.join(home, 'AppData', 'Local')
    }
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({filenameTemplate: '%(uploader)s'}))
    process.env.HOME = home

    // the config is picked up when the flag is absent
    const fromConfig = await parseArgs(['https://a.example/v'])
    assert.equal(fromConfig.filenameTemplate, '%(uploader)s')
    assert.match(fromConfig.filenameTemplateSource ?? '', /config\.json/)

    // the flag always wins
    const fromFlag = await parseArgs(['--filename-template', '%(id)s', 'https://a.example/v'])
    assert.equal(fromFlag.filenameTemplate, '%(id)s')
    assert.equal(fromFlag.filenameTemplateSource, 'el flag')

    // the = form too
    const equals = await parseArgs(['--filename-template=%(id)s', 'https://a.example/v'])
    assert.equal(equals.filenameTemplate, '%(id)s')
  } finally {
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
    if (prevApp === undefined) delete process.env.APPDATA
    else process.env.APPDATA = prevApp
    if (prevLocal === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = prevLocal
    fs.rmSync(home, {recursive: true, force: true})
  }
})

test('REQ-031: a bad --filename-template or a bad config is a parse error (REQ-031)', async () => {
  assert.match((await parseArgs(['--filename-template'])).error ?? '', /necesita un valor/)
  assert.match(
    (await parseArgs(['--filename-template', 'carpeta/archivo', 'https://a.example/v'])).error ?? '',
    /no puede contener/,
  )
  assert.match(
    (await parseArgs(['--filename-template', '..', 'https://a.example/v'])).error ?? '',
    /"\." ni empezar con "\.\."/,
  )

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-home-'))
  const prevHome = process.env.HOME
  const prevApp = process.env.APPDATA
  const prevLocal = process.env.LOCALAPPDATA
  try {
    const dir = process.platform === 'win32'
      ? path.join(home, 'AppData', 'Roaming', 'herlink')
      : path.join(home, '.config', 'herlink')
    fs.mkdirSync(dir, {recursive: true})
    if (process.platform === 'win32') {
      process.env.APPDATA = path.join(home, 'AppData', 'Roaming')
      process.env.LOCALAPPDATA = path.join(home, 'AppData', 'Local')
    }
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({filenameTemplate: 'a/b'}))
    process.env.HOME = home
    // the config error names the file, so the user knows what to open
    const broken = await parseArgs(['https://a.example/v'])
    assert.match(broken.error ?? '', /config\.json/)
    assert.match(broken.error ?? '', /no puede contener/)
  } finally {
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
    if (prevApp === undefined) delete process.env.APPDATA
    else process.env.APPDATA = prevApp
    if (prevLocal === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = prevLocal
    fs.rmSync(home, {recursive: true, force: true})
  }
})

test('REQ-031: the three embed switches parse independently, and --embed-subs needs --subs (REQ-031)', async () => {
  const thumbOnly = await parseArgs(['--no-embed-metadata', '--embed-thumbnail', 'https://a.example/v'])
  assert.equal(thumbOnly.embedMetadata, false)
  assert.equal(thumbOnly.embedThumbnail, true, 'the pairing the old coupling could not express')

  const metaOnly = await parseArgs(['--embed-metadata', '--no-embed-thumbnail', 'https://a.example/v'])
  assert.equal(metaOnly.embedMetadata, true)
  assert.equal(metaOnly.embedThumbnail, false)

  // D3 still holds: --no-embed-metadata beats a later --embed-metadata
  const d3 = await parseArgs(['--no-embed-metadata', '--embed-metadata', 'https://a.example/v'])
  assert.equal(d3.embedMetadata, false)

  // D3: the reverse order means embed wins
  const d3b = await parseArgs(['--embed-metadata', '--no-embed-metadata', 'https://a.example/v'])
  assert.equal(d3b.embedMetadata, false)

  // embedding subs with no subs is a typo, and says so
  assert.match(
    (await parseArgs(['--embed-subs', 'https://a.example/v'])).error ?? '',
    /--embed-subs necesita --subs/,
  )
  assert.equal((await parseArgs(['--embed-subs', '--subs', 'es', 'https://a.example/v'])).error, undefined)
  // audio is a real case, not an error: the files are written instead
  assert.equal((await parseArgs(['--subs', 'es', '--best', 'https://a.example/v'])).error, undefined)
})

test('-o, --cookies, --user-agent and --file require a value', async () => {
  assert.match((await parseArgs(['-o'])).error ?? '', /necesita un valor/)
  assert.match((await parseArgs(['--cookies'])).error ?? '', /necesita un valor/)
  assert.match((await parseArgs(['--user-agent'])).error ?? '', /necesita un valor/)
  assert.match((await parseArgs(['--file'])).error ?? '', /necesita un valor/)
})

test('--user-agent is stored and reaches the access object', async () => {
  const result = await parseArgs(['--user-agent', 'Mozilla/5.0 (herlink test)', 'https://example.com/v'])
  assert.equal(result.error, undefined)
  assert.equal(result.userAgent, 'Mozilla/5.0 (herlink test)')
  assert.deepEqual(result.access, {userAgent: 'Mozilla/5.0 (herlink test)'})
})

test('-o sets the outDir override', async () => {
  const result = await parseArgs(['-o', '/tmp/vids', 'https://example.com/v'])
  assert.equal(result.error, undefined)
  assert.equal(result.outDir, '/tmp/vids')
})

test('--cookies stores its path and --file appends valid urls after positionals (REQ-016)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-args-'))
  try {
    const cookiesPath = path.join(dir, 'cookies.txt')
    fs.writeFileSync(cookiesPath, '# Netscape HTTP Cookie File\n')
    const filePath = path.join(dir, 'urls.txt')
    fs.writeFileSync(filePath, 'https://b.example/v\n\njunk line\nhttps://c.example/v\n')
    const result = await parseArgs(['--cookies', cookiesPath, '--file', filePath, 'https://a.example/v'])
    assert.equal(result.error, undefined)
    assert.equal(result.cookies, cookiesPath)
    assert.equal(result.file, filePath)
    assert.deepEqual(result.urls, ['https://a.example/v', 'https://b.example/v', 'https://c.example/v'])
  } finally {
    fs.rmSync(dir, {recursive: true, force: true})
  }
})

test('--file with a missing path fails with a clear file error (REQ-016)', async () => {
  const result = await parseArgs(['--file', './missing-urls.txt', 'https://example.com/v'])
  assert.match(result.error ?? '', /missing-urls\.txt/)
  assert.match(result.error ?? '', /no existe o no es legible/)
})

test('--file yielding zero valid urls fails before any download (REQ-016)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-args-'))
  try {
    const filePath = path.join(dir, 'junk.txt')
    fs.writeFileSync(filePath, 'not a url\n\n@@@\n')
    const result = await parseArgs(['--file', filePath])
    assert.match(result.error ?? '', /no contiene urls válidas/)
    assert.deepEqual(result.urls, [])
  } finally {
    fs.rmSync(dir, {recursive: true, force: true})
  }
})

test('--file trims whitespace-padded urls and never splits a line into pieces (threat matrix)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-args-'))
  try {
    const filePath = path.join(dir, 'urls.txt')
    fs.writeFileSync(filePath, '  https://example.com/v  \nhttps://example.com/a b\n')
    const result = await parseArgs(['--file', filePath])
    assert.equal(result.error, undefined)
    // the space-y line stays ONE element (never split into 'a' and 'b')
    assert.deepEqual(result.urls, ['https://example.com/v', 'https://example.com/a b'])
  } finally {
    fs.rmSync(dir, {recursive: true, force: true})
  }
})

test('--best accepts urls from --file (REQ-002)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-args-'))
  try {
    const filePath = path.join(dir, 'urls.txt')
    fs.writeFileSync(filePath, 'https://example.com/v\n')
    const result = await parseArgs(['--best', '--file', filePath])
    assert.equal(result.error, undefined)
    assert.deepEqual(result.urls, ['https://example.com/v'])
    assert.equal(result.scriptable, 'best')
  } finally {
    fs.rmSync(dir, {recursive: true, force: true})
  }
})

test('--cookies with a missing file fails with a clear file error (REQ-008)', async () => {
  const result = await parseArgs(['--cookies', './missing-cookies.txt', 'https://example.com/v'])
  assert.match(result.error ?? '', /missing-cookies\.txt/)
  assert.match(result.error ?? '', /no existe o no es legible/)
})

test('--subs with a lang list consumes the next token', async () => {
  const result = await parseArgs(['--subs', 'es,en', 'https://example.com/v'])
  assert.equal(result.error, undefined)
  assert.equal(result.subs, 'es,en')
  assert.deepEqual(result.urls, ['https://example.com/v'])
})

test('--subs followed by a url keeps all langs and the url positional', async () => {
  const result = await parseArgs(['--subs', 'https://example.com/v'])
  assert.equal(result.error, undefined)
  assert.equal(result.subs, '')
  assert.deepEqual(result.urls, ['https://example.com/v'])
})

test('--subs followed by a flag keeps all langs', async () => {
  const result = await parseArgs(['--subs', '--best', 'https://example.com/v'])
  assert.equal(result.error, undefined)
  assert.equal(result.subs, '')
  assert.equal(result.scriptable, 'best')
})

test('--subs=langs equals form', async () => {
  const result = await parseArgs(['--subs=es,en', 'https://example.com/v'])
  assert.equal(result.error, undefined)
  assert.equal(result.subs, 'es,en')
})

test('--no-embed-metadata wins over --embed-metadata in either order', async () => {
  assert.equal((await parseArgs(['--embed-metadata', '--no-embed-metadata', 'https://example.com/v'])).embedMetadata, false)
  assert.equal((await parseArgs(['--no-embed-metadata', '--embed-metadata', 'https://example.com/v'])).embedMetadata, false)
  assert.equal((await parseArgs(['--embed-metadata', 'https://example.com/v'])).embedMetadata, true)
  // default on since the embed change; --no-embed-metadata is the escape
  assert.equal((await parseArgs(['https://example.com/v'])).embedMetadata, true)
})

test('--continue sets resume and --no-update sets noUpdate', async () => {
  const result = await parseArgs(['--continue', '--no-update', 'https://example.com/v'])
  assert.equal(result.error, undefined)
  assert.equal(result.resume, true)
  assert.equal(result.noUpdate, true)
})

test('recognizes only the supported theme modes', () => {
  assert.equal(isThemeMode('warm'), true)
  assert.equal(isThemeMode('auto'), true, 'the legacy name still parses')
  assert.equal(isThemeMode('light'), true)
  assert.equal(isThemeMode('dark'), true)
  assert.equal(isThemeMode('sepia'), false)
})

test('warm, light and dark are three distinct palettes', () => {
  assert.equal(themeFor('warm').mode, 'warm')
  assert.equal(themeFor('warm').background, '#0a0a0c')
  assert.equal(themeFor('warm').primary, '#e8e5df')

  assert.equal(themeFor('light').background, '#f5f3ef')
  assert.equal(themeFor('light').primary, '#1a1a1e')
  assert.equal(themeFor('dark').background, '#000000')
  assert.equal(themeFor('dark').primary, '#e8e8e8')
})

test('the warm palette keeps its muted grey-black', () => {
  const rgb = (hex: string) => [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16))
  const [wr, wg, wb] = rgb(themeFor('warm').background) as [number, number, number]
  const [, dg] = rgb(themeFor('dark').background) as [number, number, number]
  // #0a0a0c is the palette this app has always shipped: a soft, desaturated
  // black. This guards the mistake of "warming it up" into a brown tint —
  // the channels stay within a couple of levels of each other.
  assert.equal(themeFor('warm').background, '#0a0a0c')
  assert.equal(themeFor('warm').primary, '#e8e5df')
  assert.ok(Math.max(wr, wg, wb) - Math.min(wr, wg, wb) <= 4, 'a grey-black, not a tinted one')
  assert.ok(wg > dg, 'above pure black, so it still reads as a surface')
})

test('the legacy theme name normalizes instead of surviving', () => {
  assert.equal(normalizeThemeMode('auto'), 'warm')
  assert.equal(normalizeThemeMode('warm'), 'warm')
  assert.equal(normalizeThemeMode('sepia'), undefined)
})

test('--theme auto still parses, and lands on warm', async () => {
  const result = await parseArgs(['--theme', 'auto', 'https://a.example/v'])
  assert.equal(result.error, undefined)
  assert.equal(result.themeMode, 'warm')
})
test('--retries and --fragment-retries parse with defaults and custom values', async () => {
  const defaults = await parseArgs(['https://example.com/v'])
  assert.equal(defaults.retries, 10)
  assert.equal(defaults.fragmentRetries, 10)
  assert.equal(defaults.retrySleep, '1')
  assert.equal(defaults.socketTimeout, 30)
  const custom = await parseArgs(['--retries', '5', '--fragment-retries', '7', 'https://example.com/v'])
  assert.equal(custom.error, undefined)
  assert.equal(custom.retries, 5)
  assert.equal(custom.fragmentRetries, 7)
  const equals = await parseArgs(['--retries=15', '--fragment-retries=20', 'https://example.com/v'])
  assert.equal(equals.retries, 15)
  assert.equal(equals.fragmentRetries, 20)
})

test('--retries validates non-negative integers', async () => {
  assert.match((await parseArgs(['--retries', 'abc', 'https://example.com/v'])).error ?? '', /entero no negativo/)
  assert.match((await parseArgs(['--retries', '-1', 'https://example.com/v'])).error ?? '', /entero no negativo/)
  assert.match((await parseArgs(['--retries'])).error ?? '', /necesita un valor/)
  assert.match((await parseArgs(['--retries=', 'https://example.com/v'])).error ?? '', /necesita un valor/)
  assert.match((await parseArgs(['--socket-timeout', 'x', 'https://example.com/v'])).error ?? '', /entero no negativo/)
})

test('--impersonate bare means any target, a word means that client (8.6)', async () => {
  assert.equal((await parseArgs(['--impersonate', 'https://example.com/v'])).impersonate, '', 'bare before the url impersonates any')
  assert.equal((await parseArgs(['--impersonate', 'chrome', 'https://example.com/v'])).impersonate, 'chrome')
  assert.equal((await parseArgs(['--impersonate=chrome-136:windows', 'https://example.com/v'])).impersonate, 'chrome-136:windows')
  assert.equal((await parseArgs(['--impersonate=', 'https://example.com/v'])).impersonate, '')
  assert.match((await parseArgs(['--impersonate', 'not a client', 'https://example.com/v'])).error ?? '', /not a client|inválido|invalid/)
})

test('--concurrent-fragments parses a thread count and refuses zero (8.11)', async () => {
  assert.equal((await parseArgs(['--concurrent-fragments', '4', 'https://example.com/v'])).concurrentFragments, 4)
  assert.equal((await parseArgs(['--concurrent-fragments=8', 'https://example.com/v'])).concurrentFragments, 8)
  assert.equal((await parseArgs(['https://example.com/v'])).concurrentFragments, undefined)
  assert.match((await parseArgs(['--concurrent-fragments', '0', 'https://example.com/v'])).error ?? '', /1 o más|1 or more/)
  assert.match((await parseArgs(['--concurrent-fragments'])).error ?? '', /valor|value|necesita|needs/)
})

test('--rate-limit parses plain and suffixed speeds, and rejects junk (8.3)', async () => {
  assert.equal((await parseArgs(['--rate-limit', '50K', 'https://example.com/v'])).limitRate, '50K')
  assert.equal((await parseArgs(['--rate-limit=2M', 'https://example.com/v'])).limitRate, '2M')
  assert.equal((await parseArgs(['--rate-limit', '1048576', 'https://example.com/v'])).limitRate, '1048576')
  assert.match((await parseArgs(['--rate-limit'])).error ?? '', /Falta el valor/)
  assert.match((await parseArgs(['--rate-limit', 'fast', 'https://example.com/v'])).error ?? '', /inválido/)
  assert.match((await parseArgs(['--rate-limit', '0', 'https://example.com/v'])).error ?? '', /inválido/)
  assert.match((await parseArgs(['--rate-limit', '-5', 'https://example.com/v'])).error ?? '', /inválido/)
})

test('--playlist-items parses yt-dlp selection grammar and rejects junk (9.2)', async () => {
  assert.equal((await parseArgs(['--playlist-items', '1,3,5-7', 'https://example.com/pl'])).playlistItems, '1,3,5-7')
  assert.equal((await parseArgs(['--playlist-items=2', 'https://example.com/pl'])).playlistItems, '2')
  assert.match((await parseArgs(['--playlist-items'])).error ?? '', /Falta el valor/)
  assert.match((await parseArgs(['--playlist-items', '0', 'https://example.com/pl'])).error ?? '', /inválida/)
  assert.match((await parseArgs(['--playlist-items', '5-3', 'https://example.com/pl'])).error ?? '', /inválida/)
})

test('--retry-sleep parses number and fragment:exp forms', async () => {
  const simple = await parseArgs(['--retry-sleep', '1', 'https://example.com/v'])
  assert.equal(simple.retrySleep, '1')
  const exp = await parseArgs(['--retry-sleep', 'fragment:exp=1:20', 'https://example.com/v'])
  assert.equal(exp.retrySleep, 'fragment:exp=1:20')
  const equals = await parseArgs(['--retry-sleep=fragment:exp=1:20', 'https://example.com/v'])
  assert.equal(equals.retrySleep, 'fragment:exp=1:20')
  assert.match((await parseArgs(['--retry-sleep'])).error ?? '', /necesita un valor/)
})

test('--socket-timeout parses custom value', async () => {
  const r = await parseArgs(['--socket-timeout', '60', 'https://example.com/v'])
  assert.equal(r.socketTimeout, 60)
  const eq = await parseArgs(['--socket-timeout=45', 'https://example.com/v'])
  assert.equal(eq.socketTimeout, 45)
})

test('--download-archive defaults to the platform archive path when flag has no value', async () => {
  const r = await parseArgs(['--download-archive', 'https://example.com/v'])
  assert.equal(r.error, undefined)
  const expected = process.platform === 'win32'
    ? path.join('herlink', 'archive.txt')
    : path.join('.herlink', 'archive.txt')
  assert.ok(r.downloadArchive?.endsWith(expected))
  // with explicit path
  const explicit = await parseArgs(['--download-archive', '/tmp/my-archive.txt', 'https://example.com/v'])
  assert.equal(explicit.downloadArchive, '/tmp/my-archive.txt')
  const equalsForm = await parseArgs(['--download-archive=/tmp/a.txt', 'https://example.com/v'])
  assert.equal(equalsForm.downloadArchive, '/tmp/a.txt')
  // followed by another flag should still default
  const flagNext = await parseArgs(['--download-archive', '--best', 'https://example.com/v'])
  assert.ok(flagNext.downloadArchive?.endsWith('archive.txt'))
  assert.equal(flagNext.scriptable, 'best')
})

test('--break-on-existing sets the flag with a download archive', async () => {
  const r = await parseArgs(['--break-on-existing', '--download-archive', '/tmp/a.txt', 'https://example.com/v'])
  assert.equal(r.breakOnExisting, true)
  assert.equal(r.downloadArchive, '/tmp/a.txt')
  const def = await parseArgs(['https://example.com/v'])
  assert.equal(def.breakOnExisting, false)
})

test('--break-on-existing without --download-archive is rejected (LOW-4)', async () => {
  const r = await parseArgs(['--break-on-existing', 'https://example.com/v'])
  assert.ok(r.error?.includes('requiere --download-archive'))
})


test('--lang en selects English and wins over the default', async () => {
  const parsed = await parseArgs(['--lang', 'en', 'https://example.com/video'])
  assert.equal(parsed.language, 'en')
  assert.equal(getActiveLocale(), 'en')
  setActiveLocale('es')
})

test('--lang=es keeps the output in Spanish', async () => {
  const parsed = await parseArgs(['--lang=es', 'https://example.com/video'])
  assert.equal(parsed.language, 'es')
  assert.equal(getActiveLocale(), 'es')
})

test('--lang only accepts es or en, and says so', async () => {
  const parsed = await parseArgs(['--lang', 'fr', 'https://example.com/video'])
  assert.ok(parsed.error)
  assert.match(parsed.error, /Idioma desconocido “fr”/)
  setActiveLocale('es')
})

test('--lang without a value is a parse error, not a silent default', async () => {
  const parsed = await parseArgs(['--lang'])
  assert.ok(parsed.error)
  assert.match(parsed.error, /--lang/)
  setActiveLocale('es')
})

test('the saved theme is the default, and --theme overrides it for one run', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-home-'))
  const prevHome = process.env.HOME
  const prevApp = process.env.APPDATA
  const prevLocal = process.env.LOCALAPPDATA
  try {
    const dir = process.platform === 'win32'
      ? path.join(home, 'AppData', 'Roaming', 'herlink')
      : path.join(home, '.config', 'herlink')
    fs.mkdirSync(dir, {recursive: true})
    if (process.platform === 'win32') {
      process.env.APPDATA = path.join(home, 'AppData', 'Roaming')
      process.env.LOCALAPPDATA = path.join(home, 'AppData', 'Local')
    }
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({theme: 'dark'}), 'utf8')
    process.env.HOME = home
    const saved = await parseArgs(['https://a.example/v'])
    assert.equal(saved.themeMode, 'dark', 'a chosen theme survives a restart')
    const flag = await parseArgs(['--theme', 'light', 'https://a.example/v'])
    assert.equal(flag.themeMode, 'light', '--theme wins for the run without being saved')
  } finally {
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
    if (prevApp === undefined) delete process.env.APPDATA
    else process.env.APPDATA = prevApp
    if (prevLocal === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = prevLocal
    fs.rmSync(home, {recursive: true, force: true})
  }
})

test('--wifi-only / --no-wifi-only resolve over the saved config (2.6)', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-home-'))
  const prevHome = process.env.HOME
  const prevApp = process.env.APPDATA
  const prevLocal = process.env.LOCALAPPDATA
  try {
    const dir = process.platform === 'win32'
      ? path.join(home, 'AppData', 'Roaming', 'herlink')
      : path.join(home, '.config', 'herlink')
    fs.mkdirSync(dir, {recursive: true})
    if (process.platform === 'win32') {
      process.env.APPDATA = path.join(home, 'AppData', 'Roaming')
      process.env.LOCALAPPDATA = path.join(home, 'AppData', 'Local')
    }
    process.env.HOME = home

    // nothing saved, no flag: the gate stays off by default
    const bare = await parseArgs(['https://a.example/v'])
    assert.equal(bare.wifiOnly, undefined)

    const on = await parseArgs(['--wifi-only', 'https://a.example/v'])
    assert.equal(on.wifiOnly, true)
    const off = await parseArgs(['--no-wifi-only', 'https://a.example/v'])
    assert.equal(off.wifiOnly, false)

    // the saved preference is the default; the flag wins for one run
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({wifiOnly: true}), 'utf8')
    const saved = await parseArgs(['https://a.example/v'])
    assert.equal(saved.wifiOnly, true, 'a chosen wifi-only survives a restart')
    const overridden = await parseArgs(['--no-wifi-only', 'https://a.example/v'])
    assert.equal(overridden.wifiOnly, false, '--no-wifi-only wins for the run without being saved')
  } finally {
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
    if (prevApp === undefined) delete process.env.APPDATA
    else process.env.APPDATA = prevApp
    if (prevLocal === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = prevLocal
    fs.rmSync(home, {recursive: true, force: true})
  }
})

test('search mode joins positionals into a query and never treats them as urls (3.1)', async () => {
  const parsed = await parseArgs(['gatos', 'en', 'piano'], {search: true})
  assert.equal(parsed.error, undefined)
  assert.equal(parsed.searchQuery, 'gatos en piano')
  assert.deepEqual(parsed.urls, [])
})

test('search --limit parses both forms and validates 1..50 (3.1)', async () => {
  const spaced = await parseArgs(['piano', '--limit', '5'], {search: true})
  assert.equal(spaced.error, undefined)
  assert.equal(spaced.searchLimit, 5)

  const equals = await parseArgs(['--limit=3', 'piano'], {search: true})
  assert.equal(equals.error, undefined)
  assert.equal(equals.searchLimit, 3)

  assert.match((await parseArgs(['piano', '--limit', '0'], {search: true})).error ?? '', /entre 1 y 50/)
  assert.match((await parseArgs(['piano', '--limit', '51'], {search: true})).error ?? '', /entre 1 y 50/)
  assert.match((await parseArgs(['piano', '--limit'], {search: true})).error ?? '', /necesita un valor/)
})

test('search with no query fails before any work, and --limit stays unknown outside search (3.1)', async () => {
  const empty = await parseArgs(['   '], {search: true})
  assert.match(empty.error ?? '', /búsqueda necesita un texto/)
  assert.match((await parseArgs(['https://a.example/v', '--limit', '5'])).error ?? '', /Opción desconocida/)
})

test('--title and --author become --parse-metadata args in the extra args (6.3)', async () => {
  const parsed = await parseArgs([
    '--title',
    'My cut: 100% clean',
    '--author=Studio A',
    'https://a.example/v',
  ])
  assert.equal(parsed.error, undefined)
  assert.deepEqual(parsed.extraArgs, [
    '--parse-metadata',
    ' My cut\\: 100%% clean: %(title)s',
    '--parse-metadata',
    ' My cut\\: 100%% clean: %(meta_title)s',
    '--parse-metadata',
    ' Studio A: %(meta_artist)s',
  ])
})

test('metadata flags reject missing, flag-like, empty and newline values (6.3)', async () => {
  assert.match((await parseArgs(['--title', '--best', 'https://a.example/v'])).error ?? '', /necesita un valor/)
  assert.match((await parseArgs(['--title'])).error ?? '', /necesita un valor/)
  assert.match((await parseArgs(['--title=', 'https://a.example/v'])).error ?? '', /necesita un valor/)
  assert.match((await parseArgs(['--title', '   ', 'https://a.example/v'])).error ?? '', /necesita un valor/)
  assert.match((await parseArgs(['--author', 'a\nb', 'https://a.example/v'])).error ?? '', /saltos de línea/)
  assert.match((await parseArgs(['--author=a\0b', 'https://a.example/v'])).error ?? '', /saltos de línea/)
  // Equals form allows a leading dash, unlike the spaced form.
  const dashed = await parseArgs(['--title=-draft', 'https://a.example/v'])
  assert.equal(dashed.error, undefined)
  assert.deepEqual(dashed.extraArgs.slice(0, 2), ['--parse-metadata', ' -draft: %(title)s'])
})
