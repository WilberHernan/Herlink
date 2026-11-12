import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import { checkRelease, parseTopEntry } from './release.js';

function changelog(version: string, body = '- a user-facing change'): string {
  return `# Changelog\n\n## [${version}] - 2026-11-12\n\n${body}\n`;
}

function codes(problems: ReturnType<typeof checkRelease>): string[] {
  return problems.map((problem) => problem.code);
}

test('a matching package version and changelog entry pass', () => {
  const problems = checkRelease({
    version: '0.3.1',
    changelog: changelog('0.3.1'),
  });

  assert.deepEqual(problems, []);
});

test('a tag with the same version passes, with or without the v prefix', () => {
  for (const tag of ['0.3.1', 'v0.3.1']) {
    const problems = checkRelease({
      version: '0.3.1',
      changelog: changelog('0.3.1'),
      tag,
    });

    assert.deepEqual(problems, [], tag);
  }
});

test('a changelog version that disagrees with package.json fails', () => {
  const problems = checkRelease({
    version: '0.3.1',
    changelog: changelog('0.3.0'),
  });

  assert.deepEqual(codes(problems), ['version-mismatch']);
  assert.match(problems[0].message, /0\.3\.1/);
  assert.match(problems[0].message, /0\.3\.0/);
});

test('a tag that disagrees with package.json fails', () => {
  const problems = checkRelease({
    version: '0.3.1',
    changelog: changelog('0.3.1'),
    tag: 'v0.3.0',
  });

  assert.deepEqual(codes(problems), ['tag-mismatch']);
});

test('an Unreleased top entry fails at release time', () => {
  const problems = checkRelease({
    version: '0.3.1',
    changelog: changelog('Unreleased'),
    tag: 'v0.3.1',
  });

  assert.deepEqual(codes(problems), ['unreleased-top']);
});

test('an entry with no user-facing line fails', () => {
  const problems = checkRelease({
    version: '0.3.1',
    changelog: changelog('0.3.1', '### Added\n'),
  });

  assert.deepEqual(codes(problems), ['empty-entry']);
});

test('a bullet under a subsection counts as a user-facing line', () => {
  const problems = checkRelease({
    version: '0.3.1',
    changelog: changelog('0.3.1', '### Fixed\n\n- a real fix\n'),
  });

  assert.deepEqual(problems, []);
});

test('a changelog without a version heading fails', () => {
  const problems = checkRelease({
    version: '0.3.1',
    changelog: '# Changelog\n\nNothing yet.\n',
  });

  assert.deepEqual(codes(problems), ['missing-entry']);
});

test('parseTopEntry stops at the next version heading', () => {
  const entry = parseTopEntry(
    '# Changelog\n\n## [0.3.1] - 2026-11-12\n\n- current\n\n## [0.3.0] - 2026-11-01\n\n- old\n',
  );

  assert.equal(entry?.version, '0.3.1');
  assert.match(entry?.body ?? '', /current/);
  assert.doesNotMatch(entry?.body ?? '', /old/);
});

test('the README does not claim a fixed test count', async () => {
  const readme = await readFile(new URL('../../README.md', import.meta.url), 'utf8');

  assert.doesNotMatch(readme, /\b\d[\d,]*\s+tests\b/i);
  assert.doesNotMatch(readme, /\btests-\d/i);
  assert.match(readme, /npm run release:check/);
});
