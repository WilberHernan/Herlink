import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildMetadataEditArgs,
  escapeParseMetadataLiteral,
  parseMetadataLiteralArgs,
  validateMetadataValue,
} from './metadata-edit.js'

test('escapeParseMetadataLiteral escapes percent before colons and preserves other text', () => {
  assert.equal(escapeParseMetadataLiteral('Hello World'), 'Hello World')
  assert.equal(escapeParseMetadataLiteral('a:b:c'), 'a\\:b\\:c')
  assert.equal(escapeParseMetadataLiteral('100% done'), '100%% done')
  assert.equal(escapeParseMetadataLiteral('%(title)s'), '%%(title)s')
  assert.equal(escapeParseMetadataLiteral('🎬: 100% (final)'), '🎬\\: 100%% (final)')
  // Backslashes stay: yt-dlp unescapes only `\:` once, so `\:` round-trips.
  assert.equal(escapeParseMetadataLiteral('a\\:b'), 'a\\\\:b')
  assert.equal(escapeParseMetadataLiteral('C:\\temp'), 'C\\:\\temp')
})

test('parseMetadataLiteralArgs builds the leading-space literal form, title sets both fields', () => {
  assert.deepEqual(parseMetadataLiteralArgs('title', '🎬: 100% (final)'), [
    '--parse-metadata',
    ' 🎬\\: 100%% (final): %(title)s',
    '--parse-metadata',
    ' 🎬\\: 100%% (final): %(meta_title)s',
  ])
  assert.deepEqual(parseMetadataLiteralArgs('author', 'A:B%'), [
    '--parse-metadata',
    ' A\\:B%%: %(meta_artist)s',
  ])
})

test('buildMetadataEditArgs emits title first, then author, and nothing when both are unset', () => {
  assert.deepEqual(buildMetadataEditArgs({}), [])
  assert.deepEqual(buildMetadataEditArgs({author: 'Studio A'}), [
    '--parse-metadata',
    ' Studio A: %(meta_artist)s',
  ])
  assert.deepEqual(buildMetadataEditArgs({title: 'Cut', author: 'Studio A'}), [
    '--parse-metadata',
    ' Cut: %(title)s',
    '--parse-metadata',
    ' Cut: %(meta_title)s',
    '--parse-metadata',
    ' Studio A: %(meta_artist)s',
  ])
})

test('validateMetadataValue rejects empty, newline and null values', () => {
  assert.equal(validateMetadataValue('Cut'), undefined)
  assert.equal(validateMetadataValue('  spaced  '), undefined)
  assert.equal(validateMetadataValue('   '), 'empty')
  assert.equal(validateMetadataValue(''), 'empty')
  assert.equal(validateMetadataValue('line one\nline two'), 'control')
  assert.equal(validateMetadataValue('line one\rline two'), 'control')
  assert.equal(validateMetadataValue('cut\0'), 'control')
})
