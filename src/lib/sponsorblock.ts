/**
 * SponsorBlock support, restricted to what a YouTube downloader actually needs.
 *
 * The category list and the two aliases are taken from yt-dlp's own
 * SponsorBlockPP (yt_dlp/postprocessor/sponsorblock.py) so herlink never drifts
 * from what the postprocessor accepts — an unknown category is a hard parse
 * error here instead of a yt-dlp failure ten seconds into a download.
 */

/**
 * Every category SponsorBlock can report, with the human label herlink shows.
 * Mirrors SponsorBlockPP.CATEGORIES.
 */
export const SPONSORBLOCK_CATEGORIES = {
  sponsor: 'Patrocinio',
  intro: 'Intro',
  outro: 'Outro / créditos',
  selfpromo: 'Autopromoción',
  preview: 'Avance / resumen',
  filler: 'Ramble',
  interaction: 'Recordatorio de interacción',
  music_offtopic: 'Tramo sin música',
  hook: 'Gancho / saludo',
  poi_highlight: 'Momentos destacados',
  chapter: 'Capítulo',
} as const

export type SponsorBlockCategory = keyof typeof SPONSORBLOCK_CATEGORIES

/**
 * Categories `--sponsorblock-remove` refuses: they are markers, not cuttable
 * segments (SponsorBlockPP.NON_SKIPPABLE_CATEGORIES). They stay valid for
 * --sponsorblock-mark, which only writes chapters.
 */
export const SPONSORBLOCK_NON_SKIPPABLE: readonly SponsorBlockCategory[] = ['poi_highlight', 'chapter']

/**
 * Why "filler" is left out of the default. yt-dlp's own option help says it
 * plainly: "The filler category is very aggressive. It is strongly recommended
 * to not use this in a client by default" — it cuts dead air that many people
 * want kept. The alias mirrors yt-dlp's own `default`.
 */
export const SPONSORBLOCK_REMOVE_DEFAULT = 'all,-filler'
export const SPONSORBLOCK_MARK_DEFAULT = 'all'

/**
 * Parse a category list for --sponsorblock-remove / --sponsorblock-mark.
 *
 * Accepts the same syntax as yt-dlp: comma-separated, `all` expands to every
 * category valid for the mode, `default` expands to yt-dlp's own default, and a
 * `-` prefix excludes.
 *
 * Returns the value yt-dlp expects, or an error message the CLI can print —
 * rejecting a typo here is the whole point, since the alternative is a failure
 * the user only sees after the format picker closes.
 */
export function parseSponsorBlockCategories(
  raw: string | undefined,
  mode: 'remove' | 'mark',
): {value: string} | {error: string} {
  // an absent value means the mode's default, matching the optional-value
  // pattern --subs already uses
  const input = (raw ?? (mode === 'remove' ? SPONSORBLOCK_REMOVE_DEFAULT : SPONSORBLOCK_MARK_DEFAULT)).trim()
  if (input === '') {
    return {error: `--sponsorblock-${mode} necesita al menos una categoría (o quitá el flag)`}
  }

  const allowed: readonly SponsorBlockCategory[] = Object.keys(SPONSORBLOCK_CATEGORIES) as SponsorBlockCategory[]
  const permitted = mode === 'remove' ? allowed.filter(c => !SPONSORBLOCK_NON_SKIPPABLE.includes(c)) : allowed

  const unknown: string[] = []
  // inclusions and exclusions are collected SEPARATELY and subtracted at the
  // end. Skipping a "-" token in place would silently drop it: in
  // "all,-filler" the `all` has already expanded every category by the time the
  // exclusion is read, so there is nothing left to remove it from.
  const included = new Set<string>()
  const excluded = new Set<string>()

  const expand = (name: string) => {
    if (name === 'all') {
      for (const category of permitted) included.add(category)
      return
    }
    if (name === 'default') {
      // yt-dlp's `default` differs per mode; mirror it rather than inventing
      const preset = mode === 'remove' ? SPONSORBLOCK_REMOVE_DEFAULT : SPONSORBLOCK_MARK_DEFAULT
      for (const part of preset.split(',')) {
        if (part.startsWith('-')) excluded.add(part.slice(1))
        else expand(part)
      }
      return
    }
    if (!allowed.includes(name as SponsorBlockCategory)) {
      unknown.push(name)
      return
    }
    if (!permitted.includes(name as SponsorBlockCategory)) {
      // valid category, wrong mode: poi_highlight/chapter cannot be removed
      return
    }
    included.add(name)
  }

  for (const token of input.split(',')) {
    const name = token.trim().toLowerCase()
    if (name === '') continue
    if (name.startsWith('-')) {
      const target = name.slice(1)
      if (target !== 'all' && !permitted.includes(target as SponsorBlockCategory)) {
        unknown.push(target)
        continue
      }
      if (target === 'all') for (const category of permitted) excluded.add(category)
      else excluded.add(target)
      continue
    }
    if (name === 'all' || name === 'default') {
      expand(name)
      continue
    }
    // a valid category that this mode cannot use is an error, not a silent skip
    if (allowed.includes(name as SponsorBlockCategory) && !permitted.includes(name as SponsorBlockCategory)) {
      return {
        error: `--sponsorblock-remove no acepta "${name}" (${SPONSORBLOCK_CATEGORIES[name as SponsorBlockCategory]}) — solo se pueden quitar ${
          SPONSORBLOCK_NON_SKIPPABLE.map(c => `"${c}"`).join(' y ')
        }, que no son tramos cortables. Usá --sponsorblock-mark para marcarlos.`,
      }
    }
    expand(name)
  }

  if (unknown.length > 0) {
    return {
      error: `categoría de SponsorBlock desconocida: ${unknown.join(', ')} — disponibles: ${permitted.join(', ')}`,
    }
  }

  // order follows the canonical list, not the user's typing order, so the same
  // set always produces the same argv
  const value = permitted.filter(category => included.has(category) && !excluded.has(category))
  if (value.length === 0) {
    return {error: `--sponsorblock-${mode} quedó sin categorías: "${input}" solo excluía todo`}
  }
  return {value: value.join(',')}
}

/** The human sentence the CLI help and the README use for a mode. */
export function describeSponsorBlock(
  mode: 'remove' | 'mark',
  value: string,
): string {
  const names = value.split(',').filter(Boolean)
  const labels = names.map(name => SPONSORBLOCK_CATEGORIES[name as SponsorBlockCategory] ?? name)
  const verb = mode === 'remove' ? 'corta' : 'marca'
  return `${verb} ${labels.length === 1 ? labels[0]! : `${labels.slice(0, -1).join(', ')} y ${labels.at(-1)}`}`
}
