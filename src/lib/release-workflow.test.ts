import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

// 9.8: the portable zip's provenance must never silently disappear. The
// attestation step, its two permissions, and running after the upload are
// what make `gh attestation verify` possible for anyone downloading the zip.
test('the release workflow attests the portable zip after publishing it', () => {
  const workflow = fs.readFileSync(
    path.join(process.cwd(), '.github/workflows/release.yml'),
    'utf8',
  )
  assert.match(workflow, /id-token:\s*write/, 'OIDC identity for the signing certificate')
  assert.match(workflow, /attestations:\s*write/, 'permission to persist the attestation')
  const uploadAt = workflow.indexOf('gh release upload')
  const attestAt = workflow.indexOf('actions/attest@v4')
  assert.ok(uploadAt > 0, 'the zip upload step exists')
  assert.ok(attestAt > uploadAt, 'attestation runs only after the zip is published')
  assert.match(workflow.slice(attestAt), /subject-path:\s*\$\{\{\s*env\.ZIP\s*\}\}/)
})
