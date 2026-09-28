import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

/**
 * Persistent herlink settings (REQ-031).
 *
 * Separate from templates.json on purpose: templates are argument LISTS the user
 * assembles per download, this is herlink's own configuration. Keeping them apart
 * means a broken template never costs the user their settings, and vice versa.
 *
 * Read at call time, never at module load, so tests can point HOME elsewhere —
 * the convention termux.ts, clipboard.ts, history.ts and extra-args.ts follow.
 */
export function configFilePath(): string {
  return path.join(os.homedir(), '.config', 'herlink', 'config.json')
}

export type HerlinkConfig = {
  /** Filename pattern without the extension; see filename-template.ts. */
  filenameTemplate?: string
}

export async function loadConfig(): Promise<{config: HerlinkConfig} | {error: string}> {
  const file = configFilePath()
  let raw: string
  try {
    raw = await fs.readFile(file, 'utf8')
  } catch {
    // no config yet is the normal state, not a failure
    return {config: {}}
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    return {error: `${file} no es JSON válido (${error instanceof Error ? error.message : String(error)})`}
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {error: `${file} debe ser un objeto, por ejemplo {"filenameTemplate": "%(title)s"}`}
  }
  const {filenameTemplate} = parsed as Record<string, unknown>
  if (filenameTemplate !== undefined && typeof filenameTemplate !== 'string') {
    return {error: `${file}: "filenameTemplate" debe ser un texto`}
  }
  return {config: filenameTemplate === undefined ? {} : {filenameTemplate: filenameTemplate as string}}
}
