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

test('at phone width the convenience row goes before ^c keeps its hint', () => {
  // the input footer at 40 columns: buscar is the convenience row, salir is
  // the exit every other screen also offers — the exit hint stays visible
  const items: Array<[string, string]> = [
    ['↵', 'descargar'],
    ['^g', 'buscar'],
    ['↑', 'historial'],
    ['^c', 'salir'],
  ]
  const fitted = fitShortcuts(items, 40)
  assert.deepEqual(fitted, [
    ['↵', 'descargar'],
    ['↑', 'historial'],
    ['^c', 'salir'],
  ])
  assert.ok(shortcutsWidth(fitted) <= 40)
})

test('a protected navigation row survives the convenience cut (search ↑↓)', () => {
  // Search orders ↵ first to match the contextual wording, but browsing the
  // matches with ↑↓ is core, not convenience: without protection the narrow
  // footer dropped it before ^c. Protection makes ^c give way instead.
  const items: Array<[string, string]> = [
    ['↵', 'elige'],
    ['↑↓', 'navega'],
    ['esc', 'volver'],
    ['^c', 'salir'],
    ['?', 'atajos'],
  ]
  assert.deepEqual(fitShortcuts(items, 42), [
    ['↵', 'elige'],
    ['esc', 'volver'],
    ['^c', 'salir'],
  ])
  assert.deepEqual(fitShortcuts(items, 42, 0, ['↑↓']), [
    ['↵', 'elige'],
    ['↑↓', 'navega'],
    ['esc', 'volver'],
  ])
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

test('the ? help row drops before any real action (9.6)', () => {
  // at phone width the input footer must keep its contract keys; help points
  // at a document, so it is the first row the fit may sacrifice
  const items: Array<[string, string]> = [
    ['↵', 'descargar'],
    ['^g', 'buscar'],
    ['^c', 'salir'],
    ['?', 'atajos'],
  ]
  assert.deepEqual(fitShortcuts(items, 40), [
    ['↵', 'descargar'],
    ['^g', 'buscar'],
    ['^c', 'salir'],
  ])
})
