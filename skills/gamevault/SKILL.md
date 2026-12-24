---
name: gamevault
description: Use dsh-gamevault tools with the actual GameVault assistant_bridge/ai_capabilities contract to find games, import single paths, and inspect or organize an isolated local collection.
---

# GameVault for DeepSeek Harness

Use `gamevault_*` tools only. Model credentials belong to DSH; never ask GameVault tools to read, store, print, or transmit an API Key.

## Actual capability boundaries

- `gamevault_vault_identify` accepts an existing card `id`; it is not path probing. Use `gamevault_import_probe` for a folder or `.exe` path.
- Never execute a scanned or imported game executable.
- No archive, restore, delete, group-delete, public clue contribution, arbitrary shell, or arbitrary code tool is exposed.
- `remove_game` only removes a card from a custom group.
- Covers and metadata come from official sources. Do not provide game files, keys, cracks, or patches.

## Find and probe

Call `gamevault_find_game` with `query`. DLsite and Steam searches default to enabled; set both `dlsite:false` and `steam:false` for local lookup only.

Use `gamevault_dlsite_probe` with `rj`, or `gamevault_steam_probe` with a numeric string `appid`.

## Import one or many games

For one game, call `gamevault_import_probe({path})`, inspect the result, then call `gamevault_import_confirm({path})`. Read the created card with `gamevault_vault_get`.

For a batch root, call `gamevault_import_scan({folder})`, then probe and confirm each selected path separately. The current bridge cannot receive batch approval and this plugin has no `gamevault_import_approve` tool. Do not claim that user approval in chat enables `paths`; use the built-in UI for an atomic confirmed batch or make separate single-path calls.

## Edit a card safely

1. Resolve the card with `gamevault_card_alias_resolve` or `gamevault_vault_list`.
2. Call `gamevault_vault_get` and retain its accurate `id` and `revision`.
3. Call `gamevault_vault_card` with `action:'edit'`, `id`, `patch`, `expected:revision`, and `dry_run:true`.
4. Show the preview to the user. After approval, repeat with `dry_run:false` and the still-current `expected` revision.
5. To undo a card, call `gamevault_vault_card` with `action:'undo'` and the card `id`; repeated calls step backwards through edits before archiving a card created by AI. For a group, use `gamevault_vault_group` with `action:'undo'` and `id`. For a studio, use `gamevault_vault_studio` with `undo:true`, `id`, and the current `expected` revision. Do not invent a separate all-history undo tool.

Use `patch.series_id` for series. Put an official cover URL in `patch._assets.cover`; top-level `cover` is base64 image data, not a path.

## Studios and groups

`gamevault_vault_studio` reads when `patch` is omitted. A studio patch needs `id` and `expected`, and may contain only `desc`, `homepage`, or `links`.

`gamevault_vault_group` supports `list/create/rename/set_color/add_game/remove_game`. Use `card_id` when changing membership.

## Install GameVault

Call `gamevault_install_guide` and present its official Release URL and manual steps. Do not download, unzip, start installers, or claim installation succeeded without separate explicitly authorized verification.
