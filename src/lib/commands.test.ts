import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clampCommandIndex,
  COMMANDS,
  commands,
  isCommandQuery,
  matchCommands,
  nextCommandIndex,
} from './commands.js'

test('isCommandQuery: a lone slash and a slash word are commands', () => {
  assert.equal(isCommandQuery('/'), true)
  assert.equal(isCommandQuery('/h'), true)
  assert.equal(isCommandQuery('/historial'), true)
})

test('isCommandQuery: urls and values with a space are not commands', () => {
  assert.equal(isCommandQuery('https://youtube.com/watch?v=abc'), false, 'a url contains slashes')
  assert.equal(isCommandQuery('/historial de descargas'), false, 'a space ends the command query')
  assert.equal(isCommandQuery(''), false)
})

test('matchCommands: "/" lists every command in registry order', () => {
  assert.deepEqual(
    matchCommands('/').map(command => command.name),
    COMMANDS.map(command => command.name),
  )
})

test('matchCommands: "/h" narrows to historial and "/z" matches nothing', () => {
  assert.deepEqual(
    matchCommands('/h').map(command => command.name),
    ['/historial'],
  )
  assert.deepEqual(matchCommands('/z'), [])
})

test('matchCommands: a substring matches anywhere in the command name or label (settings search)', () => {
  // not a prefix of "/historial", but present inside it
  assert.deepEqual(
    matchCommands('/torial').map(command => command.name),
    ['/historial'],
  )
  // matches inside the visible label too
  assert.deepEqual(
    matchCommands('/curso').map(command => command.name),
    ['/fondo'],
  )
  // English: "ground" lives inside "/background"
  assert.deepEqual(
    matchCommands('/ground', 'en').map(command => command.name),
    ['/background'],
  )
})

test('matchCommands: the prefix match is case-insensitive', () => {
  assert.deepEqual(
    matchCommands('/H').map(command => command.name),
    ['/historial'],
  )
  assert.deepEqual(
    matchCommands('/DESC').map(command => command.name),
    ['/descargas'],
  )
})

test('matchCommands: a non-command value never matches', () => {
  assert.deepEqual(matchCommands('https://example.com/h'), [])
  assert.deepEqual(matchCommands('/historial extra'), [])
})

test('matchCommands: "/t" narrows to the theme command', () => {
  assert.deepEqual(
    matchCommands('/t').map(command => command.name),
    ['/tema'],
  )
  const theme = COMMANDS.find(command => command.name === '/tema')
  assert.ok(theme, 'the registry must include /tema')
  assert.equal(theme.menu, 'theme', 'the theme command opens a chooser in place')
  assert.equal(theme.screen, undefined, 'the theme command runs in place')
})

test('nextCommandIndex: up and down wrap around the list', () => {
  // two matches: 0 → 1 → 0 on ↓, and 0 → 1 on ↑
  assert.equal(nextCommandIndex(0, 1, 2), 1)
  assert.equal(nextCommandIndex(1, 1, 2), 0, '↓ at the end wraps to the first')
  assert.equal(nextCommandIndex(0, -1, 2), 1, '↑ at the start wraps to the last')
  assert.equal(nextCommandIndex(1, -1, 2), 0)
})

test('nextCommandIndex: an empty list has nowhere to move', () => {
  assert.equal(nextCommandIndex(0, 1, 0), 0)
  assert.equal(nextCommandIndex(3, -1, 0), 0)
})

test('nextCommandIndex: a negative current index is guarded', () => {
  // -1 is treated as 0 before the step, never stepped from below zero
  assert.equal(nextCommandIndex(-1, 1, 2), 1)
  assert.equal(nextCommandIndex(-1, -1, 2), 1)
})

test('clampCommandIndex: keeps the index inside the match list', () => {
  assert.equal(clampCommandIndex(0, 2), 0)
  assert.equal(clampCommandIndex(1, 2), 1)
  assert.equal(clampCommandIndex(5, 2), 1)
  assert.equal(clampCommandIndex(-3, 2), 0)
  assert.equal(clampCommandIndex(5, 0), 0, 'an empty list clamps to zero')
})

test('commands(\'en\'): the palette speaks English and keeps Spanish aliases working', () => {
  const english = commands('en')
  assert.deepEqual(english.map(command => command.name), [
    '/history',
    '/downloads',
    '/background',
    '/theme',
    '/language',
    '/update',
    '/about',
  ])
  assert.deepEqual(matchCommands('/t', 'en').map(command => command.name), ['/theme'])
  assert.deepEqual(matchCommands('/l', 'en').map(command => command.name), ['/language'])
  // muscle memory survives the switch: the Spanish token still resolves
  assert.deepEqual(matchCommands('/tema', 'en').map(command => command.name), ['/theme'])
  assert.deepEqual(matchCommands('/idioma', 'en').map(command => command.name), ['/language'])
})

test('commands(\'es\'): /idioma is offered next to the three original commands', () => {
  assert.deepEqual(commands('es').map(command => command.name), [
    '/historial',
    '/descargas',
    '/fondo',
    '/tema',
    '/idioma',
    '/update',
    '/acerca',
  ])
  assert.deepEqual(matchCommands('/i').map(command => command.name), ['/idioma'])
  const language = commands('es').find(command => command.name === '/idioma')
  assert.equal(language?.menu, 'language')
})

test('commands: /fondo opens the background screen and answers to its English alias', () => {
  const background = commands('es').find(command => command.screen === 'background')
  assert.ok(background, 'the background command is registered')
  assert.equal(background.name, '/fondo')
  assert.equal(background.label, 'en curso')
  assert.deepEqual(background.aliases, ['/background'])
  assert.deepEqual(matchCommands('/fondo').map(command => command.name), ['/fondo'])
  // the alias works both ways, like the other translated commands
  assert.deepEqual(matchCommands('/background', 'en').map(command => command.name), ['/background'])
  assert.deepEqual(matchCommands('/fondo', 'en').map(command => command.name), ['/background'])

  const english = commands('en').find(command => command.screen === 'background')
  assert.equal(english?.name, '/background')
  assert.equal(english?.label, 'in progress')
  assert.deepEqual(english?.aliases, ['/fondo'])
})

test('commands: /acerca opens the about screen and answers to its English alias', () => {
  const about = commands('es').find(command => command.screen === 'about')
  assert.ok(about, 'the about command is registered')
  assert.equal(about.name, '/acerca')
  assert.equal(about.label, 'acerca de')
  assert.deepEqual(about.aliases, ['/about'])
  // the palette lists it last: the reference screens come before the credits
  assert.equal(commands('es').at(-1)?.screen, 'about')

  const english = commands('en').find(command => command.screen === 'about')
  assert.equal(english?.name, '/about')
  assert.deepEqual(english?.aliases, ['/acerca'])
})

test('matchCommands: "/acerca" and "/about" both find the same command', () => {
  assert.deepEqual(matchCommands('/acerca').map(command => command.screen), ['about'])
  assert.deepEqual(matchCommands('/ab').map(command => command.screen), ['about'])
})

test('commands: /update is an in-place action with a Spanish alias', () => {
  const update = commands('es').find(command => command.action === 'update')
  assert.ok(update, 'the update command is registered')
  assert.equal(update.name, '/update')
  assert.equal(update.screen, undefined, '/update runs in place')
  assert.equal(update.menu, undefined, '/update opens no chooser')
  assert.deepEqual(update.aliases, ['/actualizar'])
  assert.deepEqual(matchCommands('/u').map(command => command.name), ['/update'])
  assert.deepEqual(matchCommands('/actualizar').map(command => command.name), ['/update'])
  assert.deepEqual(matchCommands('/update', 'en').map(command => command.name), ['/update'])
})
