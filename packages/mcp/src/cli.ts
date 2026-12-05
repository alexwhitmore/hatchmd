#!/usr/bin/env -S npx tsx
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { NodeFileSystem } from '@hatch/vault/node'
import { basename, resolve } from 'node:path'
import { createHatchMcpServer } from './server.ts'

const args = process.argv.slice(2)
const readOnly = args.includes('--read-only')
const dir = args.find((a) => !a.startsWith('--')) ?? process.env.HATCH_VAULT

if (!dir) {
  console.error('Usage: hatch-mcp <vault-folder> [--read-only]')
  process.exit(1)
}

const root = resolve(dir)
const { server } = await createHatchMcpServer({ fs: new NodeFileSystem(root), name: basename(root), readOnly })
await server.connect(new StdioServerTransport())
console.error(`hatch-mcp serving ${root}${readOnly ? ' (read-only)' : ''}`)
