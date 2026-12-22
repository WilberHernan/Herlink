import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  formatDownloadRow,
  formatFileLabel,
  isMediaFile,
  listDownloads,
  MEDIA_EXTENSIONS,
  deleteDownload,
  doneOpenTarget,
} from './downloads.js'

const withTempDir = (run: (dir: string) => void) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-dl-'))
  try {
    run(dir)
  } finally {
    fs.rmSync(dir, {recursive: true, force: true})
  }
}

const write = (dir: string, name: string, body = 'x') => fs.writeFileSync(path.join(dir, name), body)

test('listDownloads: only regular media files, directories excluded', () => {
  withTempDir(dir => {
    write(dir, 'video.mp4')
    write(dir, 'notes.txt')
    fs.mkdirSync(path.join(dir, 'folder.mp4'))
    fs.mkdirSync(path.join(dir, 'subdir'))
    const names = listDownloads(dir).map(file => file.name)
    assert.deepEqual(names, ['video.mp4'])
  })
})

test('listDownloads: newest first', () => {
  withTempDir(dir => {
    const older = path.join(dir, 'older.mp4')
    const middle = path.join(dir, 'middle.mp4')
    const newest = path.join(dir, 'newest.mp4')
    for (const filepath of [older, middle, newest]) write(path.dirname(filepath), path.basename(filepath))
    fs.utimesSync(older, new Date(2020, 0, 1), new Date(2020, 0, 1))
    fs.utimesSync(middle, new Date(2020, 0, 2), new Date(2020, 0, 2))
    fs.utimesSync(newest, new Date(2020, 0, 3), new Date(2020, 0, 3))

    assert.deepEqual(
      listDownloads(dir).map(file => file.name),
      ['newest.mp4', 'middle.mp4', 'older.mp4'],
    )
  })
})

test('listDownloads: honors the limit after sorting', () => {
  withTempDir(dir => {
    for (let index = 0; index < 5; index++) write(dir, `file-${index}.mp3`)
    assert.equal(listDownloads(dir, 2).length, 2)
    assert.equal(listDownloads(dir).length, 5)
  })
})

test('listDownloads: a missing directory is an empty list, not an error', () => {
  assert.deepEqual(listDownloads(path.join(os.tmpdir(), 'herlink-missing-dir-does-not-exist')), [])
})

test('listDownloads: extensions are matched case-insensitively', () => {
  withTempDir(dir => {
    write(dir, 'MOVIE.MP4')
    write(dir, 'Track.Mp3')
    assert.deepEqual(
      listDownloads(dir).map(file => file.name).sort(),
      ['MOVIE.MP4', 'Track.Mp3'],
    )
  })
})

test('doneOpenTarget: one folder for a batch, the file itself otherwise (8.8)', () => {
  assert.equal(doneOpenTarget([]), undefined)
  assert.equal(doneOpenTarget(['/dl/a.mp4']), '/dl/a.mp4')
  assert.equal(doneOpenTarget(['/dl/a.mp4', '/dl/b.mp4', '/dl/c.mp4']), '/dl')
  assert.equal(doneOpenTarget(['/dl/a.mp4', '/elsewhere/b.mp4']), '/dl/a.mp4')
})

test('isMediaFile and MEDIA_EXTENSIONS: the dotted, lowercase set', () => {
  assert.equal(MEDIA_EXTENSIONS.has('.mp4'), true)
  assert.equal(MEDIA_EXTENSIONS.has('.flac'), true)
  assert.equal(isMediaFile('clip.webm'), true)
  assert.equal(isMediaFile('CLIP.WEBM'), true)
  assert.equal(isMediaFile('clip.txt'), false)
  assert.equal(isMediaFile('no-extension'), false)
})

test('formatFileLabel: a name that fits is returned untouched', () => {
  assert.equal(formatFileLabel('video.mp4', 20), 'video.mp4')
  assert.equal(formatFileLabel('video.mp4', 9), 'video.mp4')
})

test('formatFileLabel: a long name keeps its extension, only the stem is cut', () => {
  const label = formatFileLabel('una pelicula larga de verdad.mp4', 15)
  assert.equal(label, 'una pelicu….mp4')
  assert.equal(label.length, 15)
})

test('formatDownloadRow: name left, size right-aligned, exact string', () => {
  // 20 cells: name padded to 15, two separating spaces, then the 3-cell size
  assert.equal(
    formatDownloadRow({name: 'video.mp4', path: '/dl/video.mp4', size: 5, modified: 0}, 20),
    'video.mp4'.padEnd(15) + '  ' + '5 B',
  )
})

test('formatDownloadRow: a long name is shortened but keeps the extension', () => {
  const row = formatDownloadRow(
    {name: 'una pelicula larga de verdad.mp4', path: '/dl/una pelicula larga de verdad.mp4', size: 5, modified: 0},
    20,
  )
  assert.equal(row, 'una pelicu….mp4  5 B')
  assert.equal(row.length, 20)
})

test('deleteDownload: removes exactly the file the row points at', () => {
  withTempDir(dir => {
    write(dir, 'keep.mp4')
    write(dir, 'drop.mp4')

    assert.deepEqual(deleteDownload(path.join(dir, 'drop.mp4'), dir), {ok: true})
    assert.equal(fs.existsSync(path.join(dir, 'drop.mp4')), false)
    assert.equal(fs.existsSync(path.join(dir, 'keep.mp4')), true, 'its neighbour is untouched')
  })
})

test('deleteDownload: refuses a path outside the download folder', () => {
  // a row must never be able to aim the delete somewhere else
  withTempDir(root => {
    const dir = path.join(root, 'dl')
    fs.mkdirSync(dir)
    const outside = path.join(root, 'precious.mp4')
    write(root, 'precious.mp4')

    assert.equal(deleteDownload(outside, dir).ok, false)
    assert.equal(fs.existsSync(outside), true, 'the file outside the folder survives')
  })
})

test('deleteDownload: refuses a symlink that resolves outside the folder', () => {
  withTempDir(root => {
    const dir = path.join(root, 'dl')
    fs.mkdirSync(dir)
    const outside = path.join(root, 'precious.mp4')
    write(root, 'precious.mp4')
    fs.symlinkSync(outside, path.join(dir, 'link.mp4'))

    assert.equal(deleteDownload(path.join(dir, 'link.mp4'), dir).ok, false)
    assert.equal(fs.existsSync(outside), true, 'the symlink target is never unlinked')
  })
})

test('deleteDownload: an already-missing file counts as deleted', () => {
  withTempDir(dir => {
    assert.deepEqual(deleteDownload(path.join(dir, 'gone.mp4'), dir), {ok: true})
  })
})

test('deleteDownload: never unlinks a folder or a non-media file', () => {
  withTempDir(dir => {
    const folder = path.join(dir, 'season.mp4')
    fs.mkdirSync(folder)
    write(dir, 'notes.txt')

    assert.equal(deleteDownload(folder, dir).ok, false)
    assert.equal(deleteDownload(path.join(dir, 'notes.txt'), dir).ok, false)
    assert.equal(fs.existsSync(folder), true)
    assert.equal(fs.existsSync(path.join(dir, 'notes.txt')), true)
  })
})

test('deleteDownload: refuses a symlink even when it points inside the folder', () => {
  withTempDir(dir => {
    write(dir, 'real.mp4')
    fs.symlinkSync(path.join(dir, 'real.mp4'), path.join(dir, 'alias.mp4'))

    assert.equal(deleteDownload(path.join(dir, 'alias.mp4'), dir).ok, false)
    assert.equal(fs.existsSync(path.join(dir, 'real.mp4')), true, 'the target survives')
    assert.equal(fs.existsSync(path.join(dir, 'alias.mp4')), true)
  })
})
