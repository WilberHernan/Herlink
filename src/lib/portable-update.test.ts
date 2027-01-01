import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {deflateRawSync} from 'node:zlib'
import {
  applyPortableUpdate,
  crc32,
  extractZipSafely,
  sha256Hex,
  swapPortableInstall,
  validateStagedPortable,
  type PortablePhase,
} from './portable-update.js'

type ZipEntrySpec = {
  name: string
  data?: Buffer
  method?: 0 | 8
  externalAttrs?: number
  corruptCrc?: boolean
}

function makeZip(entries: ZipEntrySpec[]): Buffer {
  const localChunks: Buffer[] = []
  const centralChunks: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const data = entry.data ?? Buffer.alloc(0)
    const method = entry.method ?? 8
    const body = method === 8 ? deflateRawSync(data) : data
    const nameBytes = Buffer.from(entry.name)
    const crc = entry.corruptCrc ? (crc32(data) ^ 1) >>> 0 : crc32(data)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(entry.externalAttrs ?? 0, 38)
    central.writeUInt32LE(offset, 42)

    localChunks.push(local, nameBytes, body)
    centralChunks.push(central, nameBytes)
    offset += local.length + nameBytes.length + body.length
  }
  const central = Buffer.concat(centralChunks)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(central.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localChunks, central, eocd])
}

function installZip(version: string): Buffer {
  return makeZip([
    {name: 'herlink/package.json', data: Buffer.from(JSON.stringify({name: 'herlink', version}))},
    {name: 'herlink/dist/cli.js', data: Buffer.from(`// herlink ${version}\n`)},
    {name: 'herlink/node_modules/dep/index.js', data: Buffer.from('// dep\n')},
    {name: 'herlink/herlink.cmd', data: Buffer.from('@echo off\r\n')},
    {name: 'herlink/LICENSE', data: Buffer.from('MIT\n')},
  ])
}

async function withScratch(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'herlink-portable-'))
  try {
    await run(dir)
  } finally {
    fs.rmSync(dir, {recursive: true, force: true})
  }
}

function writeInstall(root: string, version: string): void {
  fs.mkdirSync(path.join(root, 'dist'), {recursive: true})
  fs.mkdirSync(path.join(root, 'node_modules', 'dep'), {recursive: true})
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'herlink', version}))
  fs.writeFileSync(path.join(root, 'dist', 'cli.js'), `// herlink ${version}\n`)
  fs.writeFileSync(path.join(root, 'node_modules', 'dep', 'index.js'), '// old dep\n')
  fs.writeFileSync(path.join(root, 'herlink.cmd'), '@echo off\r\n')
  fs.writeFileSync(path.join(root, 'herlink.exe'), 'old launcher')
  fs.writeFileSync(path.join(root, 'LICENSE'), 'MIT\n')
}

test('extractZipSafely writes a release-shaped zip and honours stored and deflated entries', async () => {
  await withScratch(async dir => {
    const dest = path.join(dir, 'out')
    extractZipSafely(installZip('0.7.0'), dest)
    assert.equal(
      fs.readFileSync(path.join(dest, 'herlink', 'dist', 'cli.js'), 'utf8'),
      '// herlink 0.7.0\n',
    )
    extractZipSafely(
      makeZip([{name: 'plain/stored.txt', data: Buffer.from('stored\n'), method: 0}]),
      dest,
    )
    assert.equal(fs.readFileSync(path.join(dest, 'plain', 'stored.txt'), 'utf8'), 'stored\n')
  })
})

test('extractZipSafely refuses traversal, absolute paths, drive paths, backslashes and symlinks', async () => {
  await withScratch(async dir => {
    const dest = path.join(dir, 'out')
    const evilNames = ['../evil.txt', 'herlink/../../evil.txt', '/abs/evil.txt', 'C:/evil.txt', 'a\\b.txt']
    for (const name of evilNames) {
      assert.throws(
        () => extractZipSafely(makeZip([{name, data: Buffer.from('x')}]), dest),
        /invalid portable zip/,
        name,
      )
      assert.equal(fs.existsSync(path.join(dir, 'evil.txt')), false, name)
    }
    const symlink = makeZip([
      {name: 'herlink/link', data: Buffer.from('/etc/passwd'), externalAttrs: ((0o120777 & 0xffff) << 16) >>> 0},
    ])
    assert.throws(() => extractZipSafely(symlink, dest), /symlink/)
  })
})

test('extractZipSafely refuses a CRC mismatch and a truncated archive', async () => {
  await withScratch(async dir => {
    const dest = path.join(dir, 'out')
    assert.throws(
      () =>
        extractZipSafely(
          makeZip([{name: 'herlink/package.json', data: Buffer.from('{}'), corruptCrc: true}]),
          dest,
        ),
      /CRC/,
    )
    const good = installZip('0.7.0')
    assert.throws(() => extractZipSafely(good.subarray(0, good.length - 30), dest), /invalid portable zip/)
  })
})

test('validateStagedPortable accepts the nested release layout and refuses a wrong version', async () => {
  await withScratch(async dir => {
    const extractDir = path.join(dir, 'extracted')
    extractZipSafely(installZip('0.7.0'), extractDir)
    assert.equal(validateStagedPortable(extractDir, '0.7.0'), path.join(extractDir, 'herlink'))
    assert.throws(() => validateStagedPortable(extractDir, '0.8.0'), /expected 0\.8\.0/)
  })
})

test('applyPortableUpdate swaps a verified zip in place and leaves user files alone', async () => {
  await withScratch(async dir => {
    const root = path.join(dir, 'herlink')
    writeInstall(root, '0.6.4')
    fs.writeFileSync(path.join(root, 'keep.txt'), 'mine\n')
    const zip = installZip('0.7.0')
    const phases: PortablePhase[] = []
    const result = await applyPortableUpdate({
      asset: {
        url: 'https://github.com/WilberHernan/Herlink/releases/download/v0.7.0/herlink-0.7.0-windows-x64.zip',
        sha256: sha256Hex(zip),
      },
      version: '0.7.0',
      root,
      fetchBinary: async () => ({ok: true, status: 200, arrayBuffer: async () => zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer}),
      onPhase: phase => phases.push(phase),
      platform: 'linux',
    })
    assert.deepEqual(result, {ok: true, version: '0.7.0'})
    assert.deepEqual(phases, ['downloading', 'verifying', 'installing'])
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version, '0.7.0')
    assert.equal(fs.readFileSync(path.join(root, 'dist', 'cli.js'), 'utf8'), '// herlink 0.7.0\n')
    assert.equal(fs.readFileSync(path.join(root, 'keep.txt'), 'utf8'), 'mine\n')
    assert.equal(fs.readFileSync(path.join(root, 'herlink.exe'), 'utf8'), 'old launcher', 'an absent launcher in the zip keeps the installed one')
  })
})

test('applyPortableUpdate refuses a digest mismatch before anything is touched', async () => {
  await withScratch(async dir => {
    const root = path.join(dir, 'herlink')
    writeInstall(root, '0.6.4')
    const zip = installZip('0.7.0')
    const result = await applyPortableUpdate({
      asset: {
        url: 'https://github.com/WilberHernan/Herlink/releases/download/v0.7.0/herlink-0.7.0-windows-x64.zip',
        sha256: '0'.repeat(64),
      },
      version: '0.7.0',
      root,
      fetchBinary: async () => ({ok: true, status: 200, arrayBuffer: async () => zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer}),
      platform: 'linux',
    })
    assert.equal(result.ok, false)
    assert.match(result.ok === false ? result.step : '', /verify/)
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version, '0.6.4')
    assert.equal(fs.readFileSync(path.join(root, 'dist', 'cli.js'), 'utf8'), '// herlink 0.6.4\n')
  })
})

test('swapPortableInstall rolls back to the mirrored install when a copy fails', async () => {
  // A real permission failure mid-swap must leave the old install intact.
  // root and Windows do not make file permission failures reliable here.
  const isRoot = process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() === 0
  if (process.platform === 'win32' || isRoot) return
  await withScratch(async dir => {
    const root = path.join(dir, 'herlink')
    writeInstall(root, '0.6.4')
    const staged = path.join(dir, 'staged')
    writeInstall(staged, '0.7.0')
    // Make one staged file unreadable after dist has already swapped, so the
    // failure happens mid-way and rollback has work to undo.
    const blocked = path.join(staged, 'node_modules', 'dep', 'index.js')
    fs.chmodSync(blocked, 0o000)
    try {
      assert.throws(() => swapPortableInstall(staged, root, undefined, 'linux'))
    } finally {
      fs.chmodSync(blocked, 0o644)
    }
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version, '0.6.4')
    assert.equal(fs.readFileSync(path.join(root, 'dist', 'cli.js'), 'utf8'), '// herlink 0.6.4\n')
    assert.equal(fs.readFileSync(path.join(root, 'node_modules', 'dep', 'index.js'), 'utf8'), '// old dep\n')
  })
})
