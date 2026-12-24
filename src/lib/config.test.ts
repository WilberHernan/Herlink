import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {configFilePath, loadConfig, saveConfig} from './config.js'

/** Points HOME at a scratch dir for the duration of `run`. */
async function withTempHome(run: (dir: string) => Promise<void>): Promise<void> {
  const previous = process.env.HOME
  const prevApp = process.env.APPDATA
  const prevLocal = process.env.LOCALAPPDATA
  const prevUser = process.env.USERPROFILE
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-config-'))
  process.env.HOME = dir
  if (process.platform === 'win32') {
    process.env.APPDATA = path.join(dir, 'AppData', 'Roaming')
    process.env.LOCALAPPDATA = path.join(dir, 'AppData', 'Local')
    process.env.USERPROFILE = dir
  }
  try {
    await run(dir)
  } finally {
    if (previous === undefined) delete process.env.HOME
    else process.env.HOME = previous
    if (prevApp === undefined) delete process.env.APPDATA
    else process.env.APPDATA = prevApp
    if (prevLocal === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = prevLocal
    if (prevUser === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = prevUser
    fs.rmSync(dir, {recursive: true, force: true})
  }
}

test('loadConfig: no file is the normal empty state, not an error', async () => {
  await withTempHome(async () => {
    assert.deepEqual(await loadConfig(), {config: {}})
  })
})

test('saveConfig: writes the language and creates the config dir', async () => {
  await withTempHome(async dir => {
    await saveConfig({language: 'en'})
    const file = configFilePath()
    const expected = process.platform === 'win32'
      ? path.join(process.env.APPDATA ?? path.join(dir, 'AppData', 'Roaming'), 'herlink', 'config.json')
      : path.join(dir, '.config', 'herlink', 'config.json')
    assert.equal(file, expected)
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {language: 'en'})
    assert.deepEqual(await loadConfig(), {config: {language: 'en'}})
  })
})

test('saveConfig: merges into the existing file instead of replacing it', async () => {
  await withTempHome(async () => {
    await saveConfig({filenameTemplate: '%(title)s', cobalt: {instance: 'https://cobalt.example/'}})
    await saveConfig({language: 'en'})
    assert.deepEqual(await loadConfig(), {
      config: {
        filenameTemplate: '%(title)s',
        cobalt: {instance: 'https://cobalt.example/', token: undefined},
        language: 'en',
      },
    })
  })
})

test('loadConfig: userAgent is a string that survives a save', async () => {
  await withTempHome(async () => {
    assert.deepEqual(await loadConfig(), {config: {}})
    await saveConfig({userAgent: 'Mozilla/5.0 (herlink test)'})
    assert.deepEqual(await loadConfig(), {config: {userAgent: 'Mozilla/5.0 (herlink test)'}})
  })
})

test('loadConfig: a non-string userAgent is a typed error, not a crash', async () => {
  await withTempHome(async () => {
    fs.mkdirSync(path.dirname(configFilePath()), {recursive: true})
    fs.writeFileSync(configFilePath(), JSON.stringify({userAgent: 42}), 'utf8')
    const loaded = await loadConfig()
    assert.ok('error' in loaded)
    assert.match(loaded.error, /"userAgent"/)
  })
})

test('loadConfig: player survives a save and a non-string player is a typed error (8.9)', async () => {
  await withTempHome(async () => {
    await saveConfig({player: 'mpv --fs'})
    assert.deepEqual(await loadConfig(), {config: {player: 'mpv --fs'}})
    fs.mkdirSync(path.dirname(configFilePath()), {recursive: true})
    fs.writeFileSync(configFilePath(), JSON.stringify({player: 42}), 'utf8')
    const loaded = await loadConfig()
    assert.ok('error' in loaded)
    assert.match(loaded.error, /"player"/)
  })
})

test('loadConfig: a language other than es/en is a typed error, not a crash', async () => {
  await withTempHome(async () => {
    fs.mkdirSync(path.dirname(configFilePath()), {recursive: true})
    fs.writeFileSync(configFilePath(), JSON.stringify({language: 'fr'}), 'utf8')
    const loaded = await loadConfig()
    assert.ok('error' in loaded)
    assert.match(loaded.error, /"language"/)
  })
})

test('loadConfig: an unknown theme is a typed error, and a valid one round-trips', async () => {
  await withTempHome(async () => {
    fs.mkdirSync(path.dirname(configFilePath()), {recursive: true})
    fs.writeFileSync(configFilePath(), JSON.stringify({theme: 'sepia'}), 'utf8')
    const bad = await loadConfig()
    assert.ok('error' in bad)
    assert.match(bad.error, /"theme"/)

    fs.writeFileSync(configFilePath(), JSON.stringify({theme: 'dark'}), 'utf8')
    assert.deepEqual(await loadConfig(), {config: {theme: 'dark'}})

    // a config written before the rename keeps working
    fs.writeFileSync(configFilePath(), JSON.stringify({theme: 'auto'}), 'utf8')
    assert.deepEqual(await loadConfig(), {config: {theme: 'warm'}})
  })
})

test('loadConfig: wifiOnly round-trips as a boolean and a non-boolean is a typed error (2.6)', async () => {
  await withTempHome(async () => {
    fs.mkdirSync(path.dirname(configFilePath()), {recursive: true})
    fs.writeFileSync(configFilePath(), JSON.stringify({wifiOnly: true}), 'utf8')
    assert.deepEqual(await loadConfig(), {config: {wifiOnly: true}})

    fs.writeFileSync(configFilePath(), JSON.stringify({wifiOnly: 'yes'}), 'utf8')
    const bad = await loadConfig()
    assert.ok('error' in bad)
    assert.match(bad.error, /"wifiOnly"/)
  })
})

test('saveConfig: wifiOnly merges without dropping the other keys (2.6)', async () => {
  await withTempHome(async () => {
    await saveConfig({language: 'en'})
    await saveConfig({wifiOnly: true})
    assert.deepEqual(await loadConfig(), {config: {language: 'en', wifiOnly: true}})
  })
})

test('config: seenVersion round-trips and a non-string is a typed error', async () => {
  await withTempHome(async () => {
    const file = configFilePath()
    fs.mkdirSync(path.dirname(file), {recursive: true})
    fs.writeFileSync(file, JSON.stringify({seenVersion: '0.3.1', language: 'es'}) + '\n', 'utf8')

    const loaded = await loadConfig()
    assert.equal('error' in loaded, false)
    if ('error' in loaded) return
    assert.equal(loaded.config.seenVersion, '0.3.1')
    assert.equal(loaded.config.language, 'es')

    await saveConfig({seenVersion: '0.4.0'})
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {
      seenVersion: '0.4.0',
      language: 'es',
    })
  })
})

test('loadConfig: rejects a non-string seenVersion', async () => {
  await withTempHome(async () => {
    const file = configFilePath()
    fs.mkdirSync(path.dirname(file), {recursive: true})
    fs.writeFileSync(file, JSON.stringify({seenVersion: 3}) + '\n', 'utf8')

    const loaded = await loadConfig()
    assert.equal('error' in loaded, true)
    if (!('error' in loaded)) return
    assert.match(loaded.error, /seenVersion/)
  })
})

