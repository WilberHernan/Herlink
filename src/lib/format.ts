export function formatBytes(bytes: number): string {
  // NaN/Infinity come from yt-dlp progress lines with missing rate fields;
  // an em dash reads better in the UI than a bare empty cell.
  if (!Number.isFinite(bytes)) return '—'
  if (bytes <= 0) return ''
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  const s = Math.round(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m)
  const ss = String(sec).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

export function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

export function shortenPath(filepath: string, homedir: string, max = 60): string {
  const pretty = filepath.startsWith(homedir) ? `~${filepath.slice(homedir.length)}` : filepath
  if (pretty.length <= max) return pretty
  if (max <= 2) return '…'
  const cut = pretty.lastIndexOf('/')
  if (cut === -1) return truncate(pretty, max)
  const dir = pretty.slice(0, cut)
  const lastDir = dir.slice(dir.lastIndexOf('/') + 1)
  const base = pretty.slice(cut + 1)
  // Keep one directory of context plus the whole filename when both fit: the
  // old rule kept the extension alone, so a deep Termux path rendered as
  // ".../herlink-tu….mp4" and named nothing the user could recognise.
  const prefix = lastDir ? `…/${lastDir}/` : '…/'
  if (prefix.length + base.length <= max) return `${prefix}${base}`
  // The name is what matters. When it cannot fit either, keep its start (the
  // part that identifies it) and its extension.
  const ext = /\.[^./]{1,5}$/.exec(base)?.[0] ?? ''
  const stem = base.slice(0, base.length - ext.length)
  const room = max - prefix.length - ext.length
  return room > 0 ? `${prefix}${truncate(stem, room)}${ext}` : truncate(base, max)
}

/**
 * Word-wrap into left-flush lines. Ink's own wrapping keeps the space at
 * each break (wrap-ansi with trim: false), which indents every continuation
 * line by one cell and makes multi-line text look off-center.
 */
export function wrapText(text: string, width: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (!line) line = word
    else if (line.length + 1 + word.length <= width) line += ` ${word}`
    else {
      lines.push(line)
      line = word
    }
  }
  if (line) lines.push(line)
  return lines
}

export function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond)) return '—'
  if (bytesPerSecond <= 0) return ''
  return `${formatBytes(bytesPerSecond)}/s`
}

export function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  return formatDuration(seconds)
}
