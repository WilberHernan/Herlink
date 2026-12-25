import os from 'node:os'
import {runScriptable, type QueueDeps} from './queue.js'
import {isProbablyUrl} from './platforms.js'
import {shortenPath} from './format.js'
import {isLocale, setActiveLocale, t, type Locale} from './i18n.js'
import {
  addSubscription,
  loadSubscriptions,
  recordSeen,
  removeSubscription,
  type SubscriptionItem,
} from './subscriptions.js'
import {acquireWakeLock, isTermux, releaseWakeLock, resolveOutDir} from './termux.js'
import {
  effectiveNoUpdate,
  ensureYtDlp,
  isBundledBinary,
  maybeSelfUpdate,
  probePlaylistEntries,
  resolveJsRuntime,
  type PlaylistEntryInfo,
} from './ytdlp.js'

/**
 * `herlink watch` is a plain subcommand like doctor and backup: it never
 * loads Ink. Adding a watch seeds what is already there as seen, so the
 * first check only reports what arrives later; a check that only reports
 * marks nothing seen, and a downloading check marks each video seen only
 * when its download finishes — a failure is simply news again next time.
 * There is no built-in scheduler on purpose: cron pointing at
 * `watch check --download` is the schedule, the same way retry --all is.
 */
export type WatchDeps = {
  probeEntries?: typeof probePlaylistEntries
  queueDeps?: QueueDeps
  /** Skip engine resolution entirely (tests inject fakes for both probes). */
  ytdlp?: string
}

function usage(): string {
  return `herlink watch\n  ${t('watch.usage')}`
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Entries whose id is not in the seen set yet. Pure so the diff is testable. */
export function freshWatchEntries(
  entries: readonly PlaylistEntryInfo[],
  seen: readonly string[],
): PlaylistEntryInfo[] {
  const known = new Set(seen)
  return entries.filter(entry => !known.has(entry.id))
}

async function resolveEngine(
  deps: WatchDeps,
): Promise<{ytdlp: string; jsRuntime?: string; noUpdate: boolean}> {
  if (deps.ytdlp) return {ytdlp: deps.ytdlp, noUpdate: false}
  const ytdlp = await ensureYtDlp(status => console.error(status))
  const bundled = isBundledBinary(ytdlp)
  const noUpdate = effectiveNoUpdate(false, ytdlp)
  if (bundled) await maybeSelfUpdate(ytdlp, status => console.error(status))
  const jsRuntime = (await resolveJsRuntime(ytdlp)).arg
  return {ytdlp, jsRuntime, noUpdate}
}

async function loadWatchlist(): Promise<SubscriptionItem[]> {
  const loaded = await loadSubscriptions()
  if (loaded.notice) {
    const key = loaded.notice.kind === 'quarantined' ? 'watch.corruptNotice' : 'watch.unreadableNotice'
    console.error(t(key, {path: shortenPath(loaded.notice.path, os.homedir(), 60)}))
  }
  return loaded.state.items
}

export async function runWatchCommand(
  argv: string[],
  locale: Locale,
  deps: WatchDeps = {},
): Promise<number> {
  const explicitLang = argv.find(arg => arg.startsWith('--lang='))?.slice('--lang='.length)
  if (explicitLang && isLocale(explicitLang)) setActiveLocale(explicitLang)
  else setActiveLocale(locale)

  const withoutLang = argv.filter(arg => !arg.startsWith('--lang='))
  const [command, ...tail] = withoutLang
  const probeEntries = deps.probeEntries ?? probePlaylistEntries

  if (command === 'list') {
    if (tail.length > 0) {
      console.error(usage())
      return 1
    }
    const items = await loadWatchlist()
    if (items.length === 0) {
      console.log(t('watch.none'))
      return 0
    }
    for (const item of items) {
      console.log(
        t('watch.listItem', {title: item.title, url: item.url}) +
          (item.format === 'mp3' ? t('watch.mp3Tag') : ''),
      )
    }
    return 0
  }

  if (command === 'add') {
    // 9.3: --mp3/--best pick what a downloading check fetches for this watch
    // (a music channel as mp3, everything else best). Both together, or any
    // other flag, is a usage error — never a silent guess.
    const flags = tail.filter(arg => arg.startsWith('-'))
    const url = tail.find(arg => !arg.startsWith('-'))
    const badFlag = flags.some(flag => flag !== '--mp3' && flag !== '--best')
    const bothFormats = flags.includes('--mp3') && flags.includes('--best')
    if (url === undefined || tail.length !== flags.length + 1 || badFlag || bothFormats) {
      console.error(usage())
      return 1
    }
    if (!isProbablyUrl(url)) {
      console.error(`herlink: ${t('ui.notALink')}`)
      return 1
    }
    try {
      const {ytdlp, jsRuntime, noUpdate} = await resolveEngine(deps)
      const probed = await probeEntries(ytdlp, url, {jsRuntime, noUpdate})
      if (probed === undefined) {
        console.error(`herlink: ${t('watch.needsList')}`)
        return 1
      }
      if (probed.entries.length === 0) {
        console.error(`herlink: ${t('watch.emptyList')}`)
        return 1
      }
      const title = probed.title ?? url
      await addSubscription({
        url,
        title,
        addedAt: new Date().toISOString(),
        ...(flags.includes('--mp3') ? {format: 'mp3' as const} : {}),
        seen: probed.entries.map(entry => entry.id),
      })
      console.log(
        t('watch.added', {title, count: probed.entries.length}) +
          (flags.includes('--mp3') ? t('watch.mp3Tag') : ''),
      )
      return 0
    } catch (error) {
      console.error(`herlink: ${message(error)}`)
      return 1
    }
  }

  if (command === 'remove') {
    const url = tail[0]
    if (tail.length !== 1 || url === undefined) {
      console.error(usage())
      return 1
    }
    const items = await loadWatchlist()
    const found = items.find(item => item.url === url)
    if (!found || !(await removeSubscription(url))) {
      console.error(`herlink: ${t('watch.notFound', {url})}`)
      return 1
    }
    console.log(t('watch.removed', {title: found.title}))
    return 0
  }

  if (command === 'check') {
    const download = tail.includes('--download')
    if (tail.some(arg => arg !== '--download')) {
      console.error(usage())
      return 1
    }
    const items = await loadWatchlist()
    if (items.length === 0) {
      console.log(t('watch.none'))
      return 0
    }
    let failed = false
    try {
      const {ytdlp, jsRuntime, noUpdate} = await resolveEngine(deps)
      const outDir = download ? (await resolveOutDir()).dir : ''
      const wakelock = download && isTermux() ? acquireWakeLock() : false
      for (const item of items) {
        let fresh: PlaylistEntryInfo[]
        try {
          const probed = await probeEntries(ytdlp, item.url, {jsRuntime, noUpdate})
          fresh = probed === undefined ? [] : freshWatchEntries(probed.entries, item.seen)
        } catch (error) {
          console.error(`✗ ${item.title} — ${message(error)}`)
          failed = true
          continue
        }
        const at = new Date().toISOString()
        if (fresh.length === 0) {
          await recordSeen(item.url, [], at)
          console.log(t('watch.noNew', {title: item.title}))
          continue
        }
        console.log(t('watch.newCount', {count: fresh.length, title: item.title}))
        if (!download) {
          await recordSeen(item.url, [], at)
          continue
        }
        const idByUrl = new Map(fresh.map(entry => [entry.url, entry.id]))
        const downloadedIds: string[] = []
        const outcome = await runScriptable(
          ytdlp,
          fresh.map(entry => ({url: entry.url})),
          {
            outDir,
            scriptable: item.format === 'mp3' ? 'mp3' : 'best',
            jsRuntime,
            noUpdate,
            onItemSettled: (settled, result) => {
              if (result.status !== 'done') return
              const id = idByUrl.get(settled.url)
              if (id !== undefined) downloadedIds.push(id)
            },
          },
          deps.queueDeps,
        )
        await recordSeen(item.url, downloadedIds, at)
        if (outcome.errors.length > 0 || outcome.cancelled || outcome.networkHold) failed = true
      }
      if (wakelock) releaseWakeLock()
    } catch (error) {
      console.error(`herlink: ${message(error)}`)
      return 1
    }
    return failed ? 1 : 0
  }

  console.error(usage())
  return 1
}
