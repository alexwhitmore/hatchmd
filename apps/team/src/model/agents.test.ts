import { createHatchMcpServer } from '@hatch/mcp'
import { MemoryFileSystem, Vault } from '@hatch/vault'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'
import { starterWorkspace, Team } from '@hatch/team-model'

/**
 * An agent works on the team through Hatch's MCP server, with no tools of
 * Team's own: everything it needs is a note in the formats Team.md describes.
 */
describe('agents over MCP', () => {
  it('read the guide, file a task, post in chat, and the app sees it all', async () => {
    const now = new Date(2026, 11, 4, 15, 30)
    const fs = new MemoryFileSystem(starterWorkspace(now))
    const { server } = await createHatchMcpServer({ fs, name: 'Northwind' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'agent', version: '0' })
    await Promise.all([server.connect(a), client.connect(b)])
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean }
      expect(r.isError, r.content[0]?.text).toBeFalsy()
      return r.content[0]!.text
    }

    expect(await call('read_note', { note: 'Team' })).toContain('###### Name · HH:MM ^m-<id>')
    await call('create_note', { title: 'Status page', folder: 'Projects/Website', content: 'Uptime for the API.', properties: { id: 'WEB-6', status: 'Todo', priority: 'High', assignee: 'Agent' } })
    await call('append_to_note', { note: 'Chat/general/2026-12-04', content: '###### Agent · 15:30 ^m-agent1\n\nFiled [[Status page]] for the launch.' })

    // The app, opening the same files
    const team = new Team(await Vault.open(fs, 'Northwind'), () => now)
    const task = team.tasks('Projects/Website').find((t) => t.id === 'WEB-6')!
    expect(task).toMatchObject({ title: 'Status page', status: 'Todo', priority: 'High', assignee: 'Agent' })
    expect((await team.messages('general')).at(-1)).toMatchObject({ id: 'm-agent1', author: 'Agent', body: 'Filed [[Status page]] for the launch.' })
    expect(team.mentionedIn(task.path).map((n) => n.path)).toContain('Chat/general/2026-12-04.md')
    // And the next task a person makes doesn't collide with the agent's id
    expect((await team.createTask(team.project('Projects/Website')!, { title: 'After the agent' })).id).toBe('WEB-7')
  })
})
