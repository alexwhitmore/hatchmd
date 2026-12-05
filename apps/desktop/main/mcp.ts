// Hatch's MCP servers as one bundled file (out/mcp.cjs). The desktop app hands
// it to local agents, run by the app's own Node (ELECTRON_RUN_AS_NODE), so it
// works in an installed build with no node_modules.
//
// mcp.cjs <vault-folder> [--read-only]   notes in a vault
// mcp.cjs --sessions <hatch-sessions-folder>   past agent sessions in the repo it runs in, read-only
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { createHatchMcpServer } from '@hatch/mcp'
import { createSessionsMcpServer } from '@hatch/mcp/sessions'
import { NodeFileSystem } from '@hatch/vault/node'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'

async function main() {
  const args = process.argv.slice(2)
  if (args[0] === '--sessions' && args[1]) {
    const dir = resolve(args[1])
    const { server } = await createSessionsMcpServer({ home: homedir(), env: process.env, cwd: process.cwd(), settingsFile: join(dir, 'settings.json'), logFile: join(dir, 'mcp.jsonl') })
    await server.connect(new StdioServerTransport())
    return
  }
  const dir = args.find((a) => !a.startsWith('--'))
  if (!dir) {
    console.error('Usage: mcp.cjs <vault-folder> [--read-only], or mcp.cjs --sessions <hatch-sessions-folder>')
    process.exit(1)
  }
  const root = resolve(dir)
  const { server } = await createHatchMcpServer({ fs: new NodeFileSystem(root), name: basename(root), readOnly: args.includes('--read-only') })
  await server.connect(new StdioServerTransport())
}

void main()
