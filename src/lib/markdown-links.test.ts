import assert from 'node:assert/strict'
import test from 'node:test'
import {
  extractMarkdownLinks,
  headingAnchors,
  validateMarkdownLinks,
} from './markdown-links.js'

test('a relative link to a missing file is reported with its line', () => {
  const files = new Map([
    ['README.md', '# Herlink\n\nSee [the guide](docs/guide.md).\n'],
  ])
  assert.deepEqual(validateMarkdownLinks(files), [
    {file: 'README.md', line: 3, target: 'docs/guide.md', reason: 'missing-file'},
  ])
})

test('a relative link to an existing file passes', () => {
  const files = new Map([
    ['README.md', '[guide](docs/guide.md)\n'],
    ['docs/guide.md', '# Guide\n'],
  ])
  assert.deepEqual(validateMarkdownLinks(files), [])
})

test('a heading anchor in another markdown file must exist', () => {
  const files = new Map([
    ['README.md', '[cookies](docs/faq.md#cookies)\n'],
    ['docs/faq.md', '# FAQ\n\n## Other\n'],
  ])
  assert.deepEqual(validateMarkdownLinks(files), [
    {
      file: 'README.md',
      line: 1,
      target: 'docs/faq.md#cookies',
      reason: 'missing-anchor',
    },
  ])
})

test('a same-file heading anchor is validated too', () => {
  const files = new Map([['docs/faq.md', '[install](#install)\n\n## Other\n']])
  assert.deepEqual(validateMarkdownLinks(files), [
    {file: 'docs/faq.md', line: 1, target: '#install', reason: 'missing-anchor'},
  ])
})

test('duplicate headings get GitHub-style numbered anchors', () => {
  const markdown = '# Notes\n\n## Config\n\n## Config\n'
  assert.deepEqual([...headingAnchors(markdown)].sort(), ['config', 'config-1', 'notes'])
  const files = new Map([
    ['README.md', '[second](docs/faq.md#config-1)\n'],
    ['docs/faq.md', markdown],
  ])
  assert.deepEqual(validateMarkdownLinks(files), [])
})

test('external links, images and code are not validated as file links', () => {
  const markdown = [
    '[site](https://example.com/docs)',
    '[mail](mailto:someone@example.com)',
    '![cover](img/missing.png)',
    '`[inline](missing.md)`',
    '```markdown',
    '[fenced](missing.md)',
    '```',
    '',
  ].join('\n')
  assert.deepEqual(extractMarkdownLinks(markdown), [])
  assert.deepEqual(validateMarkdownLinks(new Map([['README.md', markdown]])), [])
})

test('a markdown link with a title still resolves its target', () => {
  const files = new Map([
    ['README.md', '[guide](docs/guide.md "The guide")\n'],
    ['docs/guide.md', '# Guide\n'],
  ])
  assert.deepEqual(validateMarkdownLinks(files), [])
})
