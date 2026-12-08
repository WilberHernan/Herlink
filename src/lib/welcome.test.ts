import assert from 'node:assert/strict'
import test from 'node:test'
import {shouldShowWelcome} from './welcome.js'

test('shouldShowWelcome: no app version means no panel', () => {
  assert.equal(shouldShowWelcome(undefined, undefined), false)
  assert.equal(shouldShowWelcome('', undefined), false)
})

test('shouldShowWelcome: unseen version shows the panel', () => {
  assert.equal(shouldShowWelcome('0.4.0', undefined), true)
  assert.equal(shouldShowWelcome('0.4.0', '0.3.1'), true)
})

test('shouldShowWelcome: same version does not show', () => {
  assert.equal(shouldShowWelcome('0.4.0', '0.4.0'), false)
})
