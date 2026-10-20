import assert from 'node:assert/strict'
import test from 'node:test'
import {formatBytes, formatSpeed, shortenPath} from './format.js'

test('formatBytes() renders an em dash for non-finite values', () => {
  assert.equal(formatBytes(Number.NaN), '—')
  assert.equal(formatBytes(Number.POSITIVE_INFINITY), '—')
  assert.equal(formatBytes(Number.NEGATIVE_INFINITY), '—')
})

test('formatBytes() renders empty string for zero and negative', () => {
  assert.equal(formatBytes(0), '')
  assert.equal(formatBytes(-5), '')
})

test('formatBytes() keeps formatting normal values', () => {
  assert.equal(formatBytes(10 * 1024), '10 KB')
  assert.equal(formatBytes(512 * 1024), '512 KB')
  assert.equal(formatBytes(513 * 1024), '513 KB')
})

test('formatSpeed() renders an em dash for non-finite values', () => {
  assert.equal(formatSpeed(Number.NaN), '—')
  assert.equal(formatSpeed(Number.POSITIVE_INFINITY), '—')
})

test('formatSpeed() renders empty string for zero and negative', () => {
  assert.equal(formatSpeed(0), '')
  assert.equal(formatSpeed(-1), '')
})

test('formatSpeed() keeps formatting normal values', () => {
  assert.equal(formatSpeed(10 * 1024), '10 KB/s')
})

test('shortenPath() leaves short paths alone', () => {
  assert.equal(shortenPath('/tmp/a.mp4', '/home/u', 60), '/tmp/a.mp4')
})

test('shortenPath() replaces the home prefix with a tilde', () => {
  assert.equal(shortenPath('/home/u/Downloads/a.mp4', '/home/u', 60), '~/Downloads/a.mp4')
})

test('shortenPath() keeps one directory plus the whole filename', () => {
  const short = shortenPath(
    '/storage/emulated/0/Download/Downlink/Una clase.mp4',
    '/data/data/com.termux/files/home',
    40,
  )
  assert.equal(short, '…/Downlink/Una clase.mp4')
})

test('shortenPath() keeps the start of a filename that cannot fit', () => {
  const filepath = '/storage/emulated/0/Download/Downlink/Una clase de arquitectura [1080p].mp4'
  const short = shortenPath(filepath, '/data/data/com.termux/files/home', 60)
  assert.ok(short.length <= 60, `expected <= 60 chars, got ${short.length}: ${short}`)
  assert.ok(short.includes('Una clase de arquitectura'), `filename lost: ${short}`)
  assert.ok(short.includes('…'), `expected an ellipsis: ${short}`)
})

test('shortenPath() truncates a filename that cannot fit at all', () => {
  const short = shortenPath(`/a/${'x'.repeat(80)}.mp4`, '/home/u', 20)
  assert.equal(short.length, 20, short)
  assert.ok(short.startsWith('…'), short)
})
