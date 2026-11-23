import path from 'node:path'

import {t} from './i18n.js'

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

const FAT_LITERAL_CHARS = /[<>"|?*:]/
const FAT_DEVICE_NAME = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i

/**
 * FAT32/exFAT reject these characters and device names in long file names
 * (Microsoft Learn, "Naming Files, Paths, and Namespaces"; exFAT spec Table 35).
 * Only the literal part of a template is inspected: yt-dlp field specs such as
 * `%(duration>%H:%M:%S)s` legitimately contain ':' and '.' inside %(…).
 * Expanded metadata is sanitized by yt-dlp itself, which already forces
 * --restrict-filenames for Termux shared storage.
 */
function fatNameIssue(template: string): 'char' | 'device' | 'trailing' | undefined {
  const literal = template.split(/%\([^)]*\)/).join('')
  if (FAT_LITERAL_CHARS.test(literal)) return 'char'
  const leading = template.split(/%\(/)[0].replace(/[. ]+$/, '')
  if (FAT_DEVICE_NAME.test(leading)) return 'device'
  if (template.endsWith('.')) return 'trailing'
  return undefined
}

/**
 * A template is a filename, not a path. These are hard errors: each one either
 * escapes the destination directory or produces a name no filesystem accepts.
 */
export function validateFilenameTemplate(raw: string): {template: string} | {error: string} {
  const template = raw.trim()
  if (template === '') {
    return {error: t('ft.empty')}
  }
  if (template.includes('/') || template.includes('\\')) {
    return {error: t('ft.slash')}
  }
  if (template === '.' || template === '..' || template.startsWith('..')) {
    return {error: t('ft.dot')}
  }
  if (/^[A-Za-z]:/.test(template)) {
    return {error: t('ft.drive')}
  }
  // NUL and the C0 controls are not representable in a filename
  if (/[\u0000-\u001f\u007f]/.test(template)) {
    return {error: t('ft.control')}
  }
  const fatIssue = fatNameIssue(template)
  if (fatIssue === 'char') return {error: t('ft.fatChar')}
  if (fatIssue === 'device') return {error: t('ft.fatDevice')}
  if (fatIssue === 'trailing') return {error: t('ft.fatTrailing')}
  if (template.length > 200) {
    return {error: t('ft.long')}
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
    return t('ft.warnNoField', {template})
  }
  if (/%\(ext\)/.test(template)) {
    return t('ft.warnExt')
  }
  if (kind === 'video' && !/%\(height\)/.test(template)) {
    return t('ft.warnHeight')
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
