import {t, type Locale} from './i18n.js'
import type {QueueNotice} from './queue-store.js'

/**
 * The one startup sentence for a queue that did not load.
 *
 * A quarantined file was physically moved aside, so the copy may say where it
 * went. An unreadable file was never moved; saying "moved" would be a lie and
 * would send the user looking for a file that is still where it was.
 */
export function queueNoticeText(notice: QueueNotice, shownPath: string, locale?: Locale): string {
  const key = notice.kind === 'quarantined' ? 'queue.corruptNotice' : 'queue.unreadableNotice'
  return t(key, {path: shownPath}, locale)
}
