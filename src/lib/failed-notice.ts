import {t, type Locale} from './i18n.js'
import type {FailedNotice} from './failed.js'

/**
 * The one startup sentence for a failed history that did not load. Mirrors
 * the queue notice, with its own wording: "the queue" would be a lie.
 */
export function failedNoticeText(notice: FailedNotice, shownPath: string, locale?: Locale): string {
  const key = notice.kind === 'quarantined' ? 'failed.corruptNotice' : 'failed.unreadableNotice'
  return t(key, {path: shownPath}, locale)
}
