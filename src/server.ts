import { readFileSync } from 'node:fs'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { freeUpSpacePrompt } from './prompts/free-up-space.js'
import { MCP_CALL_BUDGET_MS, TOOL_DEFS, renderResult, runTool } from './tools/index.js'

export function version(): string {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
  } catch {
    return '0.0.0'
  }
}

export function createServer(): McpServer {
  const server = new McpServer({ name: 'dissectmac', version: version() })
  for (const def of TOOL_DEFS) {
    server.registerTool(
      def.name,
      { title: def.title, description: def.description, inputSchema: def.inputSchema, annotations: def.annotations },
      async (input: unknown) => {
        try {
          const result = await runTool(def, input, { budgetMs: MCP_CALL_BUDGET_MS })
          return {
            content: [{ type: 'text' as const, text: renderResult(result) }],
            structuredContent: result as unknown as Record<string, unknown>,
          }
        } catch (e) {
          return {
            isError: true,
            content: [{ type: 'text' as const, text: `Unexpected error: ${e instanceof Error ? e.message : String(e)}` }],
          }
        }
      },
    )
  }
  server.registerPrompt(
    'free_up_space',
    {
      title: 'Free up space',
      description: 'Guided, confirm-first workflow to find and Trash what is eating disk space.',
      argsSchema: { target_gb: z.string().optional() },
    },
    ({ target_gb }) => ({
      messages: [{ role: 'user' as const, content: { type: 'text' as const, text: freeUpSpacePrompt(target_gb) } }],
    }),
  )
  return server
}

export async function startStdio(): Promise<void> {
  await createServer().connect(new StdioServerTransport())
}
