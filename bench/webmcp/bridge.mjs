/**
 * The agent's side of WebMCP, for the benchmark: an MCP server that hands
 * Claude Code the tools the open Hatch tab registered with
 * document.modelContext, one for one, and runs each through executeTool, the
 * way an agent built into the browser does. Nothing else: no screenshots, no
 * page snapshots, no clicking.
 *
 * Usage (run.mjs starts it): node bench/webmcp/bridge.mjs <cdp url> <log file>
 */
import { appendFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

// The MCP SDK comes from packages/mcp, Playwright from wherever it's installed
const fromMcp = createRequire(fileURLToPath(new URL('../../packages/mcp/package.json', import.meta.url)))
const { Server } = fromMcp('@modelcontextprotocol/sdk/server/index.js')
const { StdioServerTransport } = fromMcp('@modelcontextprotocol/sdk/server/stdio.js')
const { ListToolsRequestSchema, CallToolRequestSchema } = fromMcp('@modelcontextprotocol/sdk/types.js')
const { chromium } = createRequire(import.meta.url)('playwright')

const [cdp, log] = process.argv.slice(2)
const browser = await chromium.connectOverCDP(cdp)
const page =
  browser
    .contexts()[0]
    .pages()
    .find((p) => p.url().includes('localhost')) ?? browser.contexts()[0].pages()[0]

const server = new Server({ name: 'page', version: '1.0.0' }, { capabilities: { tools: {} } })
server.setRequestHandler(ListToolsRequestSchema, async () => {
  const tools = await page.evaluate(async () =>
    (await document.modelContext.getTools()).map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations })),
  )
  return {
    tools: tools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: typeof t.inputSchema === 'string' ? JSON.parse(t.inputSchema) : (t.inputSchema ?? { type: 'object', properties: {} }),
      annotations: { readOnlyHint: !!t.annotations?.readOnlyHint },
    })),
  }
})
server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params
  const out = await page.evaluate(
    async ([name, args]) => {
      const tool = (await document.modelContext.getTools()).find((t) => t.name === name)
      if (!tool) return `Error: the page has no tool ${name}`
      try {
        return String((await document.modelContext.executeTool(tool, args)) ?? 'Done (the page navigated)')
      } catch (e) {
        return `Error: ${e.message}`
      }
    },
    [name, args],
  )
  if (log) appendFileSync(log, JSON.stringify({ tool: name, chars: out.length }) + '\n')
  return { content: [{ type: 'text', text: out }], isError: out.startsWith('Error: ') }
})
await server.connect(new StdioServerTransport())
