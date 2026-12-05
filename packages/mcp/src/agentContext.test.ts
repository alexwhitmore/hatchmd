import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MemoryFileSystem } from '@hatch/vault'
import { WIKI_NOTE } from '@hatch/wiki-model'
import { expect, it } from 'vitest'
import { createHatchMcpServer } from './server.ts'

// Every agent pays for this text on every task: the repo guide, the skill list, and
// what the MCP server hands a client before it has done anything. The budget only
// goes down on its own. Growing it is a choice someone makes on purpose.
const ROOT = join(import.meta.dirname, '../../..')
const BUDGET_FILE = join(ROOT, 'bench/agent-context.json')
const UPDATE = process.env.HATCH_SHRINK_AGENT_CONTEXT === '1'

const bytes = (s: string) => Buffer.byteLength(s, 'utf8')

async function mcpContext(files: Record<string, string>) {
  const { server } = await createHatchMcpServer({ fs: new MemoryFileSystem(files), name: 'Vault' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'budget', version: '0' })
  await Promise.all([server.connect(a), client.connect(b)])
  const { tools } = await client.listTools()
  const guide = (await client.callTool({ name: 'vault_guide', arguments: {} })) as { content: { text: string }[] }
  return { instructions: client.getInstructions() ?? '', tools: JSON.stringify(tools), guide: guide.content[0]!.text }
}

function skillDescriptions() {
  const dir = join(ROOT, '.claude/skills')
  return readdirSync(dir)
    .map((name) => /^description:(.*)$/m.exec(readFileSync(join(dir, name, 'SKILL.md'), 'utf8'))?.[1] ?? '')
    .join('\n')
}

async function measure() {
  const plain = await mcpContext({ 'Welcome.md': '# Welcome\n' })
  const wiki = await mcpContext({ 'Welcome.md': '# Welcome\n', [WIKI_NOTE]: '# Wiki\n' })
  return {
    'AGENTS.md (root)': bytes(readFileSync(join(ROOT, 'AGENTS.md'), 'utf8')),
    'skill descriptions': bytes(skillDescriptions()),
    'MCP instructions': bytes(plain.instructions),
    'MCP tool list': bytes(plain.tools),
    'MCP tool list in a wiki vault': bytes(wiki.tools),
    'vault_guide on an almost empty vault': bytes(plain.guide),
  }
}

it('keeps the text every agent loads within its budget', async () => {
  const file = JSON.parse(readFileSync(BUDGET_FILE, 'utf8')) as { about: string; bytes: Record<string, number> }
  const got = await measure()
  const grew: string[] = []
  const shrank: string[] = []
  for (const [name, value] of Object.entries(got)) {
    const limit = file.bytes[name]
    if (limit === undefined || value > limit) grew.push(`${name}: ${limit ?? 'none'} -> ${value}`)
    else if (value < limit) shrank.push(`${name}: ${limit} -> ${value}`)
  }
  if (UPDATE && shrank.length) {
    for (const [name, value] of Object.entries(got)) if (value <= (file.bytes[name] ?? 0)) file.bytes[name] = value
    writeFileSync(BUDGET_FILE, JSON.stringify(file, null, 2) + '\n')
  }
  expect(
    grew,
    'Agent context grew. Cut the added text, or raise the number in bench/agent-context.json by hand and say why in the commit. Run the agent eval when the text changes how agents work.',
  ).toEqual([])
  expect(UPDATE ? [] : shrank, 'Agent context shrank. Keep the gain: run with HATCH_SHRINK_AGENT_CONTEXT=1 to lower the budget.').toEqual([])
})
