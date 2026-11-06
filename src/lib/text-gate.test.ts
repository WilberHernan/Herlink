import assert from 'node:assert/strict'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {findTextViolations, formatViolations, parseAllowlist} from './text-gate.js'

const root = path.resolve(import.meta.dirname, '..', '..')

test('every user-facing literal in src comes from the catalogue', () => {
  const parsed = parseAllowlist(readFileSync(path.join(root, 'scripts/text-allowlist.txt'), 'utf8'))
  assert.deepEqual(parsed.malformed, [], 'the allowlist is TSV: file, literal, reason')
  const report = findTextViolations(root, parsed.entries)
  assert.equal(report.violations.length, 0, `hardcoded copy:\n${formatViolations(report.violations)}`)
  assert.deepEqual(
    report.stale.map(entry => `${entry.file}:${entry.literal}`),
    [],
    'an allowlist entry stopped matching; delete it or update the file',
  )
})

test('the gate catches JSX text, user-facing attributes and labels', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'herlink-text-gate-'))
  try {
    mkdirSync(path.join(dir, 'src'))
    writeFileSync(
      path.join(dir, 'src', 'screen.tsx'),
      [
        'export const Screen = () => (',
        '  <Box>',
        '    <Text>hola</Text>',
        "    <Text>{'Download'}</Text>",
        '    <TextInput placeholder="paste a link" />',
        "    <Choice choice={{label: 'Audio'}} />",
        '  </Box>',
        ')',
      ].join('\n'),
    )
    writeFileSync(
      path.join(dir, 'src', 'clean.tsx'),
      'export const Clean = () => <Text>{t("ui.link")}</Text>\n',
    )
    const report = findTextViolations(dir, [])
    assert.deepEqual(
      report.violations.map(violation => violation.kind).sort(),
      ['attribute', 'jsx-text', 'jsx-text', 'label'],
      formatViolations(report.violations),
    )
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
})

test('an allowlist entry covers exactly one literal and a stale one is reported', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'herlink-text-gate-'))
  try {
    mkdirSync(path.join(dir, 'src'))
    writeFileSync(path.join(dir, 'src', 'screen.tsx'), 'export const X = () => <Text>hola</Text>\n')
    const used = findTextViolations(dir, [
      {file: 'src/screen.tsx', literal: 'hola', reason: 'fixture'},
    ])
    assert.deepEqual(used.violations, [])
    assert.deepEqual(used.stale, [])

    const stale = findTextViolations(dir, [
      {file: 'src/screen.tsx', literal: 'chau', reason: 'fixture'},
    ])
    assert.equal(stale.violations.length, 1)
    assert.equal(stale.stale.length, 1)
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
})
