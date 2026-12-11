import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {setActiveLocale} from './i18n.js'
import {
  loadTemplates,
  resolveExtraArgs,
  templatesFilePath,
  validateExtraArg,
  validateTemplateArgs,
} from './extra-args.js'

const withHome = (files: Record<string, string>) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-home-'))
  const prevHome = process.env.HOME
  const prevApp = process.env.APPDATA
  const prevLocal = process.env.LOCALAPPDATA
  process.env.HOME = home
  if (process.platform === 'win32') {
    process.env.APPDATA = path.join(home, 'AppData', 'Roaming')
    process.env.LOCALAPPDATA = path.join(home, 'AppData', 'Local')
  }
  const dir = process.platform === 'win32'
    ? path.join(process.env.APPDATA!, 'herlink')
    : path.join(home, '.config', 'herlink')
  fs.mkdirSync(dir, {recursive: true})
  for (const [name, content] of Object.entries(files)) {
    const target = name.includes('/') || name.includes('\\') ? path.join(home, name) : path.join(dir, name)
    fs.mkdirSync(path.dirname(target), {recursive: true})
    fs.writeFileSync(target, content)
  }
  return {
    home,
    restore: () => {
      if (prevHome === undefined) delete process.env.HOME
      else process.env.HOME = prevHome
      if (prevApp === undefined) delete process.env.APPDATA
      else process.env.APPDATA = prevApp
      if (prevLocal === undefined) delete process.env.LOCALAPPDATA
      else process.env.LOCALAPPDATA = prevLocal
      fs.rmSync(home, {recursive: true, force: true})
    },
  }
}

test('a missing templates file is not an error, just an empty set (REQ-030)', async () => {
  const h = withHome({})
  try {
    assert.deepEqual(await loadTemplates(), {templates: {}})
  } finally {
    h.restore()
  }
})

test('templates load as an object of string arrays (REQ-030)', async () => {
  const h = withHome({
    'templates.json': JSON.stringify({solo: ['-f', 'bestaudio'], conEspacios: ['--user-agent', 'Mozilla 5.0']}),
  })
  try {
    const loaded = await loadTemplates()
    assert.ok(!('error' in loaded))
    assert.deepEqual(loaded.templates.solo, ['-f', 'bestaudio'])
    // a value with a space stays ONE element: no shell splitting anywhere
    assert.deepEqual(loaded.templates.conEspacios, ['--user-agent', 'Mozilla 5.0'])
    const tail = process.platform === 'win32'
      ? path.join('herlink', 'templates.json')
      : path.join('.config', 'herlink', 'templates.json')
    assert.equal(templatesFilePath().endsWith(tail), true)
  } finally {
    h.restore()
  }
})

test('malformed templates are an error, never a silent no-op (REQ-030)', async () => {
  const broken = withHome({'templates.json': '{no es json'})
  try {
    const loaded = await loadTemplates()
    assert.ok('error' in loaded, 'broken JSON must surface')
    assert.match((loaded as {error: string}).error, /no es JSON válido/)
  } finally {
    broken.restore()
  }

  const wrongShape = withHome({'templates.json': JSON.stringify({solo: 'no soy una lista'})})
  try {
    const loaded = await loadTemplates()
    assert.ok('error' in loaded, 'a non-list value must surface')
    assert.match((loaded as {error: string}).error, /lista de textos/)
  } finally {
    wrongShape.restore()
  }

  const array = withHome({'templates.json': JSON.stringify(['a', 'b'])})
  try {
    const loaded = await loadTemplates()
    assert.ok('error' in loaded, 'a top-level array must surface')
  } finally {
    array.restore()
  }
})

test('--arg needs a dash, because a bare token would become a second url (REQ-030)', () => {
  assert.deepEqual(validateExtraArg('--user-agent'), {value: '--user-agent'})
  assert.deepEqual(validateExtraArg('--extractor-args=youtube:player_client=web_safari'), {
    value: '--extractor-args=youtube:player_client=web_safari',
  })
  const bare = validateExtraArg('Mozilla/5.0')
  assert.ok('error' in bare, 'a bare token must be refused')
  assert.match((bare as {error: string}).error, /otra url/)
  const empty = validateExtraArg('')
  assert.ok('error' in empty)
})

test('--arg refuses the options that would break herlink (REQ-030)', () => {
  for (const [flag, reason] of [
    ['-o', /carpeta de destino/],
    ['--output', /carpeta de destino/],
    ['-i', /sponsorblock-remove/],
    ['--ignore-errors', /señal de error/],
    ['--abort-on-error', /playlist/],
    ['--no-abort-on-error', /ya lo define/],
    ['--playlist-start', /ventana de entradas/],
    ['--print', /after_move/],
    ['--progress-template', /template de progreso/],
    ['--no-quiet', /salida legible/],
  ] as const) {
    const result = validateExtraArg(flag)
    assert.ok('error' in result, `${flag} must be refused`)
    assert.match((result as {error: string}).error, reason, `${flag} must explain itself`)
  }
  // the value form of a refused flag is refused too — the check splits on '='
  const equals = validateExtraArg('--output=/tmp/x')
  assert.ok('error' in equals, 'an =value form must be caught as well')
})

test('P1: the options that bypass a blocklist rule are themselves blocked', () => {
  // Each of these was ACCEPTED when the audit ran, and each one undoes a rule
  // that is enforced elsewhere. The blocklist is only as good as its coverage,
  // so this test is the tripwire.
  for (const [flag, reason] of [
    ['-P', /carpeta de destino/],
    ['--paths', /carpeta de destino/],
    ['--paths=/tmp/otro', /carpeta de destino/],
    ['--output-template=/x', /-o/],
    ['--config-location=/tmp/cfg', /cualquier opción/],
    ['--config-locations=/tmp/cfg', /cualquier opción/],
  ] as const) {
    const result = validateExtraArg(flag)
    assert.ok('error' in result, `${flag} must be blocked`)
    assert.match((result as {error: string}).error, reason, `${flag} must say why`)
  }
})

test('P1: user intent stays allowed — retries, cookies and archive are not blocked', () => {
  for (const flag of [
    '--retries',
    '--retries=0',
    '--fragment-retries=3',
    '--continue',
    '--no-continue',
    '--socket-timeout=10',
    '--cookies=/ruta/cookies.txt',
    '--cookies-from-browser=firefox',
    '--download-archive=/ruta/archive.txt',
    '--user-agent=Mozilla/5.0',
    '--extractor-args=youtube:player_client=web_safari',
    '--write-subs',
    '--embed-subs',
  ]) {
    const result = validateExtraArg(flag)
    assert.ok(!('error' in result), `${flag} is user intent and must stay allowed`)
  }
})

test('P1: a template is held to the same blocklist as --arg (REQ-030)', () => {
  // bare values are the normal shape of a template and stay legal
  const ok = validateTemplateArgs('solo', ['-f', 'bestaudio', '--extract-audio'])
  assert.ok(!('error' in ok), 'a normal template must pass')
  assert.deepEqual((ok as {args: string[]}).args, ['-f', 'bestaudio', '--extract-audio'])

  for (const [flag, reason] of [
    ['--paths=/otro', /carpeta de destino/],
    ['-o', /carpeta de destino/],
    ['--output-template', /-o/],
    ['--config-locations=/x', /cualquier opción/],
  ] as const) {
    const result = validateTemplateArgs('malo', ['-f', 'bestaudio', flag])
    assert.ok('error' in result, `a template using ${flag} must be blocked`)
    // the error names the template, so the user knows which file to edit
    assert.match((result as {error: string}).error, /malo/)
    assert.match((result as {error: string}).error, reason)
  }
})

test('security: dangerous yt-dlp hooks/files are blocked in --arg and templates', () => {
  for (const flag of [
    '--exec=echo pwned',
    '--exec-before-download=touch /tmp/pwned',
    '--exec-after-move=id',
    '--batch-file=/etc/passwd',
    '-a=/tmp/urls.txt',
    '--load-info-json=/tmp/info.json',
    '--print-to-file=%(id)s /tmp/out.txt',
    '--netrc',
    '--netrc-location=/tmp/.netrc',
    '--netrc-cmd=cat /etc/passwd',
    '--plugin-dirs=/tmp/plugins',
    '--ffmpeg-location=/tmp/evil-bin',
  ]) {
    const result = validateExtraArg(flag)
    assert.ok('error' in result, `${flag} must be blocked`)
    const template = validateTemplateArgs('danger', [flag])
    assert.ok('error' in template, `${flag} must be blocked in templates`)
  }
})

test('REQ-032: --arg cannot override the downloader herlink owns', () => {
  // an override would skip the availability check AND the "no live progress"
  // notice — the user would get neither the install hint nor the warning
  for (const [flag, reason] of [
    ['--downloader=ffmpeg', /herlink elige el descargador/],
    ['--external-downloader=curl', /herlink elige el descargador/],
    ['--downloader-args=-x4', /--aria2c/],
    ['--external-downloader-args=-x4', /--aria2c/],
  ] as const) {
    const result = validateExtraArg(flag)
    assert.ok('error' in result, `${flag} must be blocked`)
    assert.match((result as {error: string}).error, reason)
  }
  // and a template cannot either
  const viaTemplate = validateTemplateArgs('malo', ['--downloader=aria2c'])
  assert.ok('error' in viaTemplate)
})

test('the template resolves first and --arg after, so a later --arg wins (REQ-030)', () => {
  assert.deepEqual(resolveExtraArgs(['-f', 'bestaudio'], ['--user-agent', 'X']), [
    '-f',
    'bestaudio',
    '--user-agent',
    'X',
  ])
  assert.deepEqual(resolveExtraArgs(undefined, ['-k', '1M']), ['-k', '1M'])
  assert.deepEqual(resolveExtraArgs(['-f', 'bestaudio'], undefined), ['-f', 'bestaudio'])
  assert.deepEqual(resolveExtraArgs(undefined, undefined), [])
})

test('blocked flags explain themselves in the active locale', () => {
  setActiveLocale('en')
  try {
    const result = validateExtraArg('-o')
    assert.ok('error' in result)
    assert.match(result.error, /already sets the destination folder/)
    assert.doesNotMatch(result.error, /herlink ya define/)

    const template = validateTemplateArgs('mine', ['--paths', '/tmp'])
    assert.ok('error' in template)
    assert.match(template.error, /template "mine" uses "--paths"/)
  } finally {
    setActiveLocale('es')
  }
})
