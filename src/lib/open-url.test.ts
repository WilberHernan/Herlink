import assert from 'node:assert/strict'
import test from 'node:test'
import {openFile, openFileCommands, openUrl, openUrlCommands, splitPlayerCommand} from './open-url.js'

const URL_ = 'https://github.com/WilberHernan/Herlink'

test('openUrlCommands: each platform gets its own opener', () => {
  assert.deepEqual(openUrlCommands(URL_, {platform: 'linux', termux: false}), [['xdg-open', URL_]])
  assert.deepEqual(openUrlCommands(URL_, {platform: 'darwin', termux: false}), [['open', URL_]])
  assert.deepEqual(openUrlCommands(URL_, {platform: 'win32', termux: false}), [
    ['cmd', '/c', 'start', '', URL_],
  ])
})

test('openUrlCommands: Termux tries termux-open-url, then the am call it wraps', () => {
  const commands = openUrlCommands(URL_, {platform: 'android', termux: true})
  assert.deepEqual(commands[0], ['termux-open-url', URL_])
  // termux-open-url is a shell script around this exact command — the fallback
  // is the real thing, not a guess
  assert.deepEqual(commands[1], [
    'am',
    'start',
    '--user',
    '0',
    '-a',
    'android.intent.action.VIEW',
    '-d',
    URL_,
  ])
})

test('openUrl: stops at the first opener that does not error', () => {
  const tried: string[] = []
  const result = openUrl(URL_, {
    platform: 'android',
    termux: true,
    run: ((command: string) => {
      tried.push(command)
      if (command === 'termux-open-url') return {error: new Error('ENOENT')} as never
      return {error: undefined} as never
    }) as never,
  })
  assert.deepEqual(result, {ok: true})
  assert.deepEqual(tried, ['termux-open-url', 'am'])
})

test('openFileCommands: files open with termux-open, then the am VIEW fallback (8.7)', () => {
  assert.deepEqual(openFileCommands('/tmp/a b.mp4', {platform: 'linux', termux: false}), [['xdg-open', '/tmp/a b.mp4']])
  assert.deepEqual(openFileCommands('/tmp/a.mp4', {platform: 'darwin', termux: false}), [['open', '/tmp/a.mp4']])
  assert.deepEqual(openFileCommands('C:\\v.mp4', {platform: 'win32', termux: false}), [['cmd', '/c', 'start', '', 'C:\\v.mp4']])
  const termux = openFileCommands('/data/data/com.termux/files/home/v.mp4', {platform: 'android', termux: true})
  assert.deepEqual(termux[0], ['termux-open', '/data/data/com.termux/files/home/v.mp4'])
  assert.equal(termux[1]?.at(-1), 'file:///data/data/com.termux/files/home/v.mp4', 'the am fallback needs a file:// URI')
})

test('openFile: stops at the first opener that does not error', () => {
  const tried: string[] = []
  const result = openFile('/tmp/v.mp4', {
    platform: 'android',
    termux: true,
    run: ((command: string) => {
      tried.push(command)
      if (command === 'termux-open') return {error: new Error('ENOENT')} as never
      return {error: undefined} as never
    }) as never,
  })
  assert.deepEqual(result, {ok: true})
  assert.deepEqual(tried, ['termux-open', 'am'])
})

test('splitPlayerCommand honours quotes so paths with spaces survive (8.9)', () => {
  assert.deepEqual(splitPlayerCommand('mpv'), ['mpv'])
  assert.deepEqual(splitPlayerCommand('mpv --fs --really-quiet'), ['mpv', '--fs', '--really-quiet'])
  assert.deepEqual(splitPlayerCommand('"C:\\Program Files\\mpv\\mpv.exe" --fs'), [
    'C:\\Program Files\\mpv\\mpv.exe',
    '--fs',
  ])
  assert.deepEqual(splitPlayerCommand("mpv '--no-cache'"), ['mpv', '--no-cache'])
  assert.deepEqual(splitPlayerCommand('   '), [])
})

test('openFile with a configured player spawns it detached with the file last (8.9)', () => {
  const seen: Array<[string, string[]]> = []
  const spawnDetached = ((command: string, args: string[]) => {
    seen.push([command, args])
    return {unref: () => {}} as never
  }) as never
  const result = openFile('/tmp/v.mp4', {player: 'node --flag=value', spawnDetached})
  assert.deepEqual(result, {ok: true})
  assert.deepEqual(seen, [['node', ['--flag=value', '/tmp/v.mp4']]])
})

test('openFile with a missing player binary says so instead of spawning blind (8.9)', () => {
  const result = openFile('/tmp/v.mp4', {player: 'herlink-no-such-player-xyz --fs'})
  assert.equal(result.ok, false)
  assert.match(result.ok === false ? result.reason : '', /herlink-no-such-player-xyz/)
})

test('openUrl: reports the last error instead of pretending it opened', () => {
  const result = openUrl(URL_, {
    platform: 'linux',
    run: (() => ({error: new Error('spawn xdg-open ENOENT')})) as never,
  })
  assert.equal(result.ok, false)
  assert.match(result.ok === false ? result.reason : '', /ENOENT/)
})
