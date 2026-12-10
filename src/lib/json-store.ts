import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * One JSON document on disk, with the durability rules this project relies on:
 * atomic temp-file + rename writes, an in-process serialization queue and a
 * cross-process lock file. The queue and the failed history are different
 * documents but the same problem, so the mechanics live here once.
 */

const LOCK_RETRY_MS = 20
const LOCK_TIMEOUT_MS = 4_000
const LOCK_STALE_MS = 2_000

export type JsonNotice = {kind: 'quarantined' | 'unreadable'; path: string}
export type JsonLoad<T> = {state: T; notice?: JsonNotice}

export type JsonStore<T> = {
  load: () => Promise<JsonLoad<T>>
  update: (mutate: (state: T) => T | void) => Promise<T>
  clear: () => Promise<void>
}

type JsonStoreOptions<T> = {
  /** Resolved at call time: tests flip $HOME between cases. */
  file: () => string
  empty: () => T
  /** Validate a whole document. Throws on anything that would not round-trip. */
  parse: (value: unknown) => T
  /** A mutable copy, so a mutator never edits the loaded state in place. */
  clone: (state: T) => T
  /** Used in the busy/unreadable errors, e.g. "queue store". */
  label: string
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function writeAtomic<T>(file: string, state: T): Promise<void> {
  const body = `${JSON.stringify(state, null, 2)}\n`
  const tmp = `${file}.${process.pid}-${Math.random().toString(16).slice(2)}.tmp`
  await fs.mkdir(path.dirname(file), {recursive: true, mode: 0o700})
  try {
    const handle = await fs.open(tmp, 'wx', 0o600)
    try {
      await handle.writeFile(body, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    await fs.rename(tmp, file)
    await fs.chmod(file, 0o600).catch(() => {})
  } catch (error) {
    await fs.rm(tmp, {force: true}).catch(() => {})
    throw error
  }
}

/** One lock per file; a stale lock is removed after LOCK_STALE_MS. */
async function withLock<T>(file: string, label: string, run: () => Promise<T>): Promise<T> {
  const lock = `${file}.lock`
  await fs.mkdir(path.dirname(file), {recursive: true})
  const started = Date.now()
  let handle: Awaited<ReturnType<typeof fs.open>>
  for (;;) {
    try {
      handle = await fs.open(lock, 'wx')
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      try {
        const stat = await fs.stat(lock)
        if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
          await fs.rm(lock, {force: true})
          continue
        }
      } catch {
        continue
      }
      if (Date.now() - started > LOCK_TIMEOUT_MS) throw new Error(`${label} is busy`)
      await delay(LOCK_RETRY_MS)
    }
  }
  try {
    return await run()
  } finally {
    await handle.close()
    await fs.rm(lock, {force: true}).catch(() => {})
  }
}

async function quarantine(file: string): Promise<JsonNotice> {
  const target = `${file}.corrupt-${Date.now()}`
  try {
    await fs.rename(file, target)
    return {kind: 'quarantined', path: target}
  } catch {
    return {kind: 'unreadable', path: file}
  }
}

export function createJsonStore<T>(options: JsonStoreOptions<T>): JsonStore<T> {
  // Same-process writers queue behind this; the lock covers other processes.
  let tail: Promise<unknown> = Promise.resolve()

  function serialize<R>(task: () => Promise<R>): Promise<R> {
    const next = tail.then(task, task)
    tail = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  async function readState(file: string): Promise<JsonLoad<T>> {
    let raw: string
    try {
      raw = await fs.readFile(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {state: options.empty()}
      return {state: options.empty(), notice: {kind: 'unreadable', path: file}}
    }
    try {
      return {state: options.parse(JSON.parse(raw))}
    } catch {
      return {state: options.empty(), notice: await quarantine(file)}
    }
  }

  return {
    load: () => readState(options.file()),
    update: mutate => {
      const file = options.file()
      return serialize(() =>
        withLock(file, options.label, async () => {
          const loaded = await readState(file)
          // A file we could not read cannot be merged: writing an empty draft
          // over it would delete data we never saw. Refuse and leave it intact.
          if (loaded.notice?.kind === 'unreadable') {
            throw new Error(`${options.label} is unreadable`)
          }
          const draft = options.clone(loaded.state)
          const result = mutate(draft) ?? draft
          const validated = options.parse(result)
          await writeAtomic(file, validated)
          return validated
        }),
      )
    },
    clear: () => {
      const file = options.file()
      return serialize(() =>
        withLock(file, options.label, async () => {
          await fs.rm(file, {force: true})
        }),
      )
    },
  }
}
