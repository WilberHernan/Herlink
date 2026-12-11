import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {redactDiagnosticText} from './redact.js'

export const LOG_MAX_BYTES = 1024 * 1024
export const LOG_ROTATIONS = 3

export type LogEntry = {
  at: string
  level: 'error' | 'info'
  message: string
}

export function logFilePath(): string {
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local')
    return path.join(base, 'herlink', 'state', 'herlink.log')
  }
  return path.join(os.homedir(), '.local', 'state', 'herlink', 'herlink.log')
}

function rotatedPath(file: string, index: number): string {
  return `${file}.${index}`
}

async function fileSize(file: string): Promise<number> {
  try {
    return (await fs.stat(file)).size
  } catch {
    return 0
  }
}

async function rotateIfNeeded(file: string): Promise<void> {
  const size = await fileSize(file)
  if (size < LOG_MAX_BYTES) return
  for (let i = LOG_ROTATIONS - 1; i >= 1; i--) {
    await fs.rm(rotatedPath(file, i + 1), {force: true}).catch(() => {})
    await fs.rename(rotatedPath(file, i), rotatedPath(file, i + 1)).catch(() => {})
  }
  await fs.rm(rotatedPath(file, 1), {force: true}).catch(() => {})
  await fs.rename(file, rotatedPath(file, 1)).catch(() => {})
}

export async function appendLog(entry: LogEntry): Promise<void> {
  const file = logFilePath()
  const safe: LogEntry = {
    at: entry.at,
    level: entry.level,
    message: redactDiagnosticText(entry.message).slice(0, 2000),
  }
  const line = `${JSON.stringify(safe)}\n`
  try {
    await fs.mkdir(path.dirname(file), {recursive: true, mode: 0o700})
    await rotateIfNeeded(file)
    await fs.appendFile(file, line, {encoding: 'utf8', mode: 0o600})
    await fs.chmod(file, 0o600).catch(() => {})
  } catch {
    // Best-effort: diagnostics must never break the app.
  }
}

export async function logError(message: string): Promise<void> {
  await appendLog({at: new Date().toISOString(), level: 'error', message})
}

export async function readRecentLogEntries(limit = 20): Promise<LogEntry[]> {
  const file = logFilePath()
  const files = [file]
  for (let i = 1; i <= LOG_ROTATIONS; i++) files.push(rotatedPath(file, i))
  const lines: string[] = []
  for (const candidate of files) {
    let raw = ''
    try {
      raw = await fs.readFile(candidate, 'utf8')
    } catch {
      continue
    }
    const chunk = raw.split('\n').filter(Boolean)
    lines.push(...chunk)
    if (lines.length >= limit * 4) break
  }
  const entries: LogEntry[] = []
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line) as Partial<LogEntry>
      if ((parsed.level === 'error' || parsed.level === 'info') && typeof parsed.at === 'string' && typeof parsed.message === 'string') {
        entries.push({at: parsed.at, level: parsed.level, message: parsed.message})
      }
    } catch {
      // ignore malformed lines
    }
  }
  return entries.slice(-limit)
}

export async function readRecentErrors(limit = 10): Promise<LogEntry[]> {
  const entries = await readRecentLogEntries(limit * 4)
  return entries.filter(entry => entry.level === 'error').slice(-limit)
}
