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
  /**
   * Cobalt instance used as a fallback extractor for Facebook links (REQ-041).
   *
   * Optional and off until a token is supplied: the public instance rejects
   * unauthenticated requests, so herlink does not call it speculatively. See
   * facebook.ts for the measurement behind that.
   */
  cobalt?: {instance?: string; token?: string}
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
  const {filenameTemplate, cobalt} = parsed as Record<string, unknown>
  if (filenameTemplate !== undefined && typeof filenameTemplate !== 'string') {
    return {error: `${file}: "filenameTemplate" debe ser un texto`}
  }
  let parsedCobalt: {instance?: string; token?: string} | undefined
  if (cobalt !== undefined) {
    if (cobalt === null || typeof cobalt !== 'object' || Array.isArray(cobalt)) {
      return {error: `${file}: "cobalt" debe ser un objeto, por ejemplo {"instance": "https://api.cobalt.tools/", "token": "..."}`}
    }
    const {instance, token} = cobalt as Record<string, unknown>
    if (instance !== undefined && typeof instance !== 'string') {
      return {error: `${file}: "cobalt.instance" debe ser un texto`}
    }
    if (token !== undefined && typeof token !== 'string') {
      return {error: `${file}: "cobalt.token" debe ser un texto`}
    }
    parsedCobalt = {instance: instance as string | undefined, token: token as string | undefined}
  }
  return {
    config: {
      ...(filenameTemplate === undefined ? {} : {filenameTemplate: filenameTemplate as string}),
      ...(parsedCobalt === undefined ? {} : {cobalt: parsedCobalt}),
    },
  }
}
