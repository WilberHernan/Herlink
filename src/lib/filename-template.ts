import path from 'node:path'

/**
 * Filename templating, the filename half of yt-dlp's `-o` (REQ-031).
 *
 * herlink owns the destination directory and the extension; the user owns the
 * pattern in between. That split is deliberate: `-o` is already on the
 * blocklist for `--arg`, and letting a pattern re-specify a directory would
 * reopen the same hole. So a template is joined onto outDir and `.%(ext)s` is
 * appended, never supplied by the user.
 */

/** Unchanged behaviour when the user configures nothing. */
export const DEFAULT_VIDEO_TEMPLATE = '%(title).60s [%(height)sp]'
export const DEFAULT_AUDIO_TEMPLATE = '%(title).60s'

/**
 * A template is a filename, not a path. These are hard errors: each one either
 * escapes the destination directory or produces a name no filesystem accepts.
 */
export function validateFilenameTemplate(raw: string): {template: string} | {error: string} {
  const template = raw.trim()
  if (template === '') {
    return {error: '--filename-template no puede estar vacío — usá algo como "%(title)s [%(height)sp]"' }
  }
  if (template.includes('/') || template.includes('\\')) {
    return {
      error: `--filename-template no puede contener "/" ni "\\": es el nombre del archivo, no una ruta (la carpeta es la de -o)`,
    }
  }
  if (template === '.' || template === '..' || template.startsWith('..')) {
    return {error: '--filename-template no puede ser "." ni empezar con ".."'}
  }
  if (/^[A-Za-z]:/.test(template)) {
    return {error: '--filename-template no puede empezar con una letra de unidad (C:, D:…) — es un nombre, no una ruta'}
  }
  // NUL and the C0 controls are not representable in a filename
  if (/[\u0000-\u001f\u007f]/.test(template)) {
    return {error: '--filename-template no puede contener caracteres de control'}
  }
  if (template.length > 200) {
    return {error: '--filename-template es demasiado largo (máximo 200 caracteres)'}
  }
  return {template}
}

/**
 * Non-fatal advice about a template that is valid but probably not what the user
 * meant. Returned instead of thrown: a template that drops %(height) is still a
 * perfectly working download, it just collides when the same video is fetched at
 * two resolutions.
 */
export function templateWarning(template: string, kind: 'video' | 'audio'): string | undefined {
  const hasField = /%\([A-Za-z_][^)]*\)/.test(template)
  if (!hasField) {
    return `el template "${template}" no tiene ningún campo de yt-dlp (como %(title)s), así que todas las descargas van a terminar con el mismo nombre`
  }
  if (/%\(ext\)/.test(template)) {
    return 'el template ya trae %(ext)s y herlink agrega la extensión — vas a terminar con dos (archivo.mkv.mkv)'
  }
  if (kind === 'video' && !/%\(height\)/.test(template)) {
    return 'el template no incluye %(height)s: si bajás el mismo video en dos resoluciones, yt-dlp va a ver un choque de nombres y no va a descargar la segunda'
  }
  return undefined
}

/**
 * Compose the value for yt-dlp's `-o`: destination directory plus the pattern
 * plus the extension. `template` is the already-validated user pattern; when
 * absent, the kind's default is used so the no-config path is byte-identical to
 * what shipped before.
 */
export function buildOutputPath(outDir: string, kind: 'video' | 'audio', template?: string): string {
  const pattern =
    template ?? (kind === 'audio' ? DEFAULT_AUDIO_TEMPLATE : DEFAULT_VIDEO_TEMPLATE)
  return path.join(outDir, `${pattern}.%(ext)s`)
}
