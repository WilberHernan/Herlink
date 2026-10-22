import assert from 'node:assert/strict'
import test from 'node:test'
import {fitShortcuts, shortcutsWidth} from './shortcuts.js'

const rows = (widths: number[]): Array<[string, string]> => widths.map(w => ['k'.repeat(1), 'x'.repeat(w - 2)])

test('a footer that fits is left exactly as it is', () => {
  const items: Array<[string, string]> = [
    ['↵', 'descargar'],
    ['^c', 'salir'],
  ]
  assert.deepEqual(fitShortcuts(items, 40), items)
  assert.equal(shortcutsWidth(items), 11 + 5 + 8)
})

test('a wide footer drops ^c first: quitting needs no announcement', () => {
  // the pair that matters while a link resolves is "wait" + "cancel"; ^c is
  // the one binding every terminal user already knows
  const items: Array<[string, string]> = [
    ['↵', 'espere…'],
    ['esc', 'cancelar'],
    ['^c', 'salir'],
  ]
  assert.equal(shortcutsWidth(items), 39, 'the three rows do not fit in 30 columns')
  const fitted = fitShortcuts(items, 30)
  assert.deepEqual(fitted, [
    ['↵', 'espere…'],
    ['esc', 'cancelar'],
  ])
  assert.ok(shortcutsWidth(fitted) <= 30, 'the result must fit on one line')
})

test('then it drops the convenience row, never the first one', () => {
  const items: Array<[string, string]> = [
    ['↵', 'descargar'],
    ['↑', 'historial'],
    ['esc', 'cancelar'],
    ['^c', 'salir'],
  ]
  const fitted = fitShortcuts(items, 34)
  assert.equal(fitted[0]?.[0], '↵', 'the primary action always stays')
  assert.deepEqual(fitted, [
    ['↵', 'descargar'],
    ['esc', 'cancelar'],
  ])
  assert.ok(shortcutsWidth(fitted) <= 34)
})

test('two rows are the floor: no width makes the primary action disappear', () => {
  const items: Array<[string, string]> = [
    ['↵', 'descargar'],
    ['↑', 'historial'],
  ]
  assert.equal(fitShortcuts(items, 5).length, 2)
})

test('without a width the rows pass through untouched', () => {
  const items = rows([12, 12, 12, 12])
  assert.deepEqual(fitShortcuts(items, undefined), items)
})
