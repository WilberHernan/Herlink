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
    assert.equal(await realPathOf(link), fs.realpathSync(target))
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

test('prepareStorageDir keeps a usable preferred directory unchanged', async () => {
  const result = await prepareStorageDir('/preferred', {
    requiredBytes: 100,
    home: '/home/u',
    deps: fakeStorage({'/preferred': {writable: true, bytes: 500}}),
  })
  assert.equal(result.dir, '/preferred')
  assert.equal(result.usedFallback, false)
  assert.equal(result.issue, undefined)
  assert.equal(result.availableBytes, 500)
})

test('prepareStorageDir falls back when the preferred directory is not writable', async () => {
  const result = await prepareStorageDir('/preferred', {
    requiredBytes: 100,
    home: '/home/u',
    deps: fakeStorage({
      '/preferred': {writable: false, bytes: 900},
      '/home/u/Downloads': {writable: true, bytes: 500},
    }),
  })
  assert.equal(result.dir, path.join('/home/u', 'Downloads'))
  assert.equal(result.usedFallback, true)
  assert.equal(result.issue, undefined)
})

test('prepareStorageDir treats low space as a reason to fall back', async () => {
  const result = await prepareStorageDir('/preferred', {
    requiredBytes: 100,
    home: '/home/u',
    deps: fakeStorage({
      '/preferred': {writable: true, bytes: 10},
      '/home/u/Downloads': {writable: true, bytes: 500},
    }),
  })
  assert.equal(result.dir, path.join('/home/u', 'Downloads'))
  assert.equal(result.usedFallback, true)
})

test('prepareStorageDir never silently falls back for an explicit directory', async () => {
  const result = await prepareStorageDir('/preferred', {
    requiredBytes: 100,
    allowFallback: false,
    home: '/home/u',
    deps: fakeStorage({
      '/preferred': {writable: false, bytes: 0},
      '/home/u/Downloads': {writable: true, bytes: 500},
    }),
  })
  assert.equal(result.dir, '/preferred')
  assert.equal(result.usedFallback, false)
  assert.equal(result.issue, 'notWritable')
})

test('prepareStorageDir reports the problem when every candidate fails', async () => {
  const lastFallback = process.platform === 'win32'
    ? '/home/u/AppData/Local/herlink/downloads'
    : '/home/u/.cache/herlink/downloads'
  const result = await prepareStorageDir('/preferred', {
    requiredBytes: 100,
    home: '/home/u',
    deps: fakeStorage({
      '/preferred': {writable: true, bytes: 1},
      '/home/u/Downloads': {writable: false, bytes: 0},
      [lastFallback]: {writable: true, bytes: 2},
    }),
  })
  assert.equal(result.issue, 'lowSpace')
  assert.equal(result.usedFallback, true)
})
