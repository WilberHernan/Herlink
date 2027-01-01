import {canAutoUpdate, updateCommand, type InstallMethod, type LatestRelease} from './app-update.js'
import {wrapText} from './format.js'
import {getActiveLocale, t, type Locale} from './i18n.js'

/**
 * The update screen's copy model.
 *
 * The screen itself is stateful (a check can be running, fail, or find a
 * release), but every word it shows follows from those four facts and the
 * install method. Keeping that mapping here means the copy is testable before
 * ink draws a frame — the same reason the about document lives outside React.
 */

export type UpdateScreenState =
  | {kind: 'checking'}
  | {kind: 'available'; release: LatestRelease}
  | {kind: 'current'}
  | {kind: 'skipped'; reason: 'no-update' | 'offline' | 'wifi-only' | 'failed'}

/** Which theme role the status line earns: news, success, a warning, or calm. */
export type UpdateTone = 'accent' | 'success' | 'warning' | 'muted'

export type UpdateView = {
  title: string
  current: string
  /** The one-line answer: checking, available, current, or why not. */
  message: string
  tone: UpdateTone
  method?: string
  command?: string
  /** The in-app apply offer (9.1): a question when idle, a refusal while busy. */
  apply?: {text: string; tone: 'accent' | 'warning'}
  release?: string
  note?: string
}

/** A wrapped row of the screen. The component only picks the ink. */
export type UpdateRole = 'title' | 'muted' | 'text' | 'accent' | 'success' | 'warning' | 'error'
export type UpdateLine = {text: string; role: UpdateRole; bold?: boolean}

/** Human name for the detected install method. Shared with `herlink update`. */
export function methodLabel(method: InstallMethod, locale: Locale = getActiveLocale()): string {
  if (method === 'git') return t('update.method.git', undefined, locale)
  if (method === 'npm-global') return t('update.method.npmGlobal', undefined, locale)
  if (method === 'portable') return t('update.method.portable', undefined, locale)
  if (method === 'scoop') return t('update.method.scoop', undefined, locale)
  if (method === 'winget') return t('update.method.winget', undefined, locale)
  return t('update.method.unknown', undefined, locale)
}

function toneFor(state: UpdateScreenState): UpdateTone {
  if (state.kind === 'available') return 'accent'
  if (state.kind === 'current') return 'success'
  if (state.kind === 'checking') return 'muted'
  // A failed check is worth a colour; offline and policy skips are just facts.
  return state.reason === 'failed' ? 'warning' : 'muted'
}

export function updateView(
  state: UpdateScreenState,
  currentVersion: string,
  method: InstallMethod,
  locale: Locale = getActiveLocale(),
  busyDownloads = false,
  platform: NodeJS.Platform = process.platform,
): UpdateView {
  const version = currentVersion || '—'
  const title = t('update.title', undefined, locale)
  const current = t('update.currentVersion', {version}, locale)
  const tone = toneFor(state)

  if (state.kind === 'checking') {
    return {title, current, message: t('update.checking', undefined, locale), tone}
  }
  if (state.kind === 'current') {
    return {title, current, message: t('update.current', {version}, locale), tone}
  }
  if (state.kind === 'skipped') {
    return {title, current, message: t(`update.skipped.${state.reason}`, undefined, locale), tone}
  }

  // A method herlink can update in place gets the apply offer instead of a
  // command to copy (9.1): the maintainer reversed the 2026-12-14 sit-out on
  // 2026-12-25 because copying commands is the friction users feel. While
  // downloads run the offer becomes a refusal — an update restarts the
  // process, and a restart must never eat a download in flight.
  if (canAutoUpdate(method, state.release, platform)) {
    return {
      title,
      current,
      message: t('update.available', {version: state.release.version}, locale),
      tone,
      method: t('update.method', {method: methodLabel(method, locale)}, locale),
      apply: busyDownloads
        ? {text: t('update.applyBusy', undefined, locale), tone: 'warning'}
        : {text: t('update.applyPrompt', undefined, locale), tone: 'accent'},
      release: t('update.releaseLink', {url: state.release.url}, locale),
      note: t('update.applyNote', undefined, locale),
    }
  }

  const planned = updateCommand(method, state.release.version)
  const command =
    planned === undefined
      ? t('update.commandUnknown', undefined, locale)
      : planned
          .split('\n')
          .map((line, index) => (index === 0 ? t('update.command', {command: line}, locale) : line))
          .join('\n')
  return {
    title,
    current,
    message: t('update.available', {version: state.release.version}, locale),
    tone,
    method: t('update.method', {method: methodLabel(method, locale)}, locale),
    command,
    release: t('update.releaseLink', {url: state.release.url}, locale),
    note: t('update.restart', undefined, locale),
  }
}

/** A release URL is one token; it either breaks or draws outside the column. */
function wrapHard(text: string, width: number): string[] {
  return wrapText(text, width).flatMap(line => {
    if (line.length <= width) return [line]
    const chunks: string[] = []
    for (let i = 0; i < line.length; i += width) chunks.push(line.slice(i, i + width))
    return chunks
  })
}

/**
 * The document, wrapped at the column width. A blank line separates each block
 * for the same reason the about page uses one: a paragraph is a block, and
 * letting its lines run together turns prose into a list.
 */
export function updateLines(view: UpdateView, width: number, notice?: string): UpdateLine[] {
  const rows: UpdateLine[] = []
  // every block wraps at the column width — title and message included: an
  // unwrapped line does not wrap at all, it truncates mid-word at phone width
  const addBlock = (text: string, role: UpdateRole, bold = false) => {
    if (rows.length > 0) rows.push({text: '', role: 'text'})
    for (const line of wrapHard(text, width)) {
      rows.push({text: line, role, ...(bold ? {bold: true} : {})})
    }
  }

  addBlock(view.title, 'title', true)
  addBlock(view.current, 'muted')
  addBlock(view.message, view.tone)
  if (view.method) addBlock(view.method, 'muted')
  if (view.command) {
    rows.push({text: '', role: 'text'})
    for (const raw of view.command.split('\n')) {
      for (const line of wrapHard(raw, width)) rows.push({text: line, role: 'accent'})
    }
  }
  if (view.apply) addBlock(view.apply.text, view.apply.tone, view.apply.tone === 'accent')
  if (view.release) addBlock(view.release, 'muted')
  if (view.note) addBlock(view.note, 'muted')
  if (notice) addBlock(`✗ ${notice}`, 'error')
  return rows
}
