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
 * What `o` opens from the done screen. A multi-file run almost always lands
 * in one folder, and that folder is what the user wants to look at; a single
 * download (or files scattered by a custom template) opens the file itself.
 */
export function doneOpenTarget(filepaths: readonly string[]): string | undefined {
  const first = filepaths[0]
  if (first === undefined) return undefined
  if (filepaths.length > 1) {
    const dir = path.dirname(first)
    if (filepaths.every(file => path.dirname(file) === dir)) return dir
  }
  return first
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

export type DeleteResult = {ok: true} | {ok: false; reason: string}

/**
 * Delete ONE downloaded file.
 *
 * `dir` is the folder the row was listed from, and a path that is not a direct
 * child of its realpath is refused: a row can never walk the delete outside the
 * download folder, whatever the entry claims. Symlinks resolve to their target
 * and land outside, so they are refused for free. A file that is already gone
 * counts as deleted — a stale row heals itself instead of erroring.
 *
 * There is deliberately no "delete all": losing a folder of downloads to one
 * keystroke is not a risk worth taking to save a few presses.
 */
export function deleteDownload(filePath: string, dir: string): DeleteResult {
  let root: string
  let target: string
  try {
    root = fs.realpathSync(dir)
    target = fs.realpathSync(filePath)
  } catch {
    return {ok: true}
  }
  if (path.dirname(target) !== root) return {ok: false, reason: 'outside the download folder'}
  if (!isMediaFile(target)) return {ok: false, reason: 'not a media file'}
  try {
    // unlink acts on the path, not on what it resolves to: a link pointing back
    // inside the folder would delete the file behind it and leave a dangling
    // link. Refuse links outright — herlink only ever writes real files.
    if (fs.lstatSync(filePath).isSymbolicLink()) return {ok: false, reason: 'not a regular file'}
    if (!fs.lstatSync(target).isFile()) return {ok: false, reason: 'not a regular file'}
    fs.unlinkSync(target)
    return {ok: true}
  } catch (error) {
    return {ok: false, reason: error instanceof Error ? error.message : String(error)}
  }
}
