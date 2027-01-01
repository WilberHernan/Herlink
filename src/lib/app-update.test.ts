import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  APP_UPDATE_TTL_MS,
  canAutoUpdate,
  checkAppUpdate,
  detectInstallMethod,
  installRootFor,
  isNewerVersion,
  loadUpdateCache,
  parsePortableAsset,
  parseUpdateCache,
  parseVersion,
  saveUpdateCache,
  updateCommand,
  updateSteps,
  type FetchLike,
} from './app-update.js'

const NOW = Date.parse('2026-12-13T12:00:00.000Z')

function response(body: unknown, ok = true, status = 200): Awaited<ReturnType<FetchLike>> {
  return {ok, status, json: async () => body}
}

async function withTempDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'herlink-app-update-'))
  try {
    await run(dir)
  } finally {
    await fs.rm(dir, {recursive: true, force: true})
  }
}

test('parseVersion accepts vX.Y.Z only; isNewerVersion never guesses', () => {
  assert.deepEqual(parseVersion('v0.4.0'), {major: 0, minor: 4, patch: 0})
  assert.deepEqual(parseVersion('1.12.3'), {major: 1, minor: 12, patch: 3})
  assert.equal(parseVersion('v0.4.0-beta.1'), undefined)
  assert.equal(parseVersion('0.4'), undefined)
  assert.equal(parseVersion('release'), undefined)
  assert.equal(isNewerVersion('0.4.1', '0.4.0'), true)
  assert.equal(isNewerVersion('0.5.0', '0.4.9'), true)
  assert.equal(isNewerVersion('1.0.0', '0.9.9'), true)
  assert.equal(isNewerVersion('0.4.0', '0.4.0'), false)
  assert.equal(isNewerVersion('0.3.9', '0.4.0'), false)
  assert.equal(isNewerVersion('nope', '0.4.0'), false)
})

test('parseUpdateCache rejects malformed documents without throwing', () => {
  assert.equal(parseUpdateCache(null), undefined)
  assert.equal(parseUpdateCache({schemaVersion: 2, checkedAt: new Date(NOW).toISOString(), kind: 'none'}), undefined)
  assert.equal(parseUpdateCache({schemaVersion: 1, checkedAt: 'not-a-date', kind: 'none'}), undefined)
  assert.equal(parseUpdateCache({schemaVersion: 1, checkedAt: new Date(NOW).toISOString(), kind: 'other'}), undefined)
})

test('a fresh cache answers without network and a clean cache file is private', async () => {
  await withTempDir(async dir => {
    const file = path.join(dir, 'update-check.json')
    const release = {tag: 'v0.5.0', version: '0.5.0', url: 'https://github.com/WilberHernan/Herlink/releases/tag/v0.5.0'}
    await saveUpdateCache({schemaVersion: 1, checkedAt: new Date(NOW).toISOString(), kind: 'release', release}, file)
    const loaded = await loadUpdateCache(file)
    assert.deepEqual(loaded, {schemaVersion: 1, checkedAt: new Date(NOW).toISOString(), kind: 'release', release})
    // POSIX permission bits: a Windows stat always reports 0o666.
    if (process.platform !== 'win32') {
      assert.equal((await fs.stat(file)).mode & 0o777, 0o600)
    }

    const fetched = await checkAppUpdate({
      currentVersion: '0.4.0',
      cachePath: file,
      nowMs: () => NOW,
      connection: 'wifi' as const,
      online: true,
      fetchImpl: () => {
        throw new Error('must not fetch')
      },
    })
    assert.deepEqual(fetched, {kind: 'available', release})
  })
})

test('force bypasses a fresh cache and asks GitHub again', async () => {
  await withTempDir(async dir => {
    const file = path.join(dir, 'update-check.json')
    const release = {tag: 'v0.5.0', version: '0.5.0', url: 'https://example.com/r'}
    await saveUpdateCache({schemaVersion: 1, checkedAt: new Date(NOW).toISOString(), kind: 'release', release}, file)

    let calls = 0
    const result = await checkAppUpdate({
      currentVersion: '0.4.0',
      cachePath: file,
      nowMs: () => NOW,
      connection: 'wifi' as const,
      online: true,
      force: true,
      fetchImpl: async () => {
        calls++
        return response({tag_name: 'v0.6.0', prerelease: false, draft: false, html_url: 'https://example.com/r'})
      },
    })
    assert.equal(calls, 1, 'the fresh cache must not answer a forced check')
    assert.deepEqual(result, {
      kind: 'available',
      release: {tag: 'v0.6.0', version: '0.6.0', url: 'https://example.com/r'},
    })
  })
})

test('an expired cache is refreshed', async () => {
  await withTempDir(async dir => {
    const file = path.join(dir, 'update-check.json')
    await saveUpdateCache({schemaVersion: 1, checkedAt: new Date(NOW - APP_UPDATE_TTL_MS - 1).toISOString(), kind: 'none'}, file)
    let calls = 0
    const result = await checkAppUpdate({
      currentVersion: '0.4.0',
      cachePath: file,
      nowMs: () => NOW,
      connection: 'wifi' as const,
      online: true,
      fetchImpl: async () => {
        calls++
        return response({tag_name: 'v0.4.0', prerelease: false, draft: false, html_url: 'https://example.com/r'})
      },
    })
    assert.equal(calls, 1)
    assert.deepEqual(result, {kind: 'current'})
  })
})

test('no-update skips before any disk or network work', async () => {
  const result = await checkAppUpdate({
    currentVersion: '0.4.0',
    noUpdate: true,
    loadCache: () => {
      throw new Error('must not load')
    },
  })
  assert.deepEqual(result, {kind: 'skipped', reason: 'no-update'})
})

test('offline and wifi-only are skipped and never cached, so the next run retries', async () => {
  await withTempDir(async dir => {
    const file = path.join(dir, 'update-check.json')
    const saved: unknown[] = []
    const save = async (cache: unknown) => {
      saved.push(cache)
    }
    const offline = await checkAppUpdate({
      currentVersion: '0.4.0',
      cachePath: file,
      connection: 'wifi' as const,
      online: false,
      saveCache: save,
    })
    const wifiOnly = await checkAppUpdate({
      currentVersion: '0.4.0',
      cachePath: file,
      wifiOnly: true,
      connection: 'cellular',
      online: true,
      saveCache: save,
    })
    assert.deepEqual(offline, {kind: 'skipped', reason: 'offline'})
    assert.deepEqual(wifiOnly, {kind: 'skipped', reason: 'wifi-only'})
    assert.equal(saved.length, 0)
    assert.equal(await loadUpdateCache(file), undefined)
  })
})

test('a newer normal release is reported with its tag and url', async () => {
  await withTempDir(async dir => {
    const url = 'https://github.com/WilberHernan/Herlink/releases/tag/v0.5.0'
    const result = await checkAppUpdate({
      currentVersion: '0.4.0',
      cachePath: path.join(dir, 'update-check.json'),
      nowMs: () => NOW,
      connection: 'ethernet' as const,
      online: true,
      fetchImpl: async () => response({tag_name: 'v0.5.0', prerelease: false, draft: false, html_url: url}),
    })
    assert.deepEqual(result, {kind: 'available', release: {tag: 'v0.5.0', version: '0.5.0', url}})
  })
})

test('prereleases and unparsable tags are not candidates', async () => {
  await withTempDir(async dir => {
    const file = path.join(dir, 'update-check.json')
    const base = {
      currentVersion: '0.4.0',
      cachePath: file,
      nowMs: () => NOW,
      connection: 'wifi' as const,
      online: true,
    }
    assert.deepEqual(
      await checkAppUpdate({
        ...base,
        fetchImpl: async () => response({tag_name: 'v0.5.0-rc.1', prerelease: true, html_url: 'https://example.com'}),
      }),
      {kind: 'current'},
    )
    assert.deepEqual(
      await checkAppUpdate({
        ...base,
        fetchImpl: async () => response({tag_name: 'nightly', prerelease: false}),
      }),
      {kind: 'current'},
    )
    assert.equal((await loadUpdateCache(file))?.kind, 'none')
  })
})

test('a failed check is cached and never breaks the caller', async () => {
  await withTempDir(async dir => {
    const file = path.join(dir, 'update-check.json')
    const base = {
      currentVersion: '0.4.0',
      cachePath: file,
      nowMs: () => NOW,
      connection: 'wifi' as const,
      online: true,
    }
    let calls = 0
    const fetchImpl: FetchLike = async () => {
      calls++
      return response({message: 'boom'}, false, 503)
    }
    assert.deepEqual(await checkAppUpdate({...base, fetchImpl}), {kind: 'skipped', reason: 'failed'})
    assert.deepEqual(await checkAppUpdate({...base, fetchImpl}), {kind: 'skipped', reason: 'failed'})
    assert.equal(calls, 2, 'a failed check is retried on the next run, never served from cache')
    assert.equal((await loadUpdateCache(file))?.kind, 'failed')
  })
})

test('a 404 means no public release, not a failed check', async () => {
  await withTempDir(async dir => {
    const file = path.join(dir, 'update-check.json')
    let calls = 0
    const fetchImpl: FetchLike = async () => {
      calls++
      return response({message: 'Not Found'}, false, 404)
    }
    const base = {
      currentVersion: '0.4.0',
      cachePath: file,
      nowMs: () => NOW,
      connection: 'wifi' as const,
      online: true,
    }
    assert.deepEqual(await checkAppUpdate({...base, fetchImpl}), {kind: 'current'})
    assert.deepEqual(await checkAppUpdate({...base, fetchImpl}), {kind: 'current'})
    assert.equal(calls, 1, 'the empty answer is cached like any other check')
    assert.equal((await loadUpdateCache(file))?.kind, 'none')
  })
})

test('install method is detected from the checkout or the global npm path', async () => {
  await withTempDir(async dir => {
    assert.equal(detectInstallMethod(dir, '/usr/bin/herlink'), 'unknown')
    await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({name: 'other'}))
    await fs.mkdir(path.join(dir, '.git'))
    assert.equal(detectInstallMethod(dir, '/usr/bin/herlink'), 'unknown')
    await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({name: 'herlink'}))
    assert.equal(detectInstallMethod(dir, '/usr/bin/herlink'), 'git')
    assert.equal(
      detectInstallMethod('/not-a-checkout', '/usr/lib/node_modules/herlink/dist/cli.js'),
      'npm-global',
    )
  })
})

test('a linked checkout is recognized from any directory and through a bin symlink', async () => {
  await withTempDir(async dir => {
    const checkout = path.join(dir, 'Herlink')
    await fs.mkdir(path.join(checkout, '.git'), {recursive: true})
    await fs.mkdir(path.join(checkout, 'dist'), {recursive: true})
    await fs.writeFile(path.join(checkout, 'package.json'), JSON.stringify({name: 'herlink'}))
    await fs.writeFile(path.join(checkout, 'dist', 'cli.js'), '// built cli\n')
    await fs.mkdir(path.join(dir, 'bin'))
    const link = path.join(dir, 'bin', 'herlink')
    await fs.symlink(path.join(checkout, 'dist', 'cli.js'), link, 'file')

    // `npm link` produces exactly this shape: argv[1] is the bin symlink while
    // the user runs the command from their home directory.
    assert.equal(detectInstallMethod(dir, link), 'git')
    assert.equal(detectInstallMethod(dir, path.join(checkout, 'dist', 'cli.js')), 'git')
    assert.equal(detectInstallMethod(dir, path.join(dir, 'bin', 'elsewhere')), 'unknown')
  })
})

test('install root is the checkout the update steps must run in', async () => {
  await withTempDir(async dir => {
    const checkout = path.join(dir, 'Herlink')
    await fs.mkdir(path.join(checkout, '.git'), {recursive: true})
    await fs.mkdir(path.join(checkout, 'dist'), {recursive: true})
    await fs.writeFile(path.join(checkout, 'package.json'), JSON.stringify({name: 'herlink'}))
    await fs.writeFile(path.join(checkout, 'dist', 'cli.js'), '// built cli\n')
    // run from anywhere: the root comes from the running script, not the cwd
    assert.equal(installRootFor('git', dir, path.join(checkout, 'dist', 'cli.js')), checkout)
    assert.equal(installRootFor('git', dir, '/usr/bin/herlink'), undefined)
    assert.equal(installRootFor('unknown', dir, '/usr/bin/herlink'), undefined)
  })
})

test('a Termux npm-link prefix resolves through both symlinks to the checkout', async () => {
  // the shape npm link leaves on Termux: bin/herlink -> ../lib/node_modules/herlink
  // (itself a symlink to the checkout) -> dist/cli.js, run from $HOME
  await withTempDir(async dir => {
    const checkout = path.join(dir, 'Herlink')
    await fs.mkdir(path.join(checkout, '.git'), {recursive: true})
    await fs.mkdir(path.join(checkout, 'dist'), {recursive: true})
    await fs.writeFile(path.join(checkout, 'package.json'), JSON.stringify({name: 'herlink', version: '0.6.0'}))
    await fs.writeFile(path.join(checkout, 'dist', 'cli.js'), '// built cli\n')
    const pkgLink = path.join(dir, 'usr', 'lib', 'node_modules', 'herlink')
    await fs.mkdir(path.dirname(pkgLink), {recursive: true})
    // a junction on Windows needs no privilege and realpathSync resolves it
    // the same way; elsewhere a plain directory symlink does the job
    await fs.symlink(checkout, pkgLink, process.platform === 'win32' ? 'junction' : 'dir')
    const binDir = path.join(dir, 'usr', 'bin')
    await fs.mkdir(binDir, {recursive: true})
    const bin = path.join(binDir, 'herlink')
    await fs.symlink(path.join(pkgLink, 'dist', 'cli.js'), bin, 'file')
    assert.equal(detectInstallMethod(dir, bin), 'git')
    assert.equal(detectInstallMethod(dir, path.join(pkgLink, 'dist', 'cli.js')), 'git')
    assert.equal(detectInstallMethod(dir, path.join(checkout, 'dist', 'cli.js')), 'git')
  })
})

test('the update plan is explicit and never uses a shell in --apply', () => {
  assert.equal(updateCommand('git', '0.5.0', 'linux'), 'git pull --ff-only && npm install && npm run build')
  assert.equal(
    updateCommand('git', '0.5.0', 'win32'),
    'git pull --ff-only\nnpm install\nnpm run build',
    'Windows lists one step per line so PowerShell 5.1 accepts it',
  )
  // herlink is not on npm yet: an npm-shaped install gets the manual path,
  // never a command that would only 404
  assert.equal(updateCommand('npm-global', '0.5.0', 'linux'), undefined)
  assert.equal(updateCommand('npm-global', '0.5.0', 'win32'), undefined)
  assert.equal(updateCommand('unknown', '0.5.0'), undefined, 'an unknown install never gets a guessed npm command')
  assert.deepEqual(updateSteps('git', '0.5.0'), [
    {command: 'git', args: ['pull', '--ff-only']},
    {command: 'npm', args: ['install']},
    {command: 'npm', args: ['run', 'build']},
  ])
  assert.deepEqual(updateSteps('npm-global', '0.5.0'), [
    {command: 'npm', args: ['i', '-g', 'herlink@0.5.0']},
  ])
  assert.equal(updateCommand('scoop', '0.6.4', 'win32'), 'scoop update herlink')
  assert.equal(updateCommand('winget', '0.6.4', 'win32'), 'winget upgrade --id WilberHernan.Herlink')
  assert.equal(
    updateCommand('portable', '0.6.4', 'win32'),
    'https://github.com/WilberHernan/Herlink/releases/download/v0.6.4/herlink-0.6.4-windows-x64.zip',
  )
  assert.equal(canAutoUpdate('git'), true)
  assert.equal(canAutoUpdate('npm-global'), false, 'not auto-applied until herlink is actually published to npm')
  assert.equal(canAutoUpdate('unknown'), false)
  assert.equal(canAutoUpdate('scoop'), false)
  assert.equal(canAutoUpdate('winget'), false)
  const portableRelease = {
    tag: 'v0.6.4',
    version: '0.6.4',
    url: 'https://github.com/WilberHernan/Herlink/releases/tag/v0.6.4',
    portable: {
      url: 'https://github.com/WilberHernan/Herlink/releases/download/v0.6.4/herlink-0.6.4-windows-x64.zip',
      sha256: 'a'.repeat(64),
    },
  }
  assert.equal(canAutoUpdate('portable', portableRelease, 'win32'), true)
  assert.equal(canAutoUpdate('portable', portableRelease, 'linux'), false)
  assert.equal(canAutoUpdate('portable', {tag: 'v0.6.4', version: '0.6.4', url: 'u'}, 'win32'), false)
})

test('parsePortableAsset reads the release zip digest and ignores unusable entries', () => {
  const version = '0.6.4'
  const url = 'https://github.com/WilberHernan/Herlink/releases/download/v0.6.4/herlink-0.6.4-windows-x64.zip'
  const digest = 'sha256:' + 'b'.repeat(64)
  assert.deepEqual(
    parsePortableAsset([{name: 'herlink-0.6.4-windows-x64.zip', browser_download_url: url, digest}], version),
    {url, sha256: 'b'.repeat(64)},
  )
  assert.equal(parsePortableAsset([{name: 'other.zip', browser_download_url: url, digest}], version), undefined)
  assert.equal(parsePortableAsset([{name: 'herlink-0.6.4-windows-x64.zip', browser_download_url: url, digest: 'md5:abc'}], version), undefined)
  assert.equal(parsePortableAsset([{name: 'herlink-0.6.4-windows-x64.zip', browser_download_url: 'http://evil/x.zip', digest}], version), undefined)
  assert.equal(parsePortableAsset('nope', version), undefined)
})

test('update cache round-trips a portable asset and drops a malformed one', async () => {
  await withTempDir(async dir => {
    const file = path.join(dir, 'update-check.json')
    const release = {
      tag: 'v0.6.4',
      version: '0.6.4',
      url: 'https://github.com/WilberHernan/Herlink/releases/tag/v0.6.4',
      portable: {
        url: 'https://github.com/WilberHernan/Herlink/releases/download/v0.6.4/herlink-0.6.4-windows-x64.zip',
        sha256: 'c'.repeat(64),
      },
    }
    await saveUpdateCache({schemaVersion: 1, checkedAt: new Date(NOW).toISOString(), kind: 'release', release}, file)
    assert.deepEqual((await loadUpdateCache(file))?.kind === 'release' && (await loadUpdateCache(file)), {
      schemaVersion: 1,
      checkedAt: new Date(NOW).toISOString(),
      kind: 'release',
      release,
    })

    const bad = parseUpdateCache({
      schemaVersion: 1,
      checkedAt: new Date(NOW).toISOString(),
      kind: 'release',
      release: {...release, portable: {url: 'https://github.com/x/y.zip', sha256: 'nope'}},
    })
    assert.deepEqual(bad?.kind === 'release' ? bad.release.portable : 'x', undefined)
  })
})

test('detectInstallMethod recognises a portable install and the manager paths that own it', async () => {
  await withTempDir(async dir => {
    const root = path.join(dir, 'herlink')
    await fs.mkdir(path.join(root, 'dist'), {recursive: true})
    await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({name: 'herlink', version: '0.6.4'}))
    await fs.writeFile(path.join(root, 'dist', 'cli.js'), '// cli\n')
    await fs.writeFile(path.join(root, 'herlink.cmd'), '@echo off\r\n')
    await fs.writeFile(path.join(root, 'herlink.exe'), 'MZ')
    const cli = path.join(root, 'dist', 'cli.js')
    assert.equal(detectInstallMethod('/elsewhere', cli), 'portable')
    assert.equal(installRootFor('portable', '/elsewhere', cli), root)

    const scoop = path.join(dir, 'scoop', 'apps', 'herlink', 'current')
    await fs.mkdir(path.join(scoop, 'dist'), {recursive: true})
    await fs.writeFile(path.join(scoop, 'package.json'), JSON.stringify({name: 'herlink', version: '0.6.4'}))
    await fs.writeFile(path.join(scoop, 'dist', 'cli.js'), '// cli\n')
    await fs.writeFile(path.join(scoop, 'herlink.cmd'), '@echo off\r\n')
    assert.equal(detectInstallMethod('/elsewhere', path.join(scoop, 'dist', 'cli.js')), 'scoop')

    const winget = path.join(dir, 'Microsoft', 'WinGet', 'Packages', 'WilberHernan.Herlink_portable')
    await fs.mkdir(path.join(winget, 'dist'), {recursive: true})
    await fs.writeFile(path.join(winget, 'package.json'), JSON.stringify({name: 'herlink', version: '0.6.4'}))
    await fs.writeFile(path.join(winget, 'dist', 'cli.js'), '// cli\n')
    await fs.writeFile(path.join(winget, 'herlink.cmd'), '@echo off\r\n')
    assert.equal(detectInstallMethod('/elsewhere', path.join(winget, 'dist', 'cli.js')), 'winget')
  })
})
