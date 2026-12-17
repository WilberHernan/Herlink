/**
 * Title and author overrides built on yt-dlp's `--parse-metadata`.
 *
 * yt-dlp reads `--parse-metadata FROM:TO` as `FROM` (an output template) parsed
 * with the regex made from `TO`. To force a literal value into a field, the
 * value sits on the FROM side behind a leading space (so it is not treated as a
 * field name), the TO side is ` %(field)s` (space + capture-everything), and two
 * characters must be escaped:
 *   - `%` -> `%%`, or `%(...)s` in the title would be expanded from the video;
 *   - `:` -> `\:`, or yt-dlp would split the value at the colon.
 * Backslashes are left alone: yt-dlp only unescapes `\:` once, which round-trips
 * a literal backslash before a colon. Newlines are rejected because the capture
 * regex (`.+` without DOTALL) would truncate the value at the first one.
 */

export type MetadataField = 'title' | 'author'

// `title` drives the filename and is the embedded title fallback; `meta_title`
// wins over a video's `track` field when the file metadata is written.
// Author only touches the embedded tag, never the filename.
const TARGETS: Record<MetadataField, string[]> = {
  title: ['title', 'meta_title'],
  author: ['meta_artist'],
}

export function escapeParseMetadataLiteral(value: string): string {
  return value.replace(/%/g, '%%').replace(/:/g, '\\:')
}

export function parseMetadataLiteralArgs(field: MetadataField, value: string): string[] {
  const literal = ` ${escapeParseMetadataLiteral(value)}`
  return TARGETS[field].flatMap(target => ['--parse-metadata', `${literal}: %(${target})s`])
}

export function buildMetadataEditArgs(opts: {title?: string; author?: string}): string[] {
  return [
    ...(opts.title === undefined ? [] : parseMetadataLiteralArgs('title', opts.title)),
    ...(opts.author === undefined ? [] : parseMetadataLiteralArgs('author', opts.author)),
  ]
}

export type MetadataValueError = 'empty' | 'control'

export function validateMetadataValue(value: string): MetadataValueError | undefined {
  if (value.trim() === '') return 'empty'
  if (/[\r\n\0]/.test(value)) return 'control'
  return undefined
}
