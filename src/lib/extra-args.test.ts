import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {loadTemplates, resolveExtraArgs, templatesFilePath, validateExtraArg} from './extra-args.js'

const withHome = (files: Record<string, string>) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-home-'))
  const prev = process.env.HOME
  process.env.HOME = home
  const dir = path.join(home, '.config', 'herlink')
  fs.mkdirSync(dir, {recursive: true})
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content)
  }
  return {
    home,
    restore: () => {
      if (prev === undefined) delete process.env.HOME
      else process.env.HOME = prev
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
    assert.equal(templatesFilePath().endsWith(path.join('.config', 'herlink', 'templates.json')), true)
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
    ['--no-quiet', /salida humana/],
  ] as const) {
    const result = validateExtraArg(flag)
    assert.ok('error' in result, `${flag} must be refused`)
    assert.match((result as {error: string}).error, reason, `${flag} must explain itself`)
  }
  // the value form of a refused flag is refused too — the check splits on '='
  const equals = validateExtraArg('--output=/tmp/x')
  assert.ok('error' in equals, 'an =value form must be caught as well')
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
