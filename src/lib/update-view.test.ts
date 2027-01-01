import assert from 'node:assert/strict'
import test from 'node:test'
import {methodLabel, updateLines, updateView} from './update-view.js'

const release = {
  tag: 'v0.5.0',
  version: '0.5.0',
  url: 'https://github.com/WilberHernan/Herlink/releases/tag/v0.5.0',
}

test('checking: the version is on screen before any answer is', () => {
  const view = updateView({kind: 'checking'}, '0.4.0', 'git', 'es')
  assert.equal(view.title, 'Actualizaciones')
  assert.equal(view.current, 'Versión actual: 0.4.0')
  assert.equal(view.message, 'Buscando la última versión…')
  assert.equal(view.tone, 'muted')
  assert.equal(view.command, undefined)
})

test('available: an updatable install offers the in-app apply, not a command to copy', () => {
  const view = updateView({kind: 'available', release}, '0.4.0', 'git', 'es')
  assert.equal(view.message, 'Herlink 0.5.0 está disponible.')
  assert.equal(view.tone, 'accent')
  assert.equal(view.method, 'Método de instalación: checkout de git')
  assert.deepEqual(view.apply, {text: '¿La actualizamos ahora?  s sí · esc ahora no', tone: 'accent'})
  assert.equal(view.command, undefined)
  assert.match(view.release ?? '', /releases\/tag\/v0\.5\.0/)
  assert.equal(view.note, 'Si la aplicás desde acá, herlink se cierra, se actualiza y vuelve solo.')
})

test('available while downloads run: the offer becomes a refusal', () => {
  const view = updateView({kind: 'available', release}, '0.4.0', 'git', 'es', true)
  assert.deepEqual(view.apply, {
    text: 'Hay descargas en curso: esperá a que terminen para poder actualizar.',
    tone: 'warning',
  })
  assert.equal(view.command, undefined)
})

test('available on npm-global keeps the manual text while herlink is unpublished', () => {
  const view = updateView({kind: 'available', release}, '0.4.0', 'npm-global', 'es')
  assert.equal(view.apply, undefined)
  assert.match(view.command ?? '', /a mano/)
  assert.equal(view.note, 'Después de actualizar, reiniciá herlink.')
})

test('an unknown install method says so instead of pretending', () => {
  const view = updateView({kind: 'available', release}, '0.4.0', 'unknown', 'en')
  assert.equal(view.method, 'Install method: unknown')
  assert.match(view.command ?? '', /by hand/)
  assert.doesNotMatch(view.command ?? '', /npm i -g/)
})

test('current and skipped answers carry no command and use the right tone', () => {
  const current = updateView({kind: 'current'}, '0.4.0', 'git', 'es')
  assert.equal(current.message, 'Herlink ya está en la última versión (0.4.0).')
  assert.equal(current.tone, 'success')
  assert.equal(current.command, undefined)

  const offline = updateView({kind: 'skipped', reason: 'offline'}, '0.4.0', 'git', 'es')
  assert.equal(offline.tone, 'muted')
  assert.equal(offline.command, undefined)

  const failed = updateView({kind: 'skipped', reason: 'failed'}, '0.4.0', 'git', 'es')
  assert.equal(failed.tone, 'warning')
})

test('methodLabel names every install method in both locales', () => {
  assert.equal(methodLabel('git', 'es'), 'checkout de git')
  assert.equal(methodLabel('npm-global', 'es'), 'npm global')
  assert.equal(methodLabel('portable', 'es'), 'portable (Windows)')
  assert.equal(methodLabel('scoop', 'es'), 'Scoop')
  assert.equal(methodLabel('winget', 'es'), 'winget')
  assert.equal(methodLabel('unknown', 'es'), 'no reconocido')
  assert.equal(methodLabel('git', 'en'), 'git checkout')
  assert.equal(methodLabel('npm-global', 'en'), 'global npm')
  assert.equal(methodLabel('portable', 'en'), 'portable (Windows)')
  assert.equal(methodLabel('unknown', 'en'), 'unknown')
})

test('updateLines wraps every row inside the column, at the narrowest supported width', () => {
  const view = updateView({kind: 'available', release}, '0.4.0', 'git', 'es')
  const width = 36 // aboutDocWidth(40), the 40x24 pane
  const lines = updateLines(view, width)

  assert.ok(lines.length > 10, 'the document is more than the headline')
  for (const line of lines) {
    assert.ok(line.text.length <= width, `"${line.text}" exceeds ${width} cells`)
  }
  // the apply offer and the notes are still present, just wrapped
  const text = lines.map(line => line.text).join('\n')
  assert.match(text, /actualizamos ahora/)
  assert.match(text, /releases\/tag/)
  assert.equal(lines[0].role, 'title')
  assert.equal(lines[0].bold, true)
  assert.ok(lines.some(line => line.role === 'accent'), 'the apply offer earns the accent')
})

test('a multi-line command keeps one wrapped row per step', () => {
  const view = updateView({kind: 'available', release}, '0.4.0', 'git', 'en')
  const lines = updateLines({...view, command: 'Update with: git pull --ff-only\nnpm install\nnpm run build'}, 36)
  const commandLines = lines.filter(line => line.role === 'accent')
  assert.match(commandLines.map(line => line.text).join(' '), /npm install npm run build/)
  for (const line of commandLines) {
    assert.ok(line.text.length <= 36, `"${line.text}" exceeds 36 cells`)
  }
  assert.equal(lines.filter(line => line.role === 'accent' && line.text === '').length, 0)
})

test('a notice is appended as an error row and never pushed by an empty one', () => {
  const view = updateView({kind: 'current'}, '0.4.0', 'git', 'es')
  assert.ok(!updateLines(view, 36).some(line => line.role === 'error'))
  const withNotice = updateLines(view, 36, 'no hay navegador')
  assert.equal(withNotice.at(-1)?.role, 'error')
  assert.match(withNotice.at(-1)?.text ?? '', /no hay navegador/)
})



test('available on a portable Windows install offers the in-app apply when the zip is verified', () => {
  const portableRelease = {
    ...release,
    portable: {
      url: 'https://github.com/WilberHernan/Herlink/releases/download/v0.5.0/herlink-0.5.0-windows-x64.zip',
      sha256: 'd'.repeat(64),
    },
  }
  const view = updateView({kind: 'available', release: portableRelease}, '0.4.0', 'portable', 'en', false, 'win32')
  assert.deepEqual(view.apply, {text: 'Update now?  y yes · esc not now', tone: 'accent'})
  assert.equal(view.command, undefined)
  assert.match(view.method ?? '', /portable/)
})

test('a portable install without a verified asset falls back to the release zip link', () => {
  const view = updateView({kind: 'available', release}, '0.4.0', 'portable', 'en', false, 'win32')
  assert.equal(view.apply, undefined)
  assert.match(view.command ?? '', /herlink-0\.5\.0-windows-x64\.zip/)
})

test('scoop and winget installs show the manager command, never an in-place swap', () => {
  const scoop = updateView({kind: 'available', release}, '0.4.0', 'scoop', 'en', false, 'win32')
  assert.equal(scoop.command, 'Update with: scoop update herlink')
  assert.equal(scoop.apply, undefined)
  const winget = updateView({kind: 'available', release}, '0.4.0', 'winget', 'en', false, 'win32')
  assert.equal(winget.command, 'Update with: winget upgrade --id WilberHernan.Herlink')
})
