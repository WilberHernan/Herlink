import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const LIMIT = 50

// resolved at call time, not module load — keeps the path honest about
// homedir and avoids freezing it if HOME flips between tests
function historyFilePath(): string {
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

/** Prepend a url (deduped, capped) and persist. Returns the new list. */
export function addToHistory(url: string): string[] {
  const next = [url, ...loadHistory().filter(entry => entry !== url)].slice(0, LIMIT)
  try {
    fs.mkdirSync(path.dirname(historyFilePath()), {recursive: true})
    fs.writeFileSync(historyFilePath(), `${JSON.stringify(next, null, 2)}\n`)
  } catch {
    // history is a nicety — never let it break a download
  }
  return next
}
