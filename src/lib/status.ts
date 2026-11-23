import {getActiveLocale, t, type Locale} from './i18n.js'
import type {ItemStateStatus} from './queue.js'
import type {PostprocessStage} from './ytdlp.js'

/**
 * The words and glyphs a row's state is allowed to use. Shared by the
 * downloads screen and the background tray: two surfaces showing the same job
 * must not invent two vocabularies for it.
 */
const STATUS_KEY: Record<ItemStateStatus, Parameters<typeof t>[0] | undefined> = {
  queued: 'status.queued',
  probing: 'status.probing',
  picking: 'status.picking',
  downloading: 'status.downloading',
  processing: 'status.processing',
  refreshing: 'status.refreshing',
  'audio-fallback': 'status.audioFallback',
  done: undefined,
  error: undefined,
  cancelled: 'status.cancelled',
}

const STATUS_GLYPH: Partial<Record<ItemStateStatus, string>> = {done: '✓', error: '✗'}

const STAGE_KEY: Record<PostprocessStage, Parameters<typeof t>[0]> = {
  merge: 'status.stage.merge',
  audio: 'status.stage.audio',
  metadata: 'status.stage.metadata',
  thumbnail: 'status.stage.thumbnail',
  subtitles: 'status.stage.subtitles',
  fixup: 'status.stage.fixup',
  move: 'status.stage.move',
  other: 'status.stage.other',
  finalizing: 'status.stage.finalizing',
}

export function statusLabel(status: ItemStateStatus, locale: Locale = getActiveLocale()): string {
  const key = STATUS_KEY[status]
  return key ? t(key, undefined, locale) : (STATUS_GLYPH[status] ?? '')
}

/** The specific post-processing phase, in the same vocabulary as the row status. */
export function stageLabel(stage: PostprocessStage, locale: Locale = getActiveLocale()): string {
  return t(STAGE_KEY[stage], undefined, locale)
}

/** A job still doing work: the tray animates these and only these. */
export function isWorking(status: ItemStateStatus): boolean {
  return status === 'downloading' || status === 'probing' || status === 'processing' || status === 'picking'
}

/** A job that will never move again — done, failed or cancelled. */
export function isFinished(status: ItemStateStatus): boolean {
  return status === 'done' || status === 'error' || status === 'cancelled'
}
