/**
 * A vault as tools for the Vercel AI SDK. The tools are the ones Hatch's MCP
 * server gives Claude Code and Cursor (search, read, create, append, edit a
 * section, the daily note, the vault guide), so an agent built on the AI SDK
 * files notes the same way, and people edit them in Hatch afterwards.
 *
 *   const hatch = await hatchTools({ fs: new NodeFileSystem('./vault') })
 *   const result = streamText({ model, instructions: hatch.instructions, tools: hatch.tools, stopWhen: stepCountIs(8), prompt })
 *
 * The vault can live anywhere a `FileSystem` reaches: a folder on disk, memory,
 * or an object store such as R2 or Vercel Blob (`objectStoreFileSystem`).
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createHatchMcpServer } from '@hatch/mcp'
import type { FileSystem, Vault } from '@hatch/vault'
import { dynamicTool, jsonSchema, type ToolSet } from 'ai'

export { objectStoreFileSystem, type ObjectStore, type StoredObject } from './objectStore.ts'

export interface HatchToolsOptions {
  /** Where the vault's files are */
  fs: FileSystem
  /** The vault's name, used in the instructions. Default "Vault" */
  name?: string
  /** Only the tools that read. Default false */
  readOnly?: boolean
  /** Keep only these tools, by name (`search_notes`, `read_note`, ...) */
  only?: string[]
}

export interface HatchTools {
  /** For `tools` in generateText, streamText or an Agent */
  tools: ToolSet
  /** For `instructions` in generateText or streamText: how the vault is laid out and how to file things in it */
  instructions: string
  /** The vault itself, for reads of your own */
  vault: Vault
  /** Lets the tools go. Calls after this fail */
  close(): Promise<void>
}

/** One tool result as text: MCP returns a list of parts, the model wants one string */
const textOf = (content: unknown) =>
  (Array.isArray(content) ? content : [])
    .map((part: { type?: string; text?: string }) => (part?.type === 'text' ? (part.text ?? '') : ''))
    .filter(Boolean)
    .join('\n')

export async function hatchTools({ fs, name, readOnly = false, only }: HatchToolsOptions): Promise<HatchTools> {
  const { server, vault } = await createHatchMcpServer({ fs, name, readOnly })
  const [toClient, toServer] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'hatch-ai-sdk', version: '0.0.1' })
  await server.connect(toServer)
  await client.connect(toClient)

  const listed = (await client.listTools()).tools
  const keep = only ? new Set(only) : null
  const tools: ToolSet = {}
  for (const t of listed) {
    if (keep && !keep.has(t.name)) continue
    tools[t.name] = dynamicTool({
      description: [t.title, t.description].filter(Boolean).join('. '),
      inputSchema: jsonSchema(t.inputSchema as Parameters<typeof jsonSchema>[0]),
      execute: async (input) => {
        const result = await client.callTool({ name: t.name, arguments: (input ?? {}) as Record<string, unknown> })
        const text = textOf(result.content)
        // A refused call (no such note, a path outside the vault) goes back to the model as an error it can act on
        if (result.isError) throw new Error(text || `${t.name} failed`)
        return text
      },
    })
  }

  return {
    tools,
    instructions: client.getInstructions() ?? '',
    vault,
    close: async () => {
      await client.close()
      await server.close()
    },
  }
}
