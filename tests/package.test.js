import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import semver from 'semver'

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

test('bundle manifest and patch follow the DSH installable format', async () => {
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.main, 'index.js')
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.match(patch, /- insert:\s*\n\s+- id: gamevault\s*\n\s+name: dsh-gamevault/)
  assert.ok(manifest.peerDependencies['@deepseek-ai/dsh-tools'])
  assert.ok(manifest.devDependencies['@deepseek-ai/dsh-tools'])
  assert.ok(manifest.peerDependencies['@deepseek-ai/schemastery'])
  assert.ok(manifest.devDependencies['@deepseek-ai/schemastery'])
})

test('engines.dsh includes the rc.4 prerelease and excludes incompatible releases', () => {
  const range = manifest.engines.dsh
  assert.equal(range, '>=0.3.0-rc.4 <0.4.0')
  assert.equal(semver.satisfies('0.3.0-rc.3', range), false)
  assert.equal(semver.satisfies('0.3.0-rc.4', range), true)
  assert.equal(semver.satisfies('0.3.0-rc.5', range), true)
  assert.equal(semver.satisfies('0.3.0', range), true)
  assert.equal(semver.satisfies('0.4.0-rc.0', range), false)
  assert.equal(semver.satisfies('0.4.0', range), false)
})

test('publish allowlist excludes tests, local config, keys, and collection data', () => {
  assert.deepEqual([...manifest.files].sort(), [
    'LICENSE', 'README.md', 'cordis.patch.yml', 'index.js', 'lib/', 'skills/',
  ].sort())
  const serialized = JSON.stringify(manifest.files)
  for (const forbidden of ['tests', 'cards', 'assets', 'config.local', 'node_modules', '.env', 'design-lab']) {
    assert.equal(serialized.includes(forbidden), false)
  }
  assert.equal(Object.hasOwn(manifest, 'apiKey'), false)
  assert.equal(manifest.license, 'LicenseRef-MITNC-1.0')
})
