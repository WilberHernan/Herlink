import fs from 'node:fs'
import path from 'node:path'
import {formatBytes, truncate} from './format.js'

export type DownloadFile = {name: string; path: string; size: number; modified: number}

export const MEDIA_EXTENSIONS: ReadonlySet<string> = new Set([
  '.mp4',
  '.mkv',
  '.webm',
  '.mov',
  '.m4v',
  '.avi',
  '.mp3',
  '.m4a',
  '.opus',
  '.ogg',
  '.flac',
  '.wav',
])

export function isMediaFile(name: string): boolean {
  return MEDIA_EXTENSIONS.has(path.extname(name).toLowerCase())
}

/**
 * Media files in `dir`, newest first. Listing the download folder is a
 * convenience, never a download path, so every fs failure degrades to an
 * empty list instead of surfacing an error in the palette.
 */
export function listDownloads(dir: string, limit = 100): DownloadFile[] {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, {withFileTypes: true})
  } catch {
    return []
  }
  const files: DownloadFile[] = []
  for (const entry of entries) {
    if (!entry.isFile() || !isMediaFile(entry.name)) continue
    const filepath = path.join(dir, entry.name)
    try {
      const stat = fs.statSync(filepath)
      files.push({name: entry.name, path: filepath, size: stat.size, modified: stat.mtimeMs})
    } catch {
      // a file can vanish between readdir and stat — skip it
    }
  }
  files.sort((a, b) => b.modified - a.modified)
  return files.slice(0, limit)
}

/**
 * Fit a filename into `max` cells, keeping the extension: the extension is
 * what tells a video from an audio at a glance, the stem is what gets cut.
 */
export function formatFileLabel(name: string, max: number): string {
  if (name.length <= max) return name
  if (max <= 0) return ''
  const ext = path.extname(name)
  const stem = name.slice(0, name.length - ext.length)
  const shortened = `${stem.slice(0, Math.max(1, max - ext.length - 1))}…${ext}`
  // Max can be smaller than the extension itself; then keeping it is
  // impossible and a plain truncation is the only thing that fits.
  return shortened.length <= max ? shortened : truncate(name, max)
}

/** One row: the name on the left, a human-readable size flush right. */
export function formatDownloadRow(file: DownloadFile, width: number): string {
  const size = formatBytes(file.size)
  const nameMax = Math.max(8, width - size.length - 2)
  const name = formatFileLabel(file.name, nameMax)
  return name.padEnd(Math.max(0, width - size.length - 2)) + '  ' + size
}
