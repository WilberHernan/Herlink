import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

/**
 * Minimal extra-argument passthrough: hand yt-dlp flags herlink does not model.
 *
 * Two entry points, deliberately small:
 *  - `--arg <value>`  repeatable, appended verbatim, for one-off flags
 *  - `--template <n>` a named arg list from ~/.config/herlink/templates.json
 *
 * Why a file and not a flag that takes a whole string: yt-dlp arguments carry
 * values with spaces and quotes, and shell-splitting a user string is how
 * injection bugs and mystery failures are born. A JSON array keeps every element
 * exactly as written.
 *
 * Read at call time, never at module load, so tests can point HOME elsewhere
 * (the convention termux.ts, clipboard.ts and history.ts all follow).
 */
export function templatesFilePath(): string {
  return path.join(os.homedir(), '.config', 'herlink', 'templates.json')
}

export type Templates = Record<string, string[]>

/**
 * Load the template file. A missing file is not an error: it only means the user
 * has not created any, and `--template` is optional. Malformed content IS an
 * error, because silently ignoring a broken config is how a user ends up
 * wondering why their template "does nothing".
 */
export async function loadTemplates(): Promise<{templates: Templates} | {error: string}> {
  const file = templatesFilePath()
  let raw: string
  try {
    raw = await fs.readFile(file, 'utf8')
  } catch {
    return {templates: {}}
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    return {
      error: `${file} no es JSON válido (${error instanceof Error ? error.message : String(error)})`,
    }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {error: `${file} debe ser un objeto con la forma {"nombre": ["--flag", "valor"]}`}
  }
  const templates: Templates = {}
  for (const [name, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
      return {error: `${file}: el template "${name}" debe ser una lista de textos`}
    }
    templates[name] = value as string[]
  }
  return {templates}
}

/**
 * Validate a user-supplied extra argument.
 *
 * A raw argv element is never shell-interpreted, so the only real hazards are
 * confusing yt-dlp's positional parsing (a bare token becomes another URL) and
 * options that would silently undo herlink's own behaviour. Both are worth a
 * parse-time error; silently losing a download to a typo is the failure mode
 * this whole feature has to avoid.
 */
const DANGEROUS_EXTRA = new Map<string, string>([
  ['-o', 'herlink ya define la carpeta de destino con -o'],
  ['--output', 'herlink ya define la carpeta de destino con -o'],
  // P1: the four entries below were NOT blocked at first and each one is a
  // bypass of a rule above or beside it. Audited by passing each one through
  // validateExtraArg, not by reading this list.
  ['-P', 'herlink ya define la carpeta de destino con -o; --paths la cambiaría igual'],
  ['--paths', 'herlink ya define la carpeta de destino con -o; --paths la cambiaría igual'],
  // outtmpl and -o write the SAME dest, and the later occurrence wins, so
  // --output-template silently replaces herlink's naming too
  [
    '--output-template',
    'herlink ya define el nombre de archivo con -o; --output-template escribiría en el mismo destino',
  ],
  // the widest bypass of all: a different config file can set any option at all
  ['--config-location', 'apuntaría a otra configuración de yt-dlp, que puede setear cualquier opción'],
  ['--config-locations', 'apuntaría a otra configuración de yt-dlp, que puede setear cualquier opción'],
  ['-i', 'usa --sponsorblock-remove para quitar tramos, no -i'],
  ['--ignore-errors', 'rompería la señal de error que herlink usa para reportar fallas'],
  ['--abort-on-error', 'haría abortar toda la playlist por un video caído'],
  ['--no-abort-on-error', 'herlink ya lo define en las descargas de playlist'],
  ['--playlist-start', 'herlink maneja la ventana de entradas de playlist'],
  ['--playlist-end', 'herlink maneja la ventana de entradas de playlist'],
  ['--print', 'herlink lee el filepath con su propio --print after_move:filepath'],
  ['--progress-template', 'herlink parsea su propio template de progreso'],
  ['--no-quiet', 'herlink necesita la salida humana para detectar merges y formatos'],
  // REQ-032: herlink owns the downloader choice now that --aria2c exists, and
  // an override would skip the availability check AND the "no live progress"
  // notice that comes with an external downloader — the user would get neither
  // the hint about installing aria2c nor the warning that the bar freezes.
  ['--downloader', 'herlink elige el downloader con --aria2c; pasarlo por acá saltaría el aviso de progreso'],
  ['--external-downloader', 'herlink elige el downloader con --aria2c; pasarlo por acá saltaría el aviso de progreso'],
  ['--downloader-args', 'los args del downloader van con --aria2c; usá --arg para pasar flags simples'],
  ['--external-downloader-args', 'los args del downloader van con --aria2c; usá --arg para pasar flags simples'],
])

export function validateExtraArg(value: string): {value: string} | {error: string} {
  if (value === '') return {error: '--arg necesita un valor'}
  // One --arg is exactly one argv element, and it must start with a dash.
  // A bare token after the url would be read by yt-dlp as a SECOND url, which
  // is the confusing way to lose a download. An option that takes its own value
  // therefore uses the `=` form — optparse supports --opt=value natively, so
  // "--arg --user-agent=Mozilla/5.0" arrives as one element with nothing to
  // guess. Templates are the escape hatch for lists that need separate tokens.
  if (!value.startsWith('-')) {
    return {
      error: `--arg necesita un valor que empiece con "-", no "${value}" (un texto suelto sería otra url — si es el valor de una opción, usá --arg --esa-opción="${value}")`,
    }
  }
  const flag = value.split('=')[0]!
  const conflict = DANGEROUS_EXTRA.get(flag)
  if (conflict) return {error: `--arg "${flag}" no se puede usar: ${conflict}`}
  return {value}
}

/**
 * Validate the argument list of a selected template.
 *
 * Templates are lists, not single elements, so a bare token is legal there
 * ("-f", "bestaudio" is the normal shape) and validateExtraArg does not apply.
 * The blocklist check does: a template is a file the user can edit by hand and
 * come back to, and a blocked option sitting in it is exactly the silent
 * surprise this feature must not have. Only dash-prefixed elements are checked.
 */
export function validateTemplateArgs(name: string, args: string[]): {args: string[]} | {error: string} {
  for (const element of args) {
    if (!element.startsWith('-')) continue // a value, not an option
    const flag = element.split('=')[0]!
    const conflict = DANGEROUS_EXTRA.get(flag)
    if (conflict) {
      return {
        error: `el template "${name}" usa "${flag}", que no se puede usar: ${conflict}`,
      }
    }
  }
  return {args}
}

/**
 * Resolve the final extra-argument list: template first, then --arg.
 *
 * Order matters and is deliberate — yt-dlp's optparse lets a later occurrence
 * win for store-style options, so an explicit --arg can override what a
 * template set, which is the useful relationship. herlink's own flags are
 * emitted before either, so a template can never silently rewrite the resume,
 * retry or playlist behaviour this app depends on.
 */
export function resolveExtraArgs(template: string[] | undefined, args: string[] | undefined): string[] {
  return [...(template ?? []), ...(args ?? [])]
}
