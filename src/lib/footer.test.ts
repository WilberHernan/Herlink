import assert from 'node:assert/strict'
import test from 'node:test'
import {footerHints} from './footer.js'

const keys = (rows: Array<[string, string]>) => rows.map(([key]) => key)
const labels = (rows: Array<[string, string]>) => rows.map(([, label]) => label)
const labelOf = (rows: Array<[string, string]>, key: string) => rows.find(([k]) => k === key)?.[1]

test('a single link is never cancelled with the batch word', () => {
  // the complaint this answers: while one link was being resolved the footer
  // said "cancelar todo", which promises a batch that does not exist
  const one = footerHints({screen: 'downloads', locale: 'es', runItems: 1})
  assert.equal(labelOf(one, 'esc'), 'cancelar')
  assert.equal(labels(one).includes('cancelar todo'), false)

  // still one item, but the resolver does not know the count: plain cancel
  const unknown = footerHints({screen: 'downloads', locale: 'es'})
  assert.equal(labelOf(unknown, 'esc'), 'cancelar')
})

test('a real batch does say "cancel all"', () => {
  const batch = footerHints({screen: 'downloads', locale: 'es', runItems: 3})
  assert.equal(labelOf(batch, 'esc'), 'cancelar todo')
  assert.equal(labelOf(footerHints({screen: 'downloads', locale: 'en', runItems: 2}), 'esc'), 'cancel all')
})

test('while the probe runs, ↵ says wait instead of promising a return', () => {
  const probing = footerHints({screen: 'downloads', locale: 'es', activeProbe: true, runItems: 1})
  assert.equal(labelOf(probing, '↵'), 'espere…')
  // and the way out is still on screen
  assert.equal(labelOf(probing, 'esc'), 'cancelar')
})

test('no screen advertises the same action twice', () => {
  // done used to carry "↵ volver" and "esc volver": two rows, one label, no
  // information. Esc still works there; it simply is not announced twice.
  for (const screen of ['input', 'picker', 'downloads', 'done', 'history', 'files'] as const) {
    const rows = footerHints({screen, locale: 'es', listRows: 8, rowCount: 8})
    const seen = labels(rows)
    assert.equal(new Set(seen).size, seen.length, `${screen} repeats a label: ${JSON.stringify(rows)}`)
    assert.equal(new Set(keys(rows)).size, keys(rows).length, `${screen} repeats a key: ${JSON.stringify(rows)}`)
    for (const [key, label] of rows) {
      assert.ok(key && label, `${screen} has an empty row: ${JSON.stringify(rows)}`)
    }
  }
})

test('the files screen never advertises ↵: there is nothing to open', () => {
  // ↵ on files has no handler (no onSelect), so a "↵" row would be a promise
  // the screen cannot keep
  const rows = footerHints({screen: 'files', locale: 'es', listRows: 8, rowCount: 40})
  assert.equal(keys(rows).includes('↵'), false, JSON.stringify(rows))
})

test('the arrows appear only when the list is longer than the window', () => {
  const short = footerHints({screen: 'history', locale: 'es', listRows: 8, rowCount: 3})
  assert.equal(keys(short).includes('↑↓'), false, 'nothing to move in three rows')
  const long = footerHints({screen: 'history', locale: 'es', listRows: 8, rowCount: 20})
  assert.equal(labelOf(long, '↑↓'), 'mover')
  assert.equal(labelOf(long, '↵'), 'usar', 'the recall action stays')

  const files = footerHints({screen: 'files', locale: 'es', listRows: 8, rowCount: 3})
  assert.equal(keys(files).includes('↑↓'), false)
})

test('esc on the input appears only while a run can be cancelled', () => {
  const idle = footerHints({screen: 'input', locale: 'es', historyCount: 0})
  assert.equal(keys(idle).includes('esc'), false, 'with nothing running esc does nothing here')

  const one = footerHints({screen: 'input', locale: 'es', runActive: true, runItems: 1})
  assert.equal(labelOf(one, 'esc'), 'cancelar')
  const many = footerHints({screen: 'input', locale: 'es', runActive: true, runItems: 4})
  assert.equal(labelOf(many, 'esc'), 'cancelar todo')
})

test('recall is announced only when there is history to recall', () => {
  const none = footerHints({screen: 'input', locale: 'es', historyCount: 0})
  assert.equal(keys(none).includes('↑'), false)
  const some = footerHints({screen: 'input', locale: 'es', historyCount: 2})
  assert.equal(labelOf(some, '↑'), 'historial')
  // the primary action stays first, quit stays last
  assert.equal(some[0]?.[0], '↵')
  assert.equal(some.at(-1)?.[0], '^c')
})

test('the palette describes itself and nothing else', () => {
  // recall and run-cancel cannot be reached while the palette is open, so the
  // footer must not claim them
  const list = footerHints({screen: 'input', locale: 'es', palette: 'list', runActive: true, historyCount: 5})
  assert.deepEqual(keys(list), ['↑↓', '↵', 'esc'])
  assert.deepEqual(labels(list), ['elegir', 'abrir', 'cerrar'])

  const menu = footerHints({screen: 'input', locale: 'es', palette: 'menu'})
  assert.deepEqual(labels(menu), ['mover', 'elegir', 'volver'])
  assert.equal(keys(menu).includes('^c'), false, 'quitting is not a palette action')
})

test('files offers the one-file delete, and only when there is a file', () => {
  const withFiles = footerHints({screen: 'files', locale: 'es', listRows: 8, rowCount: 3})
  assert.equal(labelOf(withFiles, 'd'), 'borrar')
  // it is a per-row action: Enter confirms, so ↵ is never advertised as a
  // generic "open" — the screen has nothing to open
  assert.equal(withFiles.some(([key]) => key === '↵'), false)
  // and there is no batch delete anywhere, by design
  assert.equal(withFiles.some(([, label]) => label.includes('todo')), false)

  const empty = footerHints({screen: 'files', locale: 'es', listRows: 8, rowCount: 0})
  assert.equal(keys(empty).includes('d'), false, 'nothing to delete, nothing to promise')
})


test('about: the repo key is always there, the arrows only when the doc scrolls', () => {
  const fits = footerHints({screen: 'about', locale: 'es', listRows: 20, rowCount: 12})
  assert.deepEqual(keys(fits), ['o', 'esc', '^c'])
  assert.equal(labelOf(fits, 'o'), 'repositorio')

  const scrolls = footerHints({screen: 'about', locale: 'es', listRows: 8, rowCount: 40})
  assert.deepEqual(keys(scrolls), ['o', '↑↓', 'esc', '^c'], 'the action leads; scrolling follows when it is real')
  assert.equal(labelOf(scrolls, '↑↓'), 'mover')

  const english = footerHints({screen: 'about', locale: 'en', listRows: 8, rowCount: 40})
  assert.equal(labelOf(english, 'o'), 'repository')
})

test('no screen promises an action it does not have: keys are unique per screen', () => {
  for (const screen of ['input', 'picker', 'downloads', 'done', 'history', 'files', 'about'] as const) {
    const rows = footerHints({screen, locale: 'es', listRows: 5, rowCount: 9, runItems: 2, activeProbe: true, historyCount: 3, runActive: true})
    const seen = new Set(rows.map(([key]) => key))
    assert.equal(seen.size, rows.length, `duplicate key on ${screen}: ${JSON.stringify(rows)}`)
  }
})
