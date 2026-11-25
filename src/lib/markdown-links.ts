import path from 'node:path'

export type MarkdownLink = {
  target: string
  line: number
}

export type LinkIssue = {
  file: string
  line: number
  target: string
  reason: 'missing-file' | 'missing-anchor'
}

export type MarkdownSources = ReadonlyMap<string, string | null>

const INLINE_CODE = /`[^`\n]*`/g
const IMAGE = /!\[[^\]]*\]\([^)]*\)/g
const LINK = /\[[^\]]+\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
const HEADING = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/
const SKIPPED_PROTOCOL = /^(?:https?:|mailto:|tel:|data:|\/\/)/i

function isFence(line: string, open: string | undefined): string | undefined {
  const match = /^\s*(`{3,}|~{3,})/.exec(line)
  if (!match) return open
  if (!open) return match[1]
  return match[1]?.[0] === open[0] && match[1].length >= open.length ? undefined : open
}

function cleanHeading(text: string): string {
  return text
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[*_~]/g, '')
    .trim()
}

function slugify(text: string): string {
  return cleanHeading(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function headingAnchors(markdown: string): Set<string> {
  const anchors = new Set<string>()
  const counts = new Map<string, number>()
  let fence: string | undefined
  for (const line of markdown.split(/\r?\n/)) {
    fence = isFence(line, fence)
    if (fence) continue
    const heading = HEADING.exec(line)
    if (!heading?.[1]) continue
    const base = slugify(heading[1])
    if (!base) continue
    const seen = counts.get(base) ?? 0
    counts.set(base, seen + 1)
    anchors.add(seen === 0 ? base : `${base}-${seen}`)
  }
  return anchors
}

export function extractMarkdownLinks(markdown: string): MarkdownLink[] {
  const links: MarkdownLink[] = []
  let fence: string | undefined
  markdown.split(/\r?\n/).forEach((line, index) => {
    fence = isFence(line, fence)
    if (fence) return
    const withoutImages = line.replace(IMAGE, '')
    const withoutCode = withoutImages.replace(INLINE_CODE, '')
    for (const match of withoutCode.matchAll(new RegExp(LINK.source, 'g'))) {
      const target = match[1]
      if (target && !SKIPPED_PROTOCOL.test(target)) {
        links.push({target, line: index + 1})
      }
    }
  })
  return links
}

function normalize(filePath: string): string {
  return path.posix.normalize(filePath.replace(/\\/g, '/').replace(/^\.\//, ''))
}

function splitTarget(target: string): {filePart: string; anchor: string} {
  const hash = target.indexOf('#')
  return hash === -1
    ? {filePart: target, anchor: ''}
    : {filePart: target.slice(0, hash), anchor: target.slice(hash + 1)}
}

function decodeAnchor(anchor: string): string {
  try {
    return decodeURIComponent(anchor).toLowerCase()
  } catch {
    return anchor.toLowerCase()
  }
}

export function validateMarkdownLinks(sources: MarkdownSources): LinkIssue[] {
  const issues: LinkIssue[] = []
  const anchors = new Map<string, Set<string>>()
  for (const [file, content] of sources) {
    if (content !== null && file.endsWith('.md')) anchors.set(normalize(file), headingAnchors(content))
  }

  for (const [file, content] of sources) {
    if (content === null || !file.endsWith('.md')) continue
    for (const {target, line} of extractMarkdownLinks(content)) {
      const {filePart, anchor} = splitTarget(target)
      const targetFile = filePart
        ? normalize(path.posix.join(path.posix.dirname(normalize(file)), filePart))
        : normalize(file)
      if (!sources.has(targetFile)) {
        issues.push({file, line, target, reason: 'missing-file'})
        continue
      }
      if (!anchor || !targetFile.endsWith('.md')) continue
      if (!anchors.get(targetFile)?.has(decodeAnchor(anchor))) {
        issues.push({file, line, target, reason: 'missing-anchor'})
      }
    }
  }
  return issues
}
