// A tiny agent for tests: it speaks the Agent Client Protocol on stdin and
// stdout (one JSON-RPC message per line) and does what the prompt names.
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

type RpcError = { code?: number; message?: string }
type Message = { id?: string | number; method?: string; params?: unknown; result?: unknown; error?: RpcError }
type Waiting = { resolve: (result: unknown) => void; reject: (error: Error) => void }

/** An error the agent answers a request with */
class Refusal extends Error {
  code: number
  constructor(code: number, message: string) {
    super(message)
    this.code = code
  }
}

let cwd = ''
let servers: { name: string }[] = []
let nextId = 1
const waiting = new Map<string | number, Waiting>()
let cancelled: (() => void) | null = null

const send = (m: Message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
const request = <T>(method: string, params: unknown) =>
  new Promise<T>((resolve, reject) => {
    const id = `a${nextId++}`
    waiting.set(id, { resolve: (result) => resolve(result as T), reject })
    send({ id, method, params })
  })
const readFile = async (sessionId: string, path: string) => (await request<{ content: string }>('fs/read_text_file', { sessionId, path })).content
const say = (sessionId: string, text: string) => send({ method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } })

async function prompt({ sessionId, prompt }: { sessionId: string; prompt: { text?: string }[] }) {
  const text = prompt.map((p) => p.text ?? '').join('')
  if (text.includes('signin')) throw new Refusal(-32000, 'Authentication required')
  if (text.includes('write')) {
    const file = `${cwd}/Note.md`
    const before = await readFile(sessionId, file)
    await request('fs/write_text_file', { sessionId, path: file, content: before + 'Added by the agent.\n' })
    const after = await readFile(sessionId, file)
    say(sessionId, `read back: ${after.includes('Added by the agent.') ? 'new text' : 'old text'}`)
  } else if (text.includes('permission')) {
    const toolCall = {
      toolCallId: 't1',
      title: 'Edit Note.md',
      kind: 'edit',
      status: 'pending',
      content: [{ type: 'diff', path: `${cwd}/Note.md`, oldText: 'one\n', newText: 'two\n' }],
      locations: [{ path: `${cwd}/Note.md` }],
    }
    send({ method: 'session/update', params: { sessionId, update: { sessionUpdate: 'tool_call', ...toolCall } } })
    const r = await request<{ outcome: { outcome: string; optionId?: string } }>('session/request_permission', {
      sessionId,
      toolCall,
      options: [
        { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
        { optionId: 'always', name: 'Always allow', kind: 'allow_always' },
        { optionId: 'no', name: 'Reject', kind: 'reject_once' },
      ],
    })
    const picked = r.outcome.outcome === 'selected' ? (r.outcome.optionId ?? 'cancelled') : 'cancelled'
    send({ method: 'session/update', params: { sessionId, update: { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: picked === 'yes' ? 'completed' : 'failed' } } })
    say(sessionId, `answer: ${picked}`)
  } else if (text.includes('on disk')) {
    // A tool of the agent's own, as after "Allow": it changes the file itself and says which
    const file = `${cwd}/Note.md`
    appendFileSync(file, 'Edited on disk by the agent.\n')
    send({
      method: 'session/update',
      params: { sessionId, update: { sessionUpdate: 'tool_call', toolCallId: 't2', title: 'Edit Note.md', kind: 'edit', status: 'completed', locations: [{ path: file }] } },
    })
    say(sessionId, 'edited')
  } else if (text.includes('later')) {
    // Asks for a file once the turn is over, when nobody is answering
    setTimeout(() => {
      readFile(sessionId, `${cwd}/Note.md`).then(
        () => say(sessionId, 'late read: answered'),
        (e: unknown) => say(sessionId, `late read: ${e instanceof Error ? e.message : String(e)}`),
      )
    }, 50)
    say(sessionId, 'will ask later')
  } else if (text.includes('outside')) {
    try {
      await readFile(sessionId, '/etc/hosts')
      say(sessionId, 'read it')
    } catch (e) {
      say(sessionId, `refused: ${e instanceof Error ? e.message : String(e)}`)
    }
  } else if (text.includes('hang')) {
    say(sessionId, 'thinking')
    await new Promise<void>((r) => {
      cancelled = r
    })
    return { stopReason: 'cancelled' }
  } else {
    say(sessionId, 'Hello ')
    say(sessionId, `world, with ${servers.map((s) => s.name).join(',') || 'no'} servers. `)
    say(sessionId, `You said: ${text}`)
  }
  return { stopReason: 'end_turn' }
}

const handlers: Record<string, (params: never) => unknown> = {
  initialize: (p: { protocolVersion: number }) => ({ protocolVersion: p.protocolVersion, agentCapabilities: {}, authMethods: [], agentInfo: { name: 'fake', version: '1' } }),
  'session/new': (p: { cwd: string; mcpServers: { name: string }[] }) => {
    cwd = p.cwd
    servers = p.mcpServers
    return { sessionId: 'sess-1' }
  },
  'session/prompt': prompt,
}

async function answer(id: string | number, method: string, params: unknown) {
  try {
    const h = handlers[method]
    if (!h) throw new Refusal(-32601, 'Method not found')
    send({ id, result: await h(params as never) })
  } catch (e) {
    send({ id, error: { code: e instanceof Refusal ? e.code : -32603, message: e instanceof Error ? e.message : String(e) } })
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  const m = JSON.parse(line) as Message
  if (m.method === 'session/cancel') {
    cancelled?.()
  } else if (m.method && m.id !== undefined) {
    void answer(m.id, m.method, m.params)
  } else if (m.id !== undefined) {
    const w = waiting.get(m.id)
    waiting.delete(m.id)
    if (m.error) w?.reject(new Refusal(m.error.code ?? -32603, m.error.message ?? 'Failed'))
    else w?.resolve(m.result)
  }
})
