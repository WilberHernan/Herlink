import assert from 'node:assert/strict'
import test from 'node:test'
import {footerHints} from './footer.js'

const keys = (rows: Array<[string, string]>) => rows.map(([key]) => key)
const labels = (rows: Array<[string, string]>) => rows.map(([, label]) => label)
const labelOf = (rows: Array<[string, string]>, key: string) => rows.find(([k]) => k === key)?.[1]

test('search owns one hint line: pick, navigate, back, then the global keys', () => {
  // The search results used to carry their own duplicate hint under the rows;
  // the footer is the single source, with the maintainer's chosen wording.
  assert.deepEqual(footerHints({screen: 'search', locale: 'es'}), [
    ['↵', 'elige'],
    ['↑↓', 'navega'],
    ['esc', 'volver'],
    ['^c', 'salir'],
    ['?', 'atajos'],
  ])
  assert.deepEqual(
    footerHints({screen: 'search', locale: 'en'}).map(([key]) => key),
    ['↵', '↑↓', 'esc', '^c', '?'],
  )
  assert.equal(labelOf(footerHints({screen: 'search', locale: 'en'}), '↵'), 'select')
  assert.equal(labelOf(footerHints({screen: 'search', locale: 'en'}), '↑↓'), 'navigate')
})

test('done announces opening only when the run produced files (8.7)', () => {
  const withFiles = footerHints({screen: 'done', locale: 'es', fileCount: 3})
  assert.equal(labelOf(withFiles, 'o'), 'abrir')
  assert.equal(labelOf(footerHints({screen: 'done', locale: 'en', fileCount: 1}), 'o'), 'open')
  assert.equal(labelOf(footerHints({screen: 'done', locale: 'es'}), 'o'), undefined)
  assert.equal(labelOf(footerHints({screen: 'done', locale: 'es', fileCount: 0}), 'o'), undefined)
})

test('done announces scrolling only when files sit below the window (7.2)', () => {
  const overflowing = footerHints({screen: 'done', locale: 'es', rowCount: 40, listRows: 5})
  assert.equal(labelOf(overflowing, '↑↓'), 'mover')
  assert.equal(labelOf(footerHints({screen: 'done', locale: 'en', rowCount: 40, listRows: 5}), '↑↓'), 'move')
  // fits on screen: nothing to announce
  assert.equal(labelOf(footerHints({screen: 'done', locale: 'es', rowCount: 5, listRows: 5}), '↑↓'), undefined)
  assert.equal(labelOf(footerHints({screen: 'done', locale: 'es'}), '↑↓'), undefined)
  // retry and scroll coexist, retry first
  const both = footerHints({screen: 'done', locale: 'es', retryable: true, rowCount: 40, listRows: 5})
  assert.deepEqual(keys(both).slice(0, 2), ['r', '↑↓'])
})

test('done offers retry only when the run left failures', () => {
  const failed = footerHints({screen: 'done', locale: 'es', retryable: true})
  assert.equal(labelOf(failed, 'r'), 'reintentar')
  assert.equal(labelOf(footerHints({screen: 'done', locale: 'es', retryable: false}), 'r'), undefined)
  assert.equal(labelOf(footerHints({screen: 'done', locale: 'en', retryable: true}), 'r'), 'retry')
})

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

test('on the progress screen ↵ says what it does: the run keeps going', () => {
  // once a download exists, leaving hands it to the module and the label says
  // exactly that — queueing five links and going back to work is the case this
  // screen exists for.
  const running = footerHints({screen: 'downloads', locale: 'es', runItems: 1, downloading: true})
  assert.equal(labelOf(running, '↵'), 'continuar')
  assert.equal(labelOf(footerHints({screen: 'downloads', locale: 'en', runItems: 1, downloading: true}), '↵'), 'continue')
  assert.equal(labelOf(running, 'esc'), 'cancelar')
})

test('while nothing downloads yet, ↵ is only the way back', () => {
  // probing/queued/picking: there is no work to send anywhere, so promising
  // "continuar" would be a lie. The key still leaves — stopped is worse —
  // it just says what it actually does.
  const probing = footerHints({screen: 'downloads', locale: 'es', runItems: 1})
  assert.equal(labelOf(probing, '↵'), 'volver')
  assert.equal(labelOf(footerHints({screen: 'downloads', locale: 'en', runItems: 1}), '↵'), 'back')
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

test('home reaches the run in progress with ^f, and never offers to cancel it', () => {
  const idle = footerHints({screen: 'input', locale: 'es', historyCount: 0})
  assert.equal(keys(idle).includes('^f'), false, 'with nothing running there is nothing to see')

  const running = footerHints({screen: 'input', locale: 'es', runActive: true, runItems: 4})
  // the label names the place the key goes to, not a hidden screen
  assert.equal(labelOf(running, '^f'), 'en curso')
  // the old row here was "esc cancelar todo": one reflex keypress on the home
  // screen away from losing the whole run. Cancel lives on the progress screen.
  assert.equal(keys(running).includes('esc'), false)
})

test('recall is announced only when there is history to recall', () => {
  const none = footerHints({screen: 'input', locale: 'es', historyCount: 0})
  assert.equal(keys(none).includes('↑'), false)
  const some = footerHints({screen: 'input', locale: 'es', historyCount: 2})
  assert.equal(labelOf(some, '↑'), 'historial')
  // the primary action stays first, quit stays last
  assert.equal(some[0]?.[0], '↵')
  assert.equal(some.at(-1)?.[0], '?', 'the ? help row advertises last where width allows')
  assert.equal(some.at(-2)?.[0], '↑', 'recall sits between quit and help')
  assert.ok(keys(some).includes('^c'), 'quit still advertises')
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
  assert.equal(labelOf(withFiles, 'o'), 'abrir', 'the selected file can be opened with the system player')
  // it is a per-row action: Enter confirms, so ↵ is never advertised as a
  // generic "open" — the screen has nothing to open
  assert.equal(withFiles.some(([key]) => key === '↵'), false)
  // and there is no batch delete anywhere, by design
  assert.equal(withFiles.some(([, label]) => label.includes('todo')), false)

  const empty = footerHints({screen: 'files', locale: 'es', listRows: 8, rowCount: 0})
  assert.equal(keys(empty).includes('d'), false, 'nothing to delete, nothing to promise')
  assert.equal(keys(empty).includes('o'), false, 'nothing to open, nothing to promise')
})


test('about: the repo key is always there, the arrows only when the doc scrolls', () => {
  const fits = footerHints({screen: 'about', locale: 'es', listRows: 20, rowCount: 12})
  assert.deepEqual(keys(fits), ['o', 'esc', '^c', '?'])
  assert.equal(labelOf(fits, 'o'), 'repositorio')

  const scrolls = footerHints({screen: 'about', locale: 'es', listRows: 8, rowCount: 40})
  assert.deepEqual(keys(scrolls), ['o', '↑↓', 'esc', '^c', '?'], 'the action leads; scrolling follows when it is real')
  assert.equal(labelOf(scrolls, '↑↓'), 'mover')

  const english = footerHints({screen: 'about', locale: 'en', listRows: 8, rowCount: 40})
  assert.equal(labelOf(english, 'o'), 'repository')
})

test('update: re-check and back are always there; release notes only when a release was found', () => {
  const checking = footerHints({screen: 'update', locale: 'es', listRows: 5, rowCount: 0})
  assert.deepEqual(keys(checking), ['r', 'esc', '^c', '?'])
  assert.equal(labelOf(checking, 'r'), 'reverificar')

  const available = footerHints({screen: 'update', locale: 'es', listRows: 5, rowCount: 0, updateAvailable: true})
  assert.deepEqual(keys(available), ['o', 'r', 'esc', '^c', '?'])
  assert.equal(labelOf(available, 'o'), 'novedades')

  const english = footerHints({screen: 'update', locale: 'en', listRows: 5, rowCount: 0, updateAvailable: true})
  assert.equal(labelOf(english, 'o'), 'release notes')

  // a document taller than the window announces scrolling, after the action
  const scrolls = footerHints({screen: 'update', locale: 'es', listRows: 8, rowCount: 20, updateAvailable: true})
  assert.deepEqual(keys(scrolls), ['o', '↑↓', 'r', 'esc', '^c', '?'])
  const fits = footerHints({screen: 'update', locale: 'es', listRows: 20, rowCount: 12, updateAvailable: true})
  assert.equal(labelOf(fits, '↑↓'), undefined)
})

test('no screen promises an action it does not have: keys are unique per screen', () => {
  for (const screen of ['input', 'picker', 'downloads', 'done', 'history', 'files', 'about', 'update'] as const) {
    const rows = footerHints({screen, locale: 'es', listRows: 5, rowCount: 9, runItems: 2, historyCount: 3, runActive: true})
    const seen = new Set(rows.map(([key]) => key))
    assert.equal(seen.size, rows.length, `duplicate key on ${screen}: ${JSON.stringify(rows)}`)
  }
})

test('the downloads pause key says which way it goes', () => {
  // one key, both directions: a running queue offers "pause", a held one
  // "resume". A key that lies about its direction is worse than no key.
  const running = footerHints({screen: 'downloads', locale: 'es', runItems: 2})
  assert.equal(labelOf(running, 'p'), 'pausar')
  const held = footerHints({screen: 'downloads', locale: 'es', runItems: 2, paused: true})
  assert.equal(labelOf(held, 'p'), 'reanudar')
  const english = footerHints({screen: 'downloads', locale: 'en', runItems: 2, paused: true})
  assert.equal(labelOf(english, 'p'), 'resume')
})
