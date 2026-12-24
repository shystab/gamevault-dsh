import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, Config, inject, name } from '../index.js'

test('DSH plugin exports and registers all tools with injected registry', () => {
  const registered = []
  const ctx = { tools: { register(tool) { registered.push(tool) } } }
  assert.equal(name, 'gamevault')
  assert.deepEqual(inject, ['tools'])
  assert.equal(typeof Config, 'function')
  assert.deepEqual(Config({}), { root: '', bridgeTimeoutMs: 120000, maxOutputBytes: 4194304 })
  apply(ctx, { root: 'mock-vault', bridgeTimeoutMs: 120000, maxOutputBytes: 4194304 })
  assert.equal(registered.length, 19)
  assert.ok(registered.every((tool) => tool && typeof tool === 'object'))
})
