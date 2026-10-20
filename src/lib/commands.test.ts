import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clampCommandIndex,
  COMMANDS,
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
  assert.equal(theme.action, 'cycle-theme')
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
