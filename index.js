import Schema from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { createBridge } from './lib/bridge.js'
import { createToolDefinitions } from './lib/tools.js'

export const name = 'gamevault'
export const inject = ['tools']

export const Config = Schema.object({
  root: Schema.string().default(''),
  bridgeTimeoutMs: Schema.number().min(1000).default(120000),
  maxOutputBytes: Schema.number().min(1024).default(4194304),
})

export function apply(ctx, config) {
  const bridge = createBridge(config)
  for (const definition of createToolDefinitions({ bridge })) {
    ctx.tools.register(defineTool(definition))
  }
}
