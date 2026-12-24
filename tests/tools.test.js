import test from 'node:test'
import assert from 'node:assert/strict'
import { BATCH_IMPORT_LIMITATION, createToolDefinitions } from '../lib/tools.js'

function setup() {
  const calls = []
  const bridge = {
    async run(tool, args) {
      calls.push({ tool, args })
      return { echo: args }
    },
  }
  const definitions = createToolDefinitions({ bridge })
  return { calls, definitions, byName: new Map(definitions.map((tool) => [tool.name, tool])) }
}

test('registers actual shared capabilities with friendly gamevault names', () => {
  const { definitions, byName } = setup()
  assert.equal(definitions.length, 19)
  assert.equal(new Set(definitions.map((tool) => tool.name)).size, 19)
  for (const tool of definitions) {
    assert.match(tool.name, /^gamevault_/)
    assert.equal(tool.output.schema.type, 'object')
    assert.equal(tool.output.schema.additionalProperties, true)
    assert.deepEqual(tool.output.render({}, { result: { ok: true } }), [
      { type: 'text', text: JSON.stringify({ result: { ok: true } }, null, 2) },
    ])
  }
  for (const name of ['gamevault_import_scan', 'gamevault_import_probe', 'gamevault_import_confirm', 'gamevault_install_guide']) {
    assert.equal(byName.has(name), true)
  }
  assert.equal(byName.has('gamevault_vault_import'), false)
  assert.equal(byName.has('gamevault_vault_undo'), false)
  assert.equal([...byName.keys()].some((name) => /delete|archive|lookup_contribute|shell|approve/.test(name)), false)
})

test('lookup and official probes map the exact real parameters', async () => {
  const { calls, byName } = setup()
  await byName.get('gamevault_find_game').execute({ query: 'mock game', dlsite: false, steam: false })
  await byName.get('gamevault_dlsite_probe').execute({ rj: 'RJ01000000' })
  await byName.get('gamevault_steam_probe').execute({ appid: '123456' })
  await byName.get('gamevault_vault_list').execute({ status: 'pending' })
  assert.deepEqual(calls.map((call) => call.tool), ['find_game', 'dlsite_probe', 'steam_probe', 'vault_list'])
  assert.deepEqual(calls[0].args, { query: 'mock game', dlsite: false, steam: false })
  assert.deepEqual(calls[1].args, { rj: 'RJ01000000' })
  assert.deepEqual(calls[2].args, { appid: '123456' })
  assert.deepEqual(calls[3].args, { status: 'pending' })
  await assert.rejects(byName.get('gamevault_find_game').execute({ query: 'x', platform: 'steam' }), /Unsupported argument/)
  await assert.rejects(byName.get('gamevault_dlsite_probe').execute({ target: 'RJ01000000' }), /Unsupported argument/)
})

test('unknown and credential arguments never reach the bridge', async () => {
  const { calls, byName } = setup()
  await assert.rejects(byName.get('gamevault_find_game').execute({ query: 'mock', apiKey: 'not-a-key' }), /Unsupported argument/)
  await assert.rejects(byName.get('gamevault_vault_get').execute({ id: 'x', tool: 'delete' }), /Unsupported argument/)
  await assert.rejects(byName.get('gamevault_vault_get').execute({ id: '' }), /non-empty/)
  assert.equal(calls.length, 0)
})

test('card edit uses patch/expected/dry_run and undo uses vault_card', async () => {
  const { calls, byName } = setup()
  const tool = byName.get('gamevault_vault_card')
  await tool.execute({ action: 'edit', id: 'mock-card', patch: { desc: 'preview', series_id: 'series', _assets: { cover: 'https://official.example/cover.jpg' } }, expected: 'rev1', dry_run: true })
  await tool.execute({ action: 'edit', id: 'mock-card', patch: { desc: 'actual' }, expected: 'rev1', dry_run: false })
  await tool.execute({ action: 'undo', id: 'mock-card', expected: 'rev2' })
  assert.deepEqual(calls.map((call) => call.tool), ['vault_card', 'vault_card', 'vault_card'])
  assert.equal(calls[0].args.dry_run, true)
  assert.equal(calls[0].args.patch.series_id, 'series')
  assert.equal(calls[2].args.action, 'undo')
  await assert.rejects(tool.execute({ action: 'undo', id: 'mock-card', patch: { desc: 'bad' } }), /undo only accepts/)
  await assert.rejects(tool.execute({ action: 'create', patch: {} }), /patch.title_cn/)
  await assert.rejects(tool.execute({ action: 'create', id: 'given', patch: { title_cn: 'mock' } }), /do not pass id/)
})

test('identify uses card id while arbitrary path probing uses import_probe', async () => {
  const { calls, byName } = setup()
  await byName.get('gamevault_vault_identify').execute({ id: 'mock-card' })
  await byName.get('gamevault_import_probe').execute({ path: 'mock-folder/game.exe' })
  assert.deepEqual(calls[0], { tool: 'vault_identify', args: { id: 'mock-card' } })
  assert.deepEqual(calls[1], { tool: 'import_probe', args: { path: 'mock-folder/game.exe' } })
  await assert.rejects(byName.get('gamevault_vault_identify').execute({ path: 'wrong' }), /Unsupported argument/)
})

test('studio and group validation follows the shared dispatcher', async () => {
  const { calls, byName } = setup()
  await byName.get('gamevault_vault_studio').execute({ id: 'studio' })
  await assert.rejects(byName.get('gamevault_vault_studio').execute({ id: 'studio', patch: { desc: 'x' } }), /expected/)
  await byName.get('gamevault_vault_studio').execute({ id: 'studio', expected: 'rev', patch: { desc: 'x' } })
  await assert.rejects(byName.get('gamevault_vault_studio').execute({ id: 'studio', expected: 'rev', patch: { logo: 'bad' } }), /Unsupported studio/)
  await byName.get('gamevault_vault_group').execute({ action: 'create', name: 'mock group', desc: 'mock' })
  await byName.get('gamevault_vault_studio').execute({ id: 'studio', expected: 'rev2', undo: true })
  await byName.get('gamevault_vault_group').execute({ action: 'add_game', id: 'group', card_id: 'card' })
  await byName.get('gamevault_vault_group').execute({ action: 'undo', id: 'group' })
  await assert.rejects(byName.get('gamevault_vault_group').execute({ action: 'remove_game', id: 'group' }), /card_id/)
  await assert.rejects(byName.get('gamevault_vault_group').execute({ action: 'undo', id: 'group', name: 'bad' }), /only accepts/)
  await assert.rejects(byName.get('gamevault_vault_studio').execute({ id: 'studio', expected: 'rev2', undo: true, patch: { desc: 'bad' } }), /cannot be combined/)
  assert.deepEqual(calls.map((call) => call.tool), ['vault_studio', 'vault_studio', 'vault_group', 'vault_studio', 'vault_group', 'vault_group'])
  assert.equal(calls[3].args.undo, true)
  assert.equal(calls[5].args.action, 'undo')
})

test('import scan/probe/confirm maps real names and single path arguments', async () => {
  const { calls, byName } = setup()
  await byName.get('gamevault_import_scan').execute({ folder: 'batch-root' })
  await byName.get('gamevault_import_probe').execute({ path: 'batch-root/game-one' })
  await byName.get('gamevault_import_confirm').execute({ path: 'batch-root/game-one', patch: { title_cn: 'mock' } })
  assert.deepEqual(calls.map((call) => call.tool), ['import_scan', 'import_probe', 'import_confirm'])
  assert.deepEqual(calls[2].args, { path: 'batch-root/game-one', patch: { title_cn: 'mock' } })
  await assert.rejects(byName.get('gamevault_import_confirm').execute({ path: 'one', paths: ['one', 'two'] }), (error) => {
    assert.equal(error.message, BATCH_IMPORT_LIMITATION)
    assert.match(error.message, /没有批量批准入口/)
    assert.match(error.message, /分别使用 path/)
    return true
  })
  await assert.rejects(byName.get('gamevault_import_confirm').execute({}), /non-empty/)
  assert.equal(calls.length, 3)
})

test('installation guide never invokes the bridge', async () => {
  const { calls, byName } = setup()
  const guide = await byName.get('gamevault_install_guide').execute({})
  assert.equal(guide.result.releaseUrl, 'https://github.com/shystab/GameVault/releases/latest')
  assert.match(guide.result.safety.join('\n'), /不下载/)
  assert.match(guide.result.safety.join('\n'), /没有批量导入批准入口/)
  assert.equal(calls.length, 0)
})
