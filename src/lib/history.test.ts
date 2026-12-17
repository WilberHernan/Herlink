import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {mock} from 'node:test'
import test from 'node:test'

// C8: everything in history.ts resolves at call time (no top-level fs or
// homedir reads), so importing and using it on a fresh HOME — before
// .config/herlink ever existed — must never throw.
function isolateHome(home: string): () => void {
  const prevApp = process.env.APPDATA
  const prevLocal = process.env.LOCALAPPDATA
  if (process.platform === 'win32') {
    process.env.APPDATA = path.join(home, 'AppData', 'Roaming')
    process.env.LOCALAPPDATA = path.join(home, 'AppData', 'Local')
  }
  return () => {
    if (prevApp === undefined) delete process.env.APPDATA
    else process.env.APPDATA = prevApp
    if (prevLocal === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = prevLocal
  }
}

test('history: module import and first use are lazy on a fresh HOME (C8)', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-home-'))
  const homedirMock = mock.method(os, 'homedir', () => home)
  const restoreHome = isolateHome(home)
  try {
    const history = await import('./history.js')
    assert.deepEqual(history.loadHistory(), [], 'missing dir → empty history, no throw')
    const next = history.addToHistory('https://a.example/v')
    assert.deepEqual(next, ['https://a.example/v'])
    const expected = process.platform === 'win32'
      ? path.join(process.env.APPDATA!, 'herlink', 'history.json')
      : path.join(home, '.config', 'herlink', 'history.json')
    assert.equal(
      fs.existsSync(expected),
      true,
      'addToHistory must create the config dir and persist',
    )
    assert.deepEqual(history.loadHistory(), ['https://a.example/v'], 'round-trip must work')
  } finally {
    restoreHome()
    homedirMock.mock.restore()
    fs.rmSync(home, {recursive: true, force: true})
  }
})

test('history: addToHistory dedupes and caps the list at 50', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-home-'))
  const homedirMock = mock.method(os, 'homedir', () => home)
  const restoreHome = isolateHome(home)
  try {
    const history = await import('./history.js')
    const url = 'https://dup.example/v'
    history.addToHistory(url)
    const again = history.addToHistory(url)
    assert.equal(again.filter(entry => entry === url).length, 1, 'a re-added url must not duplicate')
    assert.equal(again[0], url, 'a re-added url must move to the front')
    let current: string[] = []
    for (let i = 0; i < 60; i++) current = history.addToHistory(`https://bulk.example/${i}`)
    assert.equal(current.length, 50, 'history must cap at 50 entries')
  } finally {
    restoreHome()
    homedirMock.mock.restore()
    fs.rmSync(home, {recursive: true, force: true})
  }
})