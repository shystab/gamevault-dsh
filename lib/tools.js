const required = (schema, isRequired) => isRequired ? { ...schema, required: true } : schema
const text = (description, isRequired = false) => required({ type: 'string', description }, isRequired)
const flag = (description, isRequired = false) => required({ type: 'boolean', description }, isRequired)
const object = (description, isRequired = false) => required({
  type: 'object', additionalProperties: true, description,
}, isRequired)
const strings = (description, isRequired = false) => required({
  type: 'array', items: { type: 'string' }, description,
}, isRequired)
const choice = (values, description, isRequired = false) => required({
  type: 'string', enum: values, description,
}, isRequired)

const BATCH_IMPORT_LIMITATION = '当前 assistant_bridge.py 没有批量批准入口，不能通过 DSH 确认 paths 批量导入。请在内置 GameVault UI 中确认，或对每个作品分别使用 path 调用 gamevault_import_confirm。'

function output() {
  return {
    schema: { type: 'object', additionalProperties: true },
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
  }
}

function cleanArguments(args, allowed) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new TypeError('Tool arguments must be an object')
  }
  const unknown = Object.keys(args).filter((key) => !allowed.includes(key))
  if (unknown.length) throw new Error(`Unsupported argument(s): ${unknown.join(', ')}`)
  return Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined))
}

function requiredString(args, key) {
  if (typeof args[key] !== 'string' || !args[key].trim() || args[key].includes('\0') || args[key].length > 4096) {
    throw new Error(`${key} must be a non-empty string of at most 4096 characters without NUL characters`)
  }
  return args[key]
}

function bridgeTool({ bridge, name, sharedName, description, parameters = {}, prepare }) {
  const allowed = Object.keys(parameters)
  return {
    name,
    description,
    parameters,
    output: output(),
    async execute(rawArgs = {}) {
      const cleaned = cleanArguments(rawArgs, allowed)
      const args = prepare ? prepare(cleaned) : cleaned
      const result = await bridge.run(sharedName, args)
      return { result }
    },
  }
}

export function createToolDefinitions({ bridge }) {
  if (!bridge || typeof bridge.run !== 'function') throw new TypeError('A GameVault bridge is required')
  const bind = (name, sharedName, description, parameters, prepare) => bridgeTool({
    bridge, name, sharedName, description, parameters, prepare,
  })

  const definitions = [
    bind(
      'gamevault_find_game', 'find_game',
      'Find public game clues. DLsite and Steam searches default to true; set both false for local lookup only.',
      {
        query: text('Original title, localized title, alias, or platform ID.', true),
        dlsite: flag('Enable DLsite official web search; defaults to true.'),
        steam: flag('Enable Steam official web search; defaults to true.'),
      },
      (args) => ({ ...args, query: requiredString(args, 'query') }),
    ),
    bind(
      'gamevault_dlsite_probe', 'dlsite_probe',
      'Read official DLsite clues for an RJ/VJ work ID.',
      { rj: text('DLsite RJ/VJ work ID, for example RJ01000000.', true) },
      (args) => ({ rj: requiredString(args, 'rj') }),
    ),
    bind(
      'gamevault_steam_probe', 'steam_probe',
      'Read official Steam store clues for a numeric appid.',
      { appid: text('Numeric Steam app ID.', true) },
      (args) => ({ appid: requiredString(args, 'appid') }),
    ),
    bind(
      'gamevault_vault_list', 'vault_list',
      'List local GameVault card summaries, optionally filtered by exact status.',
      { status: choice(['pending', 'draft', 'verified', 'needs-review', 'ignored'], 'Optional card status.') },
    ),
    bind(
      'gamevault_vault_get', 'vault_get',
      'Read one local card by accurate ID. Use the returned revision as expected before editing.',
      { id: text('GameVault card ID.', true) },
      (args) => ({ id: requiredString(args, 'id') }),
    ),
    bind('gamevault_vault_missing', 'vault_missing', 'Report metadata and cover gaps for all cards.'),
    bind('gamevault_vault_validate', 'vault_validate', 'Validate cards, aliases, and group consistency read-only.'),
    bind(
      'gamevault_vault_identify', 'vault_identify',
      'Read identification clues from the game directory associated with an existing card ID. This does not probe an arbitrary path.',
      { id: text('Existing GameVault card ID.', true) },
      (args) => ({ id: requiredString(args, 'id') }),
    ),
    bind('gamevault_vault_stats', 'vault_stats', 'Read card counts grouped by status.'),
    bind('gamevault_vault_doctor', 'vault_doctor', 'Check cards, images, and related local data read-only.'),
    bind(
      'gamevault_vault_export', 'vault_export',
      'Refresh offline UI data through the shared export capability and return counts/log.',
    ),
    bind(
      'gamevault_vault_card', 'vault_card',
      'Create, edit, or undo one card. Edit uses patch and revision. Official cover URL is patch._assets.cover; cover is base64 image data. No archive/delete tool is exposed.',
      {
        action: choice(['create', 'edit', 'undo'], 'Single-card operation.', true),
        id: text('Accurate card ID for edit/undo; omit when creating.'),
        patch: object('Card fields accepted by the shared layer. Use series_id for series and _assets.cover for an official cover URL.'),
        cover: text('Base64 image data for one cover, not a file path.'),
        expected: text('Revision returned by vault_get or the previous mutation.'),
        dry_run: flag('Preview create/edit without writing; defaults to false.'),
      },
      (args) => {
        if (args.action === 'create') {
          if (args.id) throw new Error('create allocates a new ID; do not pass id')
          if (!args.patch || typeof args.patch.title_cn !== 'string' || !args.patch.title_cn.trim()) {
            throw new Error('create requires patch.title_cn')
          }
        } else {
          requiredString(args, 'id')
        }
        if (args.action === 'undo' && (args.patch !== undefined || args.cover !== undefined || args.dry_run !== undefined)) {
          throw new Error('undo only accepts action, id, and an optional expected revision')
        }
        return args
      },
    ),
    bind(
      'gamevault_vault_studio', 'vault_studio',
      'Read/list a studio, patch only desc/homepage/links, or undo its latest AI edit. Writes require id and expected revision; logo changes are not exposed.',
      {
        id: text('Studio ID; omit to list studios.'),
        expected: text('Current studio revision for a patch or undo.'),
        undo: flag('Only when the user explicitly requests undo; requires id and expected revision.'),
        patch: object('Only desc, homepage, and links are allowed by the shared layer.'),
      },
      (args) => {
        if (args.undo === true) {
          requiredString(args, 'id')
          requiredString(args, 'expected')
          if (args.patch !== undefined) throw new Error('undo cannot be combined with patch')
        } else if (args.patch !== undefined) {
          if (args.undo !== undefined) throw new Error('undo must be true when provided')
          requiredString(args, 'id')
          requiredString(args, 'expected')
          if (!args.patch || Array.isArray(args.patch) || typeof args.patch !== 'object') {
            throw new Error('patch must be an object')
          }
          const invalid = Object.keys(args.patch).filter((key) => !['desc', 'homepage', 'links'].includes(key))
          if (invalid.length) throw new Error(`Unsupported studio patch field(s): ${invalid.join(', ')}`)
        } else if (args.expected !== undefined || args.undo !== undefined) {
          throw new Error('expected is only valid together with patch; undo must be true')
        }
        return args
      },
    ),
    bind(
      'gamevault_vault_group', 'vault_group',
      'Manage custom groups with list/create/rename/set_color/add_game/remove_game, or undo the latest AI change to one group. Direct group deletion is not exposed.',
      {
        action: choice(['list', 'create', 'rename', 'set_color', 'add_game', 'remove_game', 'undo'], 'Group operation.', true),
        id: text('Group ID or name for rename/set_color/add_game/remove_game.'),
        name: text('Group name for create/rename.'),
        color: text('Group color for set_color.'),
        desc: text('Optional group description for create.'),
        card_id: text('Card ID for add_game/remove_game.'),
      },
      (args) => {
        if (['create', 'rename'].includes(args.action)) requiredString(args, 'name')
        if (['rename', 'set_color', 'add_game', 'remove_game', 'undo'].includes(args.action)) requiredString(args, 'id')
        if (args.action === 'set_color') requiredString(args, 'color')
        if (['add_game', 'remove_game'].includes(args.action)) requiredString(args, 'card_id')
        if (args.action === 'undo' && Object.keys(args).some((key) => !['action', 'id'].includes(key))) {
          throw new Error('group undo only accepts action and id')
        }
        return args
      },
    ),
    bind(
      'gamevault_card_alias_resolve', 'card_alias_resolve',
      'Resolve an accurate ID, alias, or unique title to a card ID.',
      { id: text('Accurate ID, alias, or unique title.', true) },
      (args) => ({ id: requiredString(args, 'id') }),
    ),
    bind(
      'gamevault_import_scan', 'import_scan',
      'Read-only list of first-level game directories under a batch root folder; does not create cards.',
      { folder: text('Explicit batch root folder.', true) },
      (args) => ({ folder: requiredString(args, 'folder') }),
    ),
    bind(
      'gamevault_import_probe', 'import_probe',
      'Read-only probe of one game folder or .exe path; does not execute it or write files.',
      { path: text('Explicit game folder or .exe path.', true) },
      (args) => ({ path: requiredString(args, 'path') }),
    ),
    bind(
      'gamevault_import_confirm', 'import_confirm',
      'Import one probed path as a pending card. For a batch, call separately for each path. Current bridge cannot approve a paths batch; use the built-in UI for that workflow.',
      {
        path: text('One game folder or .exe path to import.'),
        paths: strings('Intercepted only to explain the current batch limitation; never forwarded to the bridge.'),
        root: text('Optional import root accepted by the shared layer.'),
        patch: object('Optional import fields accepted by the shared layer.'),
        cover: text('Base64 cover for single-path import only.'),
      },
      (args) => {
        if (args.paths !== undefined) throw new Error(BATCH_IMPORT_LIMITATION)
        requiredString(args, 'path')
        return args
      },
    ),
  ]

  definitions.push({
    name: 'gamevault_install_guide',
    description: 'Return safe manual GameVault installation and setup instructions. Does not download files or run commands.',
    parameters: {},
    output: output(),
    async execute(rawArgs = {}) {
      cleanArguments(rawArgs, [])
      return {
        result: {
          releaseUrl: 'https://github.com/shystab/GameVault/releases/latest',
          projectUrl: 'https://github.com/shystab/GameVault',
          package: 'GameVault-Tauri-windows-x64.zip',
          requirements: ['Windows 10/11 x64', 'Microsoft Edge WebView2 Runtime'],
          steps: [
            '在浏览器中打开 releaseUrl，核对仓库为 shystab/GameVault，并手动下载 Windows x64 压缩包。',
            '解压到自己明确选择的目录；不要覆盖现有目录，先按常规方式检查下载文件。',
            '手动运行解压目录中的 GameVault.exe，并在应用内选择游戏目录。',
            '把 GAMEVAULT_ROOT 指向包含 assistant_bridge.py 的 GameVault 目录，或在本插件的 Cordis config 中设置 root。',
            '用 dsh --profile <profile> --dump-config 检查插件层，再重启对应 DSH profile。',
          ],
          safety: [
            '本工具不下载、不安装、不启动程序，也不执行任意 shell 命令。',
            '模型和 API Key 只由 DSH 用户在自己的 DSH 配置中管理；GameVault 和本插件不保存 Key。',
            '共享桥接只提供固定白名单能力，不开放 archive、delete 或 lookup_contribute。',
            '当前桥接没有批量导入批准入口；批量目录应逐个 path 导入，或在内置 UI 中确认。',
          ],
        },
      }
    },
  })

  return definitions
}

export { BATCH_IMPORT_LIMITATION }
