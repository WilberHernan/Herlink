import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const LIMIT = 50

// resolved at call time, not module load — keeps the path honest about
// homedir and avoids freezing it if HOME flips between tests
export function historyFilePath(): string {
  if (process.platform === 'win32') {
    const base = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming')
  return path.join(base, 'herlink', 'history.json')
  }
  return path.join(os.homedir(), '.config', 'herlink', 'history.json')
}

// P0-2 archive note:
// UI history (history.json) keeps the last 50 URLs for quick recall (↑).
// Download deduplication for playlists is handled by yt-dlp's --download-archive
// (archive.txt with "extractor id" lines). history.ts does NOT duplicate that
// logic — the archive file is passed straight to yt-dlp via buildDownloadArgs().
// The default path lives in constants.ts as defaultArchivePath(), which args.ts
// calls directly when --download-archive is passed without a value; this module
// used to re-export it through archiveFilePath(), which nothing referenced.

export function loadHistory(): string[] {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(historyFilePath(), 'utf8'))
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : []
  } catch {
    return []
  }
}

function writeHistory(urls: readonly string[]): string[] {
  const next = [...new Set(urls.filter(entry => typeof entry === 'string'))].slice(0, LIMIT)
  const file = historyFilePath()
  fs.mkdirSync(path.dirname(file), {recursive: true, mode: 0o700})
  const tmp = `${file}.${process.pid}-${Date.now()}.tmp`
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, {encoding: 'utf8', mode: 0o600})
    fs.renameSync(tmp, file)
    try {
      fs.chmodSync(file, 0o600)
    } catch {
      // best-effort on filesystems without POSIX modes
    }
  } catch (error) {
    fs.rmSync(tmp, {force: true})
    throw error
  }
  return next
}

/** Prepend a url (deduped, capped) and persist. Returns the new list. */
export function addToHistory(url: string): string[] {
  const next = [url, ...loadHistory().filter(entry => entry !== url)].slice(0, LIMIT)
  try {
    writeHistory(next)
  } catch {
    // history is a nicety — never let it break a download
  }
  return next
}

/** Replace the recent-URL history from a validated backup. Throws on failure. */
export function saveHistory(urls: readonly string[]): string[] {
  return writeHistory(urls)
}
