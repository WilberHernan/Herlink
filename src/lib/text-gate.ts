import {readdirSync, readFileSync} from 'node:fs'
import path from 'node:path'
// TypeScript 7 ships a native compiler without the stable parser API this gate
// needs, so the gate keeps the 5.x compiler through an npm alias. The product
// typecheck still uses 7. Drop the alias once a stable parseSourceFile lands.
import * as ts from 'typescript-legacy'

/**
 * The text gate: interface copy has to live in `i18n.ts`.
 *
 * A typed catalogue only protects the strings that reach `t()`. It says nothing
 * about a JSX literal or a `label: 'Audio · mp3'` that never asked for a key,
 * which is how one language ships a screen the other cannot read. The gate
 * walks the source with the TypeScript parser (a regex would miss JSX and trip
 * on comments) and reports every user-facing literal it finds.
 *
 * The allowlist is deliberately small and every entry carries a reason. An
 * entry that no longer matches anything is reported as stale: an allowlist that
 * grows forever is a gate nobody trusts.
 */

export type TextViolationKind = 'jsx-text' | 'attribute' | 'label'

export type TextViolation = {
  file: string
  line: number
  literal: string
  kind: TextViolationKind
}

export type AllowlistEntry = {file: string; literal: string; reason: string}

export type TextGateReport = {
  violations: TextViolation[]
  stale: AllowlistEntry[]
}

/** Attributes whose value is read by the user, not by the layout engine. */
const USER_FACING_ATTRIBUTES = new Set(['placeholder', 'aria-label', 'alt'])

/** Two letters in a row: enough to tell copy from a separator like ` · `. */
const LETTERS = /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{2,}/

const EXCLUDED_FILES = new Set(['src/lib/i18n.ts', 'src/lib/text-gate.ts'])

function sourceFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...sourceFiles(full))
      continue
    }
    if (!/\.(ts|tsx)$/.test(entry.name)) continue
    if (/\.test\.(ts|tsx)$/.test(entry.name)) continue
    files.push(full)
  }
  return files
}

/** The static part of a string literal or template, or undefined for anything computed. */
function staticText(node: ts.Expression): string | undefined {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  if (ts.isTemplateExpression(node)) {
    return node.head.text + node.templateSpans.map(span => span.literal.text).join('')
  }
  return undefined
}

function propertyName(node: ts.PropertyAssignment): string | undefined {
  if (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) return node.name.text
  return undefined
}

/**
 * Parse the allowlist. TSV with three columns: file, literal (`*` for the whole
 * file) and a reason. Blank lines and `#` comments are ignored.
 */
export function parseAllowlist(source: string): {entries: AllowlistEntry[]; malformed: string[]} {
  const entries: AllowlistEntry[] = []
  const malformed: string[] = []
  for (const [index, raw] of source.split('\n').entries()) {
    const line = raw.trim()
    if (line.length === 0 || line.startsWith('#')) continue
    const [file, literal, ...reason] = line.split('\t')
    const why = reason.join('\t').trim()
    if (!file || !literal || why.length === 0) {
      malformed.push(`line ${index + 1}: expected file<TAB>literal<TAB>reason`)
      continue
    }
    entries.push({file, literal, reason: why})
  }
  return {entries, malformed}
}

/** Every user-facing literal in `root/src`, minus the allowlisted ones. */
export function findTextViolations(root: string, allowlist: readonly AllowlistEntry[]): TextGateReport {
  const violations: TextViolation[] = []
  const scanned = new Set<string>()

  for (const absolute of sourceFiles(path.join(root, 'src'))) {
    const file = path.relative(root, absolute).split(path.sep).join('/')
    if (EXCLUDED_FILES.has(file)) continue
    scanned.add(file)

    const source = readFileSync(absolute, 'utf8')
    const sourceFile = ts.createSourceFile(
      absolute,
      source,
      ts.ScriptTarget.Latest,
      false,
      file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    )

    const report = (node: ts.Node, literal: string, kind: TextViolationKind): void => {
      if (!LETTERS.test(literal)) return
      violations.push({
        file,
        line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
        literal: literal.trim(),
        kind,
      })
    }

    const visit = (node: ts.Node): void => {
      if (ts.isJsxText(node)) {
        report(node, node.text, 'jsx-text')
      } else if (ts.isJsxExpression(node)) {
        const expression = node.expression
        if (expression && (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression))) {
          report(node, expression.text, 'jsx-text')
        }
      } else if (ts.isJsxAttribute(node)) {
        const name = node.name.getText(sourceFile)
        const initializer = node.initializer
        if (USER_FACING_ATTRIBUTES.has(name) && initializer && ts.isStringLiteral(initializer)) {
          report(node, initializer.text, 'attribute')
        }
      } else if (ts.isPropertyAssignment(node) && propertyName(node) === 'label') {
        const text = staticText(node.initializer)
        if (text !== undefined) report(node, text, 'label')
      }
      ts.forEachChild(node, visit)
    }
    visit(sourceFile)
  }

  const used = new Set<AllowlistEntry>()
  const remaining = violations.filter(violation => {
    const entry = allowlist.find(
      candidate =>
        candidate.file === violation.file &&
        (candidate.literal === '*' || candidate.literal === violation.literal),
    )
    if (!entry) return true
    used.add(entry)
    return false
  })

  const stale = allowlist.filter(entry => {
    if (used.has(entry)) return false
    return entry.literal === '*' ? !scanned.has(entry.file) : true
  })

  return {violations: remaining, stale}
}

/** A failure message a human can act on: file, line, literal and kind. */
export function formatViolations(violations: readonly TextViolation[]): string {
  return violations
    .map(violation => `${violation.file}:${violation.line} [${violation.kind}] ${violation.literal}`)
    .join('\n')
}
