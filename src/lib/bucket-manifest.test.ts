import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

test('the scoop manifest tracks the package version and the release zip pattern', () => {
  // I keep the bucket honest by test: the manifest version must equal the
  // package version, and the URL must be the exact asset name the release
  // workflow publishes — a rename there breaks installs silently otherwise
  const manifest = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'bucket/herlink.json'), 'utf8')) as {
    version: string
    url: string
    hash: string
    bin: string
    checkver: unknown
    autoupdate: {url: string; hash: {url: string}}
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as {version: string}
  assert.equal(manifest.version, pkg.version)
  assert.equal(
    manifest.url,
    `https://github.com/WilberHernan/Herlink/releases/download/v${pkg.version}/herlink-${pkg.version}-windows-x64.zip`,
  )
  assert.equal(manifest.bin, 'herlink.cmd')
  assert.equal(manifest.checkver, 'github')
  assert.equal(manifest.autoupdate.url, 'https://github.com/WilberHernan/Herlink/releases/download/v$version/herlink-$version-windows-x64.zip')
  assert.equal(manifest.autoupdate.hash.url, '$url.sha256', 'the excavator fills the hash from the published .sha256')
})
