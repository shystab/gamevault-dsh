import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'
import { BRIDGE_TOOL_NAMES, createBridge, createSafeEnv, resolveRoot } from '../lib/bridge.js'

function mockProcess({ envelope = { ok: true, result: { seen: true } }, code = 0, stderr = '', onRequest } = {}) {
  const calls = []
  const spawnImpl = (command, args, options) => {
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.stdin = new EventEmitter()
    child.stdout.setEncoding = () => {}
    child.stderr.setEncoding = () => {}
    child.kill = () => true
    child.stdin.end = (payload) => {
      calls.push({ command, args, options, payload })
      onRequest?.(JSON.parse(payload))
      queueMicrotask(() => {
        if (stderr) child.stderr.emit('data', stderr)
        child.stdout.emit('data', typeof envelope === 'string' ? envelope : JSON.stringify(envelope))
        child.emit('close', code)
      })
    }
    return child
  }
  return { calls, spawnImpl }
}

test('bridge uses fixed Python argv, whitelist, JSON stdin, and a safe environment', async () => {
  const root = resolve('tests/fixtures/mock-vault')
  const { calls, spawnImpl } = mockProcess({
    onRequest(request) {
      assert.deepEqual(request, { tool: 'vault_get', arguments: { id: 'mock-card' } })
    },
  })
  const bridge = createBridge({
    root,
    spawnImpl,
    env: {
      PATH: 'mock-path',
      GAMEVAULT_ROOT: 'ignored-env-root',
      GAMEVAULT_VAULT_BASE: 'isolated-vault-base',
      DEEPSEEK_API_KEY: 'sk-not-a-real-key-123456',
      OPENAI_API_KEY: 'not-a-real-key',
      SECRET: 'not-a-secret',
    },
  })

  const result = await bridge.run('vault_get', { id: 'mock-card' })
  assert.deepEqual(result, { seen: true })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].command, 'python')
  assert.deepEqual(calls[0].args, [resolve(root, 'assistant_bridge.py')])
  assert.equal(calls[0].options.shell, false)
  assert.equal(calls[0].options.cwd, root)
  assert.equal(calls[0].options.env.GAMEVAULT_ROOT, root)
  assert.equal(calls[0].options.env.GAMEVAULT_VAULT_BASE, 'isolated-vault-base')
  assert.equal(calls[0].options.env.PATH, 'mock-path')
  assert.equal('DEEPSEEK_API_KEY' in calls[0].options.env, false)
  assert.equal('OPENAI_API_KEY' in calls[0].options.env, false)
  assert.equal('SECRET' in calls[0].options.env, false)
  assert.equal(calls[0].payload.includes('API_KEY'), false)
})

test('config root has priority and filesystem roots are rejected', () => {
  const configured = resolve('configured-vault')
  assert.equal(resolveRoot(configured, { GAMEVAULT_ROOT: 'elsewhere' }), configured)
  assert.equal(resolveRoot('', {}, resolve('cwd')), resolve('cwd', 'GameVault'))
  assert.throws(() => resolveRoot(resolve('.').split(/[\\/]/)[0] + (process.platform === 'win32' ? '\\' : '/'), {}))
})

test('safe environment is an allowlist, not a copy of process.env', () => {
  const safe = createSafeEnv({ PATH: 'safe', AWS_SECRET_ACCESS_KEY: 'mock', TOKEN: 'mock' }, resolve('mock-vault'))
  assert.equal(safe.PATH, 'safe')
  assert.equal(Object.hasOwn(safe, 'AWS_SECRET_ACCESS_KEY'), false)
  assert.equal(Object.hasOwn(safe, 'TOKEN'), false)
  assert.equal(safe.PYTHONUTF8, '1')
})

test('arbitrary or dangerous bridge names are rejected before spawn', async () => {
  const { calls, spawnImpl } = mockProcess()
  const bridge = createBridge({ root: resolve('mock-vault'), spawnImpl })
  for (const tool of ['delete', 'archive', 'lookup_contribute', 'vault_import', 'vault_undo', 'child_process', '__proto__']) {
    await assert.rejects(bridge.run(tool, {}), /not allowed/)
  }
  assert.equal(calls.length, 0)
  assert.equal(BRIDGE_TOOL_NAMES.includes('lookup_contribute'), false)
  assert.equal(BRIDGE_TOOL_NAMES.includes('import_scan'), true)
  assert.equal(BRIDGE_TOOL_NAMES.includes('import_probe'), true)
  assert.equal(BRIDGE_TOOL_NAMES.includes('import_confirm'), true)
  assert.equal(BRIDGE_TOOL_NAMES.includes('vault_import'), false)
  assert.equal(BRIDGE_TOOL_NAMES.includes('vault_undo'), false)
})

test('bridge validates failure envelopes, invalid JSON, and nonzero exits', async () => {
  const root = resolve('mock-vault')
  await assert.rejects(
    createBridge({ root, spawnImpl: mockProcess({ code: 1, envelope: { ok: false, error: 'mock failure' } }).spawnImpl }).run('vault_stats'),
    /^Error: GameVault bridge failed: mock failure$/,
  )
  await assert.rejects(
    createBridge({ root, spawnImpl: mockProcess({ envelope: 'not json' }).spawnImpl }).run('vault_stats'),
    /JSON|invalid/i,
  )
  await assert.rejects(
    createBridge({ root, spawnImpl: mockProcess({ code: 2, stderr: 'mock diagnostic' }).spawnImpl }).run('vault_stats'),
    /code 2: mock diagnostic/,
  )
  await assert.rejects(
    createBridge({ root, spawnImpl: mockProcess({ envelope: { ok: true } }).spawnImpl }).run('vault_stats'),
    /missing result/,
  )
})

test('sensitive fields and common credential strings are redacted from results', async () => {
  const { spawnImpl } = mockProcess({
    envelope: {
      ok: true,
      result: {
        apiKey: 'sk-not-a-real-key-123456',
        nested: { authorization: 'Bearer not-a-real-token' },
        message: 'apiKey=sk-not-a-real-key-123456',
        safe: 'mock value',
      },
    },
  })
  const result = await createBridge({ root: resolve('mock-vault'), spawnImpl }).run('vault_stats')
  assert.equal(result.apiKey, '[REDACTED]')
  assert.equal(result.nested.authorization, '[REDACTED]')
  assert.equal(result.message.includes('sk-not-a-real-key'), false)
  assert.equal(result.safe, 'mock value')
})


test('batch confirmation errors explain the current no-approval bridge limitation', async () => {
  const { spawnImpl } = mockProcess({
    code: 1,
    envelope: { ok: false, error: '批量导入需要用户确认' },
  })
  await assert.rejects(
    createBridge({ root: resolve('mock-vault'), spawnImpl }).run('import_confirm', { paths: ['one', 'two'] }),
    /没有批量批准入口.*内置 GameVault UI.*分别使用 path/,
  )
})


test('accepts the real import export log before the final JSON envelope', async () => {
  const { spawnImpl } = mockProcess({
    envelope: '导出 {\'cards\': 1}\n{"ok":true,"result":{"count":1,"ids":["synthetic"]}}',
  })
  const result = await createBridge({ root: resolve('mock-vault'), spawnImpl }).run('import_confirm', { path: 'synthetic' })
  assert.deepEqual(result, { count: 1, ids: ['synthetic'] })
})
