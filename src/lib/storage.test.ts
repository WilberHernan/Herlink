import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  availableBytes,
  fallbackDirs,
  isWritable,
  prepareStorageDir,
  realPathOf,
  type StorageDeps,
} from './storage.js'

type FakeDir = {writable: boolean; bytes: number}

function fakeStorage(dirs: Record<string, FakeDir>): StorageDeps {
  return {
    mkdir: async dir => {
      if (!dirs[dir]?.writable) throw new Error('EACCES')
    },
    writeFile: async file => {
      if (!dirs[path.dirname(file)]?.writable) throw new Error('EACCES')
    },
    unlink: async () => {},
    statfs: async dir => ({bsize: 1, bavail: dirs[dir]?.bytes ?? 0}),
    realpath: async dir => dir,
    randomId: () => 'probe',
  }
}

test('availableBytes reports bsize * bavail, the space available to unprivileged users', async () => {
  const bytes = await availableBytes('/downloads', {statfs: async () => ({bsize: 4096, bavail: 7})})
  assert.equal(bytes, 4096 * 7)
})

test('isWritable performs a real write probe and leaves no probe file behind', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-storage-'))
  try {
    assert.equal(await isWritable(dir), true)
    assert.deepEqual(fs.readdirSync(dir), [])
  } finally {
    fs.rmSync(dir, {recursive: true, force: true})
  }
})

test('isWritable refuses a directory that rejects the write', async () => {
  assert.equal(await isWritable('/readonly', fakeStorage({'/readonly': {writable: false, bytes: 0}})), false)
})

test('realPathOf canonicalises a symlink and falls back to the input on failure', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-storage-'))
  try {
    const target = path.join(root, 'real')
    const link = path.join(root, 'link')
    fs.mkdirSync(target)
    fs.symlinkSync(target, link, 'dir')
    assert.equal(await realPathOf(link), fs.realpathSync.native(target))
    const gone = path.join(root, 'gone')
    assert.equal(await realPathOf(gone, {realpath: async () => { throw new Error('ENOENT') }}), gone)
  } finally {
    fs.rmSync(root, {recursive: true, force: true})
  }
})

test('fallbackDirs stays inside the home directory', () => {
  const local = process.env.LOCALAPPDATA ?? path.join('/home/u', 'AppData', 'Local')
  const expected = process.platform === 'win32'
    ? [path.join('/home/u', 'Downloads'), path.join(local, 'herlink', 'downloads')]
    : [
        path.join('/home/u', 'Downloads'),
        path.join('/home/u', '.cache', 'herlink', 'downloads'),
      ]
  assert.deepEqual(fallbackDirs('/home/u'), expected)
})

// Fake paths go through path.join so the injected dirname() matches on Windows
// too; the last fallback comes from fallbackDirs() because on Windows it is
// derived from LOCALAPPDATA.
const fakeHome = path.join(os.tmpdir(), 'herlink-storage-home-u')
const fakePreferred = path.join(os.tmpdir(), 'herlink-storage-preferred')
const fakeDownloads = path.join(fakeHome, 'Downloads')
const fakeLastFallback = fallbackDirs(fakeHome)[1]!

test('prepareStorageDir keeps a usable preferred directory unchanged', async () => {
  const result = await prepareStorageDir(fakePreferred, {
    requiredBytes: 100,
    home: fakeHome,
    deps: fakeStorage({[fakePreferred]: {writable: true, bytes: 500}}),
  })
  assert.equal(result.dir, fakePreferred)
  assert.equal(result.usedFallback, false)
  assert.equal(result.issue, undefined)
  assert.equal(result.availableBytes, 500)
})

test('prepareStorageDir falls back when the preferred directory is not writable', async () => {
  const result = await prepareStorageDir(fakePreferred, {
    requiredBytes: 100,
    home: fakeHome,
    deps: fakeStorage({
      [fakePreferred]: {writable: false, bytes: 900},
      [fakeDownloads]: {writable: true, bytes: 500},
    }),
  })
  assert.equal(result.dir, fakeDownloads)
  assert.equal(result.usedFallback, true)
  assert.equal(result.issue, undefined)
})

test('prepareStorageDir treats low space as a reason to fall back', async () => {
  const result = await prepareStorageDir(fakePreferred, {
    requiredBytes: 100,
    home: fakeHome,
    deps: fakeStorage({
      [fakePreferred]: {writable: true, bytes: 10},
      [fakeDownloads]: {writable: true, bytes: 500},
    }),
  })
  assert.equal(result.dir, fakeDownloads)
  assert.equal(result.usedFallback, true)
})

test('prepareStorageDir never silently falls back for an explicit directory', async () => {
  const result = await prepareStorageDir(fakePreferred, {
    requiredBytes: 100,
    allowFallback: false,
    home: fakeHome,
    deps: fakeStorage({
      [fakePreferred]: {writable: false, bytes: 0},
      [fakeDownloads]: {writable: true, bytes: 500},
    }),
  })
  assert.equal(result.dir, fakePreferred)
  assert.equal(result.usedFallback, false)
  assert.equal(result.issue, 'notWritable')
})

test('prepareStorageDir reports the problem when every candidate fails', async () => {
  const result = await prepareStorageDir(fakePreferred, {
    requiredBytes: 100,
    home: fakeHome,
    deps: fakeStorage({
      [fakePreferred]: {writable: true, bytes: 1},
      [fakeDownloads]: {writable: false, bytes: 0},
      [fakeLastFallback]: {writable: true, bytes: 2},
    }),
  })
  assert.equal(result.issue, 'lowSpace')
  assert.equal(result.usedFallback, true)
})
