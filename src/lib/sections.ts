/** Local mirror of yt-dlp's --download-sections grammar.
 *
 * yt-dlp compiles the grammar in yt_dlp/__init__.py (parse_chapters). The shape
 * of a time range is worth checking here: a typo otherwise survives the whole
 * picker and fails as a Python ValueError with a stack trace after the user
 * has already chosen a format. Timestamp *values* are deliberately permissive
 * below and stay authoritative in yt-dlp's parse_duration, which also accepts
 * ISO-8601 and unit suffixes we do not want to reimplement and drift from.
 */

export type SectionReason = 'empty' | 'malformedRange' | 'negativeInfiniteEnd' | 'badTimestamp'

export type SectionCheck = {ok: true} | {ok: false; reason: SectionReason}

// yt-dlp: (?:(start_sign -?)(start [^-]+))? \s*-\s* (?:(end_sign -?)(end [^-]+))?
const RANGE = /^(?:(-?)([^-]+))?\s*-\s*(?:(-?)([^-]+))?$/

// The three families parse_duration accepts: clock ("10", "1:10", "1:2:03.5"),
// unit suffixes ("1h", "30m", "1h30m", "1.5hours") and ISO-8601 ("PT1H30M").
const CLOCK = /^\d+(?::\d+){0,3}(?:[.:]\d+)?Z?$/i
const UNITS =
  /^(?:\d+(?:\.\d+)?\s*(?:years?|y|months?|mo|weeks?|w|days?|d|hours?|hrs?|h|minutes?|mins?\.?|m|seconds?|secs?|s)(?:\s*,?\s*)?)+Z?$/i
const ISO = /^P(?:\d+[ymwd])*(?:T(?:\d+(?:\.\d+)?[hms])*)?Z?$/i

function validTimestamp(token: string): boolean {
  if (token === 'inf' || token === 'infinite') return true
  return CLOCK.test(token) || UNITS.test(token) || ISO.test(token)
}

export function checkSection(value: string): SectionCheck {
  if (value === '') return {ok: false, reason: 'empty'}
  // yt-dlp's advanced special case: take the window from the URL metadata.
  if (value === '*from-url') return {ok: true}
  // Without '*' it is a chapter-title regex; yt-dlp compiles it with Python's
  // re, whose syntax is not JavaScript's, so compiling it here would reject
  // perfectly valid patterns.
  if (!value.startsWith('*')) return {ok: true}

  for (const raw of value.slice(1).split(',')) {
    const range = raw.trim()
    // yt-dlp excludes the bare '-' before running the fullmatch.
    if (range === '-') return {ok: false, reason: 'malformedRange'}
    const match = RANGE.exec(range)
    if (!match) return {ok: false, reason: 'malformedRange'}
    const [, , start, endSign, end] = match
    if (endSign === '-' && (end === 'inf' || end === 'infinite')) {
      return {ok: false, reason: 'negativeInfiniteEnd'}
    }
    if (start !== undefined && !validTimestamp(start)) return {ok: false, reason: 'badTimestamp'}
    if (end !== undefined && !validTimestamp(end)) return {ok: false, reason: 'badTimestamp'}
  }
  return {ok: true}
}
