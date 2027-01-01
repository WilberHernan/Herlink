import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_LOCALE,
  LOCALES,
  MESSAGES,
  getActiveLocale,
  hints,
  isLocale,
  localeName,
  resolveLocale,
  setActiveLocale,
  t,
} from './i18n.js'

test('every locale carries the same keys, and none of them is empty', () => {
  const keys = Object.keys(MESSAGES.es).sort()
  for (const locale of LOCALES) {
    assert.deepEqual(Object.keys(MESSAGES[locale]).sort(), keys, `${locale} must define every key`)
    for (const [key, value] of Object.entries(MESSAGES[locale])) {
      assert.equal(typeof value, 'string', `${locale}.${key} must be a string`)
      assert.ok(value.trim().length > 0, `${locale}.${key} must not be empty`)
    }
  }
})

const placeholders = (value: string): string[] =>
  [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]!).sort()

test('both locales keep the same placeholders for every key', () => {
  // A translation that drops or renames {count} renders a literal brace to the
  // user in exactly one language — the kind of bug a screenshot will not catch.
  for (const key of Object.keys(MESSAGES.es) as Array<keyof typeof MESSAGES.es>) {
    assert.deepEqual(
      placeholders(MESSAGES.en[key]),
      placeholders(MESSAGES.es[key]),
      `${key} must keep the same placeholders in es and en`,
    )
  }
})

test('English copy carries no Spanish accents left behind by a missed string', () => {
  // A translated key pasted from the Spanish one is the classic i18n bug: the
  // key exists, the typecheck passes, and the user sees Spanish with the
  // English UI. Accented characters are a cheap, reliable smoke signal.
  for (const [key, value] of Object.entries(MESSAGES.en)) {
    // the author's name keeps its accent in every language: it is a name, not
    // a sentence that forgot to be translated
    const withoutNames = value.replaceAll('Hernán', 'Hernan')
    assert.doesNotMatch(withoutNames, /[áéíóúñ¿¡]/, `en.${key} looks Spanish: ${value}`)
  }
})

test('es is the default, and an invalid explicit value never wins', () => {
  assert.equal(DEFAULT_LOCALE, 'es')
  assert.equal(resolveLocale(), 'es')
  assert.equal(resolveLocale('en'), 'en')
  assert.equal(resolveLocale('fr', 'en'), 'en', 'invalid explicit falls back to the saved value')
  assert.equal(resolveLocale(undefined, 'en'), 'en')
  assert.equal(resolveLocale(undefined, 'fr'), 'es')
})

test('isLocale accepts exactly the shipped locales', () => {
  assert.equal(isLocale('es'), true)
  assert.equal(isLocale('en'), true)
  assert.equal(isLocale('ES'), false)
  assert.equal(isLocale(undefined), false)
  assert.equal(isLocale(3), false)
})

test('t interpolates variables and leaves unknown placeholders alone', () => {
  assert.equal(t('ui.queued', {count: 3}, 'es'), '3 en cola')
  assert.equal(t('ui.queued', {count: 3}, 'en'), '3 queued')
  assert.equal(t('ui.queued', undefined, 'es'), '{count} en cola')
  assert.equal(t('ui.queued', {other: 1}, 'es'), '{count} en cola')
  // a literal JSON brace in the copy must survive interpolation untouched
  assert.match(t('config.notObject', {file: 'x.json'}, 'es'), /\{"filenameTemplate"/)
})

test('setActiveLocale changes what t() returns, and getActiveLocale reports it', () => {
  const previous = getActiveLocale()
  try {
    setActiveLocale('en')
    assert.equal(getActiveLocale(), 'en')
    assert.equal(t('hint.download'), 'download')
    setActiveLocale('es')
    assert.equal(t('hint.download'), 'descargar')
  } finally {
    setActiveLocale(previous)
  }
})

test('hints() translates the labels but never the keys', () => {
  const english = hints('en')
  assert.deepEqual(english.picker, [
    ['↑↓', 'choose'],
    ['↵', 'download'],
    ['esc', 'cancel'],
    ['^c', 'quit'],
    ['?', 'shortcuts'],
  ])
  for (const [screen, rows] of Object.entries(english)) {
    assert.ok(rows.length > 0, `${screen} must keep its rows`)
  }
  // and the Spanish snapshot the tests pin is unchanged
  assert.deepEqual(hints('es').picker, [
    ['↑↓', 'elegir'],
    ['↵', 'descargar'],
    ['esc', 'cancelar'],
    ['^c', 'salir'],
    ['?', 'atajos'],
  ])
})

test('the inline search bar has copy in both locales', () => {
  const es = MESSAGES.es
  const en = MESSAGES.en
  for (const key of ['search.placeholder', 'search.typeMore', 'hint.search'] as const) {
    assert.ok(es[key], `es.${key} must be defined`)
    assert.ok(en[key], `en.${key} must be defined`)
    assert.notEqual(es[key], en[key], `${key} must be translated, not copied`)
  }
  assert.match(es['search.placeholder'], /video/i)
  assert.match(en['search.placeholder'], /video/i)
})

test('localeName names the language in the active locale', () => {
  const previous = getActiveLocale()
  try {
    setActiveLocale('es')
    assert.equal(localeName('es'), 'español')
    assert.equal(localeName('en'), 'inglés')
    setActiveLocale('en')
    assert.equal(localeName('es'), 'Spanish')
    assert.equal(localeName('en'), 'English')
  } finally {
    setActiveLocale(previous)
  }
})
