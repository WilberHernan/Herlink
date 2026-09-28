import assert from 'node:assert/strict'
import test from 'node:test'
import {formatBytes, formatSpeed} from './format.js'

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