# dsh-gamevault

把本地 GameVault 的实际共享能力层接入 DeepSeek Harness（DSH）。插件不使用模型、不接收或保存 API Key；模型与 Key 完全由用户在 DSH 中配置。插件不会读取 Key，也不会把常见凭据环境变量传给 Python 子进程。

- 纯 ESM JavaScript，无构建步骤。
- 适配 `@deepseek-ai/dsh` `>=0.3.0-rc.4 <0.4.0`。
- 只执行固定命令：`python <解析后的 GameVault 根目录>/assistant_bridge.py`，`shell: false`。
- 工具名和参数直接对齐 `assistant_bridge.py` / `ai_capabilities.py`，用户不能选择任意 Python 函数或命令。
- 不提供 `archive`、`delete`、`lookup_contribute`、任意 shell 或任意代码执行。

## 安装

DSH `0.3.0-rc.4` 声明的 Node 范围是 `^24.22.3 || >=26.13.1`。

本插件是独立仓库，不包含在 GameVault 主仓库里。GameVault 需要是带 `assistant_bridge.py` 与 `ai_capabilities.py` 的 AI 版本。

公开仓库（发布后）：

```powershell
dsh plugin --profile gamevault add github:shystab/gamevault-dsh
```

本地开发或离线安装：

```powershell
dsh plugin --profile gamevault add D:\Apps\GameVault-dsh
$env:GAMEVAULT_ROOT = 'D:\Apps\GameVault'
dsh --profile gamevault --dump-config
dsh --profile gamevault
```

`GAMEVAULT_ROOT` 必须指向包含 `assistant_bridge.py` 的 GameVault 根目录。也可以在 profile 的 `cordis.patch.yml` 中配置：

```yaml
- id: gamevault
  config:
    root: 'D:\Apps\GameVault'
    bridgeTimeoutMs: 120000
    maxOutputBytes: 4194304
```

根目录优先级：插件 `config.root` > `GAMEVAULT_ROOT` > 当前工作目录下的 `GameVault`。

`GAMEVAULT_VAULT_BASE` 会原样传给桥接，用于让共享层选择独立 vault 数据根目录；隔离测试用它确保不会读取真实收藏。它不是 Key，也不应指向无关目录。

### 安全安装 GameVault

调用 `gamevault_install_guide` 只返回官方地址和人工步骤，不下载或运行文件：

- 项目：https://github.com/shystab/GameVault
- 最新 Release：https://github.com/shystab/GameVault/releases/latest
- Windows 包：`GameVault-Tauri-windows-x64.zip`

## 工具与实际共享层映射

所有 DSH 工具返回 `{ result: ... }` 作为 canonical object，并以 JSON 文本渲染给模型。

| DSH 工具 | 实际 `tool` | 实际参数 |
|---|---|---|
| `gamevault_find_game` | `find_game` | `query`；可选 `dlsite`、`steam`，二者默认 true |
| `gamevault_dlsite_probe` | `dlsite_probe` | `rj` |
| `gamevault_steam_probe` | `steam_probe` | `appid` 字符串 |
| `gamevault_vault_list` | `vault_list` | 可选 `status=pending/draft/verified/needs-review/ignored` |
| `gamevault_vault_get` | `vault_get` | `id` |
| `gamevault_vault_missing` | `vault_missing` | 无 |
| `gamevault_vault_validate` | `vault_validate` | 无 |
| `gamevault_vault_identify` | `vault_identify` | 已有名片的 `id`，不是任意路径探测 |
| `gamevault_vault_stats` | `vault_stats` | 无 |
| `gamevault_vault_doctor` | `vault_doctor` | 无 |
| `gamevault_vault_export` | `vault_export` | 无；刷新离线 UI 数据并返回 counts/log |
| `gamevault_vault_card` | `vault_card` | `action=create/edit/undo`，可选 `id/patch/cover/expected/dry_run` |
| `gamevault_vault_studio` | `vault_studio` | 可选 `id/expected/patch`；`undo=true` 时撤销该厂商最近一次 AI 修改 |
| `gamevault_vault_group` | `vault_group` | `action=list/create/rename/set_color/add_game/remove_game/undo` 及实际字段；`undo` 只撤销该分组最近一次 AI 修改 |
| `gamevault_card_alias_resolve` | `card_alias_resolve` | `id`：准确 ID、别名或唯一标题 |
| `gamevault_import_scan` | `import_scan` | `folder` |
| `gamevault_import_probe` | `import_probe` | `path` |
| `gamevault_import_confirm` | `import_confirm` | 单作品 `path`，可选 `root/patch/cover` |
| `gamevault_install_guide` | 不调用桥接 | 官方 Release 与人工安装步骤 |

任意路径探测使用 `gamevault_import_probe`；`gamevault_vault_identify` 只扫描已有名片关联目录。

### 名片、封面、系列和厂商

编辑前先调用 `gamevault_vault_get` 获取准确 `id` 与 `revision`，再把 revision 作为 `expected`。

- 普通编辑：`action=edit`、`id`、`patch`、`expected`。
- 安全的写入流程：先对同一编辑设置 `dry_run:true`，检查返回，再以 `dry_run:false` 或省略该字段实际执行。
- 官方封面 URL：放入 `patch._assets.cover`。
- base64 图片：使用顶层 `cover`，不是文件路径。
- 系列：使用 `patch.series_id`。
- 名片撤销：`action=undo`、`id`，可带 `expected`；连续调用会逐次回退最近修改，最后才归档本任务新建的名片。
- 分组撤销：`vault_group` 使用 `action=undo` 和 `id`；厂商撤销：`vault_studio` 使用 `undo=true`、`id` 和当前 `expected`。两者都只回退该对象最近一次 AI 修改，没有全历史一键撤销工具。
- 新建：`action=create` 与 `patch.title_cn`，不能传 `id`。
- 厂商读取：省略 `patch`。厂商修改只支持 `patch.desc/homepage/links`，并需要 `id` 和 `expected`；不支持 logo。
- 分组：使用 `vault_group` 的实际 action；`remove_game` 只移出分组，不删除名片或文件，禁止删除分组。

### 导入与批量限制

单作品流程：

1. `gamevault_import_probe` 探测一个目录或 `.exe`。
2. `gamevault_import_confirm` 用同一个 `path` 创建 pending 名片。
3. 用返回的 `id` 调用 `gamevault_vault_get` 检查结果。

批量目录流程：

1. `gamevault_import_scan(folder)` 只读列出一级游戏目录。
2. 对每个选中目录分别调用 `gamevault_import_probe(path)`。
3. 对每个选中目录分别调用 `gamevault_import_confirm({path})`。

当前 `assistant_bridge.py` 固定 `job_id='bridge'`，且不接收 `allow_batch`。因此本插件**没有虚构的批准工具或批准参数**，也不会把 `paths` 转发给桥接。传入 `paths` 会得到明确限制提示：在内置 GameVault UI 中确认批量导入，或逐个 `path` 调用。若共享层以后真正增加批准协议，再单独添加对应能力。

## 固定桥接协议

插件向 stdin 写入一个 UTF-8 JSON 对象并关闭 stdin：

```json
{"tool":"vault_get","arguments":{"id":"example-id"}}
```

固定 argv 只有桥接脚本路径。桥接 cwd 和 `GAMEVAULT_ROOT` 都是解析后的源码根目录；其他环境变量使用小程序启动白名单，不透传 API Key、token、cookie 或代理凭据。

成功 stdout envelope：

```json
{"ok":true,"result":{"id":"example-id"}}
```

失败 stdout envelope：

```json
{"ok":false,"error":"人类可读错误"}
```

实际桥接失败时退出码为 1。插件会优先解析 stdout envelope，直接呈现共享层错误，而不是把 JSON 当成通用进程诊断。真实 `import_confirm` 当前可能先输出一行 `导出 ...` 日志，因此适配器会在整段解析失败时只读取最后一个非空行的 JSON envelope；其他混杂输出仍会失败。非零退出且没有有效 envelope、无效 JSON、缺少字段、超时或输出超限也会失败。

安全边界仍由共享层最终执行：字段白名单、路径约束、revision、dry-run、备份与撤销。插件的参数转换不替代这些校验。

## 测试

```powershell
cd GameVault-dsh
npm install
npm test
```

Node 内置 `node:test` 使用内存 child process 和假桥接，不需要模型、Key 或真实收藏。覆盖真实共享名称、参数转换、固定 argv、敏感环境隔离、非零退出 envelope、批量限制、导入/撤销流程、真实 DSH 工具注册、渲染格式、SemVer 和发布文件白名单。

需要隔离联调时，使用真实 `assistant_bridge.py` 并把 `GAMEVAULT_VAULT_BASE` 指向独立的虚构 vault，不要指向真实收藏目录。

## 许可

与 GameVault 一样采用 **MITNC-1.0**，不是纯 MIT，也不是 OSI 认可的开源许可。完整条款见本目录 `LICENSE`。
