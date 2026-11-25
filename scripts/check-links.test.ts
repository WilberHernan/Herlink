import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {extractMarkdownLinks, validateMarkdownLinks} from '../src/lib/markdown-links.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SKIPPED_DIRECTORIES = new Set(['.git', '.codegraph', '.opencode', 'dist', 'node_modules'])

async function collect(directory = root): Promise<Map<string, string | null>> {
  const files = new Map<string, string | null>()
  for (const entry of await fs.readdir(directory, {withFileTypes: true})) {
    if (entry.isDirectory()) {
      if (SKIPPED_DIRECTORIES.has(entry.name)) continue
      for (const [file, content] of await collect(path.join(directory, entry.name))) {
        files.set(file, content)
      }
      continue
    }
    if (!entry.isFile()) continue
    const absolute = path.join(directory, entry.name)
    const relative = path.relative(root, absolute).split(path.sep).join('/')
    files.set(relative, entry.name.endsWith('.md') ? await fs.readFile(absolute, 'utf8') : null)
  }
  return files
}

test('local Markdown links and heading anchors resolve across the repository', async () => {
  const files = await collect()
  let checked = 0
  for (const [file, content] of files) {
    if (content !== null && file.endsWith('.md')) checked += extractMarkdownLinks(content).length
  }
  assert.ok(checked > 10, `expected a meaningful number of local links, got ${checked}`)
  assert.deepEqual(validateMarkdownLinks(files), [])
})
