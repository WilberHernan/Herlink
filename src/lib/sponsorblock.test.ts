import assert from 'node:assert/strict'
import test from 'node:test'
import {setActiveLocale} from './i18n.js'
import {
  SPONSORBLOCK_CATEGORIES,
  SPONSORBLOCK_NON_SKIPPABLE,
  SPONSORBLOCK_REMOVE_DEFAULT,
  categoryLabel,
  describeSponsorBlock,
  parseSponsorBlockCategories,
} from './sponsorblock.js'

// The category list mirrors yt-dlp's own SponsorBlockPP.CATEGORIES. If yt-dlp
// adds or drops one, these two assertions are the tripwire.

test('the category list matches yt-dlp SponsorBlockPP.CATEGORIES', () => {
  // as of yt-dlp master, yt_dlp/postprocessor/sponsorblock.py
  assert.deepEqual(
    Object.keys(SPONSORBLOCK_CATEGORIES).sort(),
    [
      'chapter',
      'filler',
      'hook',
      'interaction',
      'intro',
      'music_offtopic',
      'outro',
      'poi_highlight',
      'preview',
      'selfpromo',
      'sponsor',
    ].sort(),
  )
})

test('an absent value means the mode default, matching --sponsorblock on yt-dlp (REQ-029)', () => {
  // remove defaults to all,-filler: yt-dlp's own help says filler is "very
  // aggressive" and should not be a client default
  assert.equal(SPONSORBLOCK_REMOVE_DEFAULT, 'all,-filler')
  const remove = parseSponsorBlockCategories(undefined, 'remove') as {value: string}
  const values = remove.value.split(',')
  assert.equal(
    values.includes('filler'),
    false,
    'the default must resolve to every cuttable category EXCEPT filler',
  )
  assert.equal(values.includes('sponsor'), true)
  // resolved by herlink rather than forwarded as the literal "all,-filler":
  // that is what lets the parse validate the set at all, and it is why the
  // category list above is asserted against yt-dlp's source
  assert.equal(remove.value, 'sponsor,intro,outro,selfpromo,preview,interaction,music_offtopic,hook')
  assert.equal(values.length > 1, true, 'the default expands to a concrete category list')

  const mark = parseSponsorBlockCategories(undefined, 'mark') as {value: string}
  assert.equal(mark.value.split(',').length, Object.keys(SPONSORBLOCK_CATEGORIES).length)
})

test('a bare "all" expands to every category, and mark accepts the non-skippable ones', () => {
  const mark = parseSponsorBlockCategories('all', 'mark') as {value: string}
  assert.equal(mark.value.split(',').length, Object.keys(SPONSORBLOCK_CATEGORIES).length)
  for (const category of SPONSORBLOCK_NON_SKIPPABLE) {
    assert.ok(mark.value.split(',').includes(category), `mark must be able to include ${category}`)
  }
})

test('remove refuses the non-skippable categories and points at --sponsorblock-mark', () => {
  for (const category of SPONSORBLOCK_NON_SKIPPABLE) {
    const result = parseSponsorBlockCategories(category, 'remove')
    assert.ok('error' in result, `${category} must be rejected for remove`)
    assert.match((result as {error: string}).error, /--sponsorblock-mark/, 'the error must offer the way out')
  }
})

test('remove expands "all" to the cuttable categories only', () => {
  const result = parseSponsorBlockCategories('all', 'remove') as {value: string}
  const values = result.value.split(',')
  for (const category of SPONSORBLOCK_NON_SKIPPABLE) {
    assert.equal(values.includes(category), false, `${category} must not reach yt-dlp via remove`)
  }
  assert.equal(values.length, Object.keys(SPONSORBLOCK_CATEGORIES).length - SPONSORBLOCK_NON_SKIPPABLE.length)
})

test('a "-" prefix excludes, and a list that only excludes is an error, not an empty flag', () => {
  assert.deepEqual(parseSponsorBlockCategories('sponsor,-intro', 'remove'), {value: 'sponsor'})
  // the order must not matter: `all` is already expanded by the time a later
  // "-" is read, so exclusions are subtracted, not skipped in place
  const narrowed = parseSponsorBlockCategories('all,-filler,-sponsor', 'remove') as {value: string}
  assert.equal(narrowed.value.includes('filler'), false, 'the exclusion after `all` must apply')
  assert.equal(narrowed.value.includes('sponsor'), false, 'the exclusion after `all` must apply')
  assert.equal(narrowed.value.includes('intro'), true, 'everything else survives')

  const emptied = parseSponsorBlockCategories('-all', 'remove')
  assert.ok('error' in emptied, 'excluding everything must be refused')
  assert.match((emptied as {error: string}).error, /sin categorías/)
})

test('an unknown category is a parse error naming the valid ones (REQ-029)', () => {
  const result = parseSponsorBlockCategories('sponsor,esponzoro', 'remove')
  assert.ok('error' in result)
  const error = (result as {error: string}).error
  assert.match(error, /esponzoro/)
  assert.match(error, /sponsor/, 'the error must list what IS available')
})

test('duplicates and casing are normalised away', () => {
  assert.deepEqual(parseSponsorBlockCategories('Sponsor,Sponsor,sponsor', 'mark'), {value: 'sponsor'})
  assert.deepEqual(parseSponsorBlockCategories('  sponsor ,  intro  ', 'remove'), {value: 'sponsor,intro'})
})

test('a value that excludes everything is refused instead of silently disabling the flag', () => {
  const empty = parseSponsorBlockCategories('   ', 'remove')
  assert.ok('error' in empty)
})

test('category labels and rejections follow the active locale', () => {
  setActiveLocale('en')
  try {
    assert.equal(categoryLabel('selfpromo'), 'Self-promotion')
    const rejected = parseSponsorBlockCategories('chapter', 'remove')
    assert.ok('error' in rejected)
    assert.match(rejected.error, /does not accept "chapter" \(Chapter\)/)
    assert.match(describeSponsorBlock('remove', 'sponsor,filler'), /^cuts Sponsorship and Filler talk$/)
  } finally {
    setActiveLocale('es')
  }
})
