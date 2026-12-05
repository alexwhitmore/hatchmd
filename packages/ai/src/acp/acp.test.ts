import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { ProposalBook } from '../proposals.ts'
import type { NoteSource } from '../tools.ts'
import type { ChatProvider, PermissionRequest, StreamEvent } from '../types.ts'
import { AgentManager, detectAgents, findProgram, vaultPath } from './node.ts'
import { agentProvider } from './provider.ts'
import type { AgentDef } from './protocol.ts'

const here = dirname(fileURLToPath(import.meta.url))
const FAKE: AgentDef = { id: 'fake', name: 'Fake agent', command: 'fake-agent', args: [], install: 'npm install -g fake-agent', signIn: 'fake login' }
// An empty folder: the files the agent sees come from `notes`, never from disk
const VAULT = mkdtempSync(join(tmpdir(), 'hatch-acp-'))

let manager: AgentManager | null = null
afterEach(() => manager?.closeAll())

/** A provider over a real child process running the fake agent, with an in-memory vault */
function setup(files: Record<string, string> = { 'Note.md': 'one\n' }) {
  manager = new AgentManager({
    agents: [FAKE],
    locate: () => ({ command: process.execPath, args: [join(here, 'fake-agent.ts')] }),
    mcpServers: (vault) => [{ name: 'hatch', command: process.execPath, args: ['mcp.cjs', vault, '--read-only'], env: [] }],
  })
  const book = new ProposalBook()
  const reads: string[] = []
  const notes: NoteSource = {
    search: () => [],
    list: () => [],
    resolve: (n) => (n in files ? n : null),
    backlinks: () => [],
    read: async (p) => {
      reads.push(p)
      if (!(p in files)) throw new Error('missing')
      return files[p]!
    },
  }
  const provider = agentProvider({ bridge: manager, agent: FAKE, vault: VAULT, notes, readFile: notes.read, book })
  return { provider, book, files, reads }
}

async function turn(provider: ChatProvider, text: string, opts: { signal?: AbortSignal; onPermission?: (r: PermissionRequest) => void } = {}) {
  const events: StreamEvent[] = []
  for await (const ev of provider.stream({ model: '', system: '', tools: [], messages: [{ role: 'user', text }], conversation: 'c1' }, opts.signal ?? new AbortController().signal)) {
    events.push(ev)
    if (ev.type === 'permission') opts.onPermission?.(ev.request)
  }
  const said = events.flatMap((e) => (e.type === 'text' ? [e.delta] : [])).join('')
  return { events, said }
}

describe('a local agent over the Agent Client Protocol', () => {
  it('starts, opens a session with the MCP server, and streams the answer', async () => {
    const { provider } = setup()
    const { events, said } = await turn(provider, 'hi there')
    expect(said).toBe('Hello world, with hatch servers. You said: hi there')
    expect(events.filter((e) => e.type === 'text').length).toBe(3)
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'end' })
    // The same session answers the next message
    expect((await turn(provider, 'again')).said).toContain('You said: again')
    expect((await manager!.agents())[0]).toMatchObject({ id: 'fake', found: true })
  })

  it('turns a file write into a proposal, and never writes', async () => {
    const { provider, book, files } = setup()
    const { events, said } = await turn(provider, 'please write')
    const proposed = events.find((e) => e.type === 'proposed_edit')
    expect(proposed).toMatchObject({ type: 'proposed_edit', edit: { path: 'Note.md', before: 'one\n', after: 'one\nAdded by the agent.\n' } })
    expect(files['Note.md']).toBe('one\n')
    expect(book.pending('Note.md')?.after).toBe('one\nAdded by the agent.\n')
    // The agent reads its own change back, as if it had been written
    expect(said).toBe('read back: new text')
  })

  it('shows a permission request and passes the answer back', async () => {
    const { provider } = setup()
    let asked: PermissionRequest | null = null
    const { events, said } = await turn(provider, 'permission please', {
      onPermission: (r) => {
        asked = r
        provider.answerPermission!(r.id, 'yes')
      },
    })
    expect(asked).toMatchObject({ title: 'Edit Note.md', diffs: [{ path: 'Note.md', before: 'one\n', after: 'two\n' }] })
    expect(asked!.options.map((o) => o.kind)).toEqual(['allow_once', 'allow_always', 'reject_once'])
    expect(said).toBe('answer: yes')
    expect(events.find((e) => e.type === 'tool_call')).toMatchObject({ label: 'Edit Note.md', call: { id: 't1', name: 'edit' } })
    // It changed the file itself after being allowed: the app is told which
    expect(events.find((e) => e.type === 'changed')).toEqual({ type: 'changed', paths: ['Note.md'] })
  })

  it('a rejected or dismissed request reaches the agent as such', async () => {
    const { provider } = setup()
    expect((await turn(provider, 'permission', { onPermission: (r) => provider.answerPermission!(r.id, 'no') })).said).toBe('answer: no')
    expect((await turn(provider, 'permission', { onPermission: (r) => provider.answerPermission!(r.id, null) })).said).toBe('answer: cancelled')
    // An answer the agent never offered counts as no answer
    expect((await turn(provider, 'permission', { onPermission: (r) => provider.answerPermission!(r.id, 'made-up') })).said).toBe('answer: cancelled')
  })

  it('reports a file the agent changed on disk itself, by its vault path', async () => {
    const { provider, book } = setup()
    writeFileSync(join(VAULT, 'Note.md'), 'one\n')
    const { events, said } = await turn(provider, 'edit it on disk')
    expect(said).toBe('edited')
    expect(readFileSync(join(VAULT, 'Note.md'), 'utf8')).toBe('one\nEdited on disk by the agent.\n')
    // Not a proposal: the chat is told which file to take in from disk
    expect(book.pending('Note.md')).toBeUndefined()
    expect(events.find((e) => e.type === 'changed')).toEqual({ type: 'changed', paths: ['Note.md'] })
  })

  it('answers a request that comes between turns with an error, so the agent never hangs', async () => {
    const { provider, reads } = setup()
    const late = new Promise<string>((resolve) => {
      const off = manager!.onEvent((_s, ev) => {
        if (ev.type !== 'text' || !ev.delta.startsWith('late read:')) return
        off()
        resolve(ev.delta)
      })
    })
    expect((await turn(provider, 'ask me later')).said).toBe('will ask later')
    expect(await late).toMatch(/^late read: (?!answered)/)
    expect(reads).toEqual([])
    // The session is still good for the next message
    expect((await turn(provider, 'again')).said).toContain('You said: again')
  })

  it('refuses files outside the vault', async () => {
    const { provider, reads } = setup()
    const { said } = await turn(provider, 'read outside')
    expect(said).toContain('refused:')
    expect(reads).toEqual([])
  })

  it('stop cancels the turn', async () => {
    const { provider } = setup()
    const stop = new AbortController()
    const run = turn(provider, 'hang')
    const run2 = (async () => {
      const events: StreamEvent[] = []
      for await (const ev of provider.stream({ model: '', system: '', tools: [], messages: [{ role: 'user', text: 'hang' }], conversation: 'c2' }, stop.signal)) {
        events.push(ev)
        if (ev.type === 'text') stop.abort()
      }
      return events
    })()
    expect((await run2).at(-1)).toEqual({ type: 'done', reason: 'stopped' })
    manager!.closeAll()
    expect((await run).events.at(-1)).toMatchObject({ type: 'error', error: { code: 'agent' } })
  })

  it('says to sign in from a terminal when the agent is signed out', async () => {
    const { provider } = setup()
    const { events } = await turn(provider, 'signin')
    expect(events.at(-1)).toEqual({ type: 'error', error: { code: 'sign_in', message: 'Fake agent is not signed in. Run fake login in a terminal and sign in there, then send again.' } })
  })

  it('says how to install an agent that is not there', async () => {
    manager = new AgentManager({ agents: [FAKE], locate: () => null })
    const book = new ProposalBook()
    const notes: NoteSource = { search: () => [], list: () => [], resolve: () => null, backlinks: () => [], read: async () => '' }
    const provider = agentProvider({ bridge: manager, agent: FAKE, vault: VAULT, notes, readFile: notes.read, book })
    const { events } = await turn(provider, 'hi')
    expect(events).toEqual([{ type: 'error', error: { code: 'agent', message: 'Fake agent is not installed on this computer. Settings, AI shows how to install it.' } }])
    expect((await manager.agents())[0]!.found).toBe(false)
  })
})

describe('finding agents', () => {
  it('looks through PATH without a shell, and only for plain names', () => {
    const env = { PATH: dirname(process.execPath), HOME: '/nonexistent' }
    expect(findProgram('node', env, process.platform)).toBe(process.execPath)
    expect(findProgram('no-such-program-anywhere', env)).toBeNull()
    expect(findProgram('node; rm -rf /', env)).toBeNull()
    expect(findProgram('../node', env)).toBeNull()
    expect(detectAgents([{ ...FAKE, command: 'node' }, FAKE], env).map((a) => a.found)).toEqual([true, false])
  })

  it('maps agent paths into the vault, or refuses them', () => {
    expect(vaultPath('/v', '/v/Projects/Cabin.md')).toBe('Projects/Cabin.md')
    expect(vaultPath('/v', 'Cabin.md')).toBe('Cabin.md')
    expect(vaultPath('/v', '/v/../etc/passwd')).toBeNull()
    expect(vaultPath('/v', '/etc/passwd')).toBeNull()
    expect(vaultPath('/v', '/v')).toBeNull()
  })
})
