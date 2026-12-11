import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {configFilePath, loadConfig} from './config.js'
import {setActiveLocale} from './i18n.js'
import {
  DEFAULT_AUDIO_TEMPLATE,
  DEFAULT_VIDEO_TEMPLATE,
  buildOutputPath,
  templateWarning,
  validateFilenameTemplate,
} from './filename-template.js'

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
    ? path.join(home, 'AppData', 'Roaming', 'herlink')
    : path.join(home, '.config', 'herlink')
  fs.mkdirSync(dir, {recursive: true})
  for (const [name, content] of Object.entries(files)) {
    const target = name.includes('/') || name.includes('\\') ? path.join(home, name) : path.join(dir, name)
    fs.mkdirSync(path.dirname(target), {recursive: true})
    fs.writeFileSync(target, content)
  }
  return {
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

test('a template is a filename: separators, traversal, drive letters and controls are refused (REQ-031)', () => {
  for (const [raw, why] of [
    ['', 'vacío'],
    ['   ', 'vacío'],
    ['sub/carpeta/x', 'separador'],
    ['..\\carpeta', 'separador'],
    ['..', 'traversal'],
    ['../x', 'traversal'],
    ['C:cosas', 'unidad'],
    ['mal\x00nombre', 'control'],
    ['mal\tnombre', 'control'],
  ] as const) {
    const result = validateFilenameTemplate(raw)
    assert.ok('error' in result, `"${raw}" debe ser rechazado (${why})`)
  }
  // and the legitimate shapes pass
  for (const ok of ['%(title)s', '%(title).60s [%(height)sp]', '%(uploader)s - %(title)s', 'v_%(id)s']) {
    assert.ok(!('error' in validateFilenameTemplate(ok)), `"${ok}" debe ser válido`)
  }
})

test('FAT/exFAT filename rules apply to literal template text, not to yt-dlp fields', () => {
  for (const [raw, why] of [
    ['a<b', 'reserved char'],
    ['a>b', 'reserved char'],
    ['a:b', 'reserved char'],
    ['a"b', 'reserved char'],
    ['a|b', 'reserved char'],
    ['a?b', 'reserved char'],
    ['a*b', 'reserved char'],
    ['CON', 'device name'],
    ['nul.txt', 'device name'],
    ['LPT1.mp4', 'device name'],
    ['name.', 'trailing dot'],
  ] as const) {
    const result = validateFilenameTemplate(raw)
    assert.ok('error' in result, `"${raw}" debe ser rechazado (${why})`)
  }
  // format specs live INSIDE %(...) and may legally contain ':' and '.'
  for (const ok of ['%(duration>%H:%M:%S)s - %(title)s', '%(title)s [%(height)sp]', 'v_%(id)s']) {
    assert.ok(!('error' in validateFilenameTemplate(ok)), `"${ok}" debe ser válido`)
  }
})

test('a template longer than 200 chars is refused', () => {
  const result = validateFilenameTemplate('a'.repeat(201))
  assert.ok('error' in result)
})

test('the defaults are unchanged, and a custom pattern replaces only the pattern (REQ-031)', () => {
  // no template at all → byte-identical to what shipped before this feature
  assert.equal(DEFAULT_VIDEO_TEMPLATE, '%(title).60s [%(height)sp]')
  assert.equal(DEFAULT_AUDIO_TEMPLATE, '%(title).60s')
  assert.equal(buildOutputPath('/D', 'video'), path.join('/D', '%(title).60s [%(height)sp].%(ext)s'))
  assert.equal(buildOutputPath('/D', 'audio'), path.join('/D', '%(title).60s.%(ext)s'))
  // a custom pattern keeps herlink's outDir and its extension
  assert.equal(buildOutputPath('/D', 'video', '%(id)s'), path.join('/D', '%(id)s.%(ext)s'))
  assert.equal(buildOutputPath('/D', 'audio', '%(title)s'), path.join('/D', '%(title)s.%(ext)s'))
})

test('a template is warned about, not rejected, when it will not do what the user expects (REQ-031)', () => {
  // no %(height) on a video → the same video at two resolutions collides
  const noHeight = templateWarning('%(title).60s', 'video')
  assert.match(noHeight ?? '', /%\(height\)s/)
  // audio has a single option, so it cannot collide that way
  assert.equal(templateWarning('%(title).60s', 'audio'), undefined)
  // herlink appends the extension
  assert.match(templateWarning('%(title)s.%(ext)s', 'video') ?? '', /dos/)
  // a constant name is almost never intended
  assert.match(templateWarning('video', 'video') ?? '', /mismo nombre/)
  // the shipped default triggers nothing
  assert.equal(templateWarning(DEFAULT_VIDEO_TEMPLATE, 'video'), undefined)
})

test('a missing config file is an empty config, not an error (REQ-031)', async () => {
  const h = withHome({})
  try {
    assert.deepEqual(await loadConfig(), {config: {}})
    const tail = process.platform === 'win32'
      ? path.join('herlink', 'config.json')
      : path.join('.config', 'herlink', 'config.json')
    assert.equal(configFilePath().endsWith(tail), true)
  } finally {
    h.restore()
  }
})

test('config.json is read for filenameTemplate, and malformed content surfaces (REQ-031)', async () => {
  const good = withHome(process.platform === 'win32'
    ? {'AppData/Roaming/herlink/config.json': JSON.stringify({filenameTemplate: '%(id)s'})}
    : {'config.json': JSON.stringify({filenameTemplate: '%(id)s'})})
  try {
    const loaded = await loadConfig()
    assert.ok(!('error' in loaded))
    assert.deepEqual((loaded as {config: {filenameTemplate: string}}).config, {filenameTemplate: '%(id)s'})
  } finally {
    good.restore()
  }

  for (const [content, why] of [
    ['{roto', 'JSON inválido'],
    ['["no","objeto"]', 'un objeto'],
    [JSON.stringify({filenameTemplate: 42}), 'debe ser un texto'],
  ] as const) {
    const h = withHome({'config.json': content})
    try {
      const loaded = await loadConfig()
      assert.ok('error' in loaded, `${why} debe surfear`)
    } finally {
      h.restore()
    }
  }
})

test('invalid templates are rejected in the active locale', () => {
  setActiveLocale('en')
  try {
    const empty = validateFilenameTemplate('   ')
    assert.ok('error' in empty)
    assert.match(empty.error, /cannot be empty/)
    const slash = validateFilenameTemplate('a/b')
    assert.ok('error' in slash)
    assert.match(slash.error, /cannot contain "\/"/)
    assert.match(templateWarning('nothing', 'video')!, /no yt-dlp field/)
  } finally {
    setActiveLocale('es')
  }
})
