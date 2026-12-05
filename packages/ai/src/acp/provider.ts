import type { ProposalBook } from '../proposals.ts'
import type { NoteSource } from '../tools.ts'
import type { ChatError, ChatProvider, ChatRequest, StreamEvent } from '../types.ts'
import type { AgentBridge, AgentEvent, AgentFailure, AgentStatus, AgentToolUpdate } from './protocol.ts'

export interface AgentProviderOptions {
  bridge: AgentBridge
  agent: Pick<AgentStatus, 'id' | 'name' | 'signIn' | 'install'>
  /** The vault folder on disk: the agent's working directory */
  vault: string
  notes: NoteSource
  /** Reads a file that isn't a note (the agent may ask for any file in the vault) */
  readFile(path: string): Promise<string>
  /** Where writes are recorded as proposals, and read back from */
  book: Pick<ProposalBook, 'propose' | 'overlay'>
}

const failure = (agent: AgentProviderOptions['agent'], f: AgentFailure): ChatError => {
  if (f.kind === 'sign_in') return { code: 'sign_in', message: `${agent.name} is not signed in. Run ${agent.signIn} in a terminal and sign in there, then send again.` }
  if (f.kind === 'missing') return { code: 'agent', message: `${agent.name} is not installed on this computer. Settings, AI shows how to install it.` }
  return { code: 'agent', message: `${agent.name} stopped: ${f.message}` }
}

/** Events as they arrive, for a loop that waits on them */
class Queue<T> {
  private items: T[] = []
  private wake: (() => void) | null = null
  push(item: T) {
    this.items.push(item)
    this.wake?.()
  }
  async next(): Promise<T> {
    while (!this.items.length)
      await new Promise<void>((r) => {
        this.wake = r
      })
    this.wake = null
    return this.items.shift()!
  }
}

/**
 * A local agent (Claude Code, Codex, Gemini CLI) as a chat provider. The
 * agent runs in another process on the person's own sign-in, and keeps the
 * conversation itself: each turn sends only the new message.
 *
 * Files the agent asks Hatch for go through Hatch. A read gives the note as
 * the person sees it. A write is not written: it becomes a proposed edit.
 * Anything else the agent wants to do arrives as a permission request for the
 * person to answer. A tool the person allows runs in the agent's own process
 * and can write to disk directly: those files come back as a `changed` event.
 */
export function agentProvider(o: AgentProviderOptions): ChatProvider & { close(): void } {
  const { bridge, agent, book } = o
  /** One agent session per conversation */
  const sessions = new Map<string, string>()
  /** Which session a waiting permission request belongs to */
  const asking = new Map<string, string>()
  /** Sessions with a turn under way. Only then is there anyone to answer the agent */
  const active = new Set<string>()
  /** One listener per session, for as long as the session lives */
  const idle = new Map<string, () => void>()

  const forget = (session: string) => {
    idle.get(session)?.()
    idle.delete(session)
    active.delete(session)
    for (const [key, s] of sessions) if (s === session) sessions.delete(key)
  }
  /**
   * An agent can ask for a file, a write or a permission after its turn ended
   * (a background task, a late tool). Nobody is there to answer, and a request
   * left open would hang the agent: it gets an error at once instead.
   */
  const watch = (session: string) => {
    idle.set(
      session,
      bridge.onEvent((s, ev) => {
        if (s !== session) return
        if (ev.type === 'exit') return forget(session)
        if (active.has(session)) return
        if (ev.type === 'read' || ev.type === 'write') void bridge.fsReply(session, ev.id, { error: 'No turn is active. Files can only be read or changed while answering a message.' })
        else if (ev.type === 'permission') void bridge.permission(session, ev.request.id, null)
      }),
    )
  }

  const read = async (path: string, line?: number, limit?: number) => {
    const text = book.overlay(path) ?? (/\.md$/i.test(path) ? await o.notes.read(path) : await o.readFile(path))
    if (!line && !limit) return text
    const lines = text.split('\n')
    const from = Math.max(0, (line ?? 1) - 1)
    return lines.slice(from, limit ? from + limit : undefined).join('\n')
  }

  return {
    id: `agent:${agent.id}`,
    kind: 'agent',

    answerPermission(requestId, optionId) {
      const session = asking.get(requestId)
      asking.delete(requestId)
      if (session) void bridge.permission(session, requestId, optionId)
    },

    async *stream(req: ChatRequest, signal: AbortSignal): AsyncGenerator<StreamEvent> {
      const key = req.conversation ?? 'default'
      let session = sessions.get(key)
      const last = req.messages[req.messages.length - 1]
      let text = last?.role === 'user' ? last.text : ''
      if (!session) {
        const started = await bridge.start(agent.id, o.vault)
        if (!started.ok) {
          yield { type: 'error', error: failure(agent, started.error) }
          return
        }
        session = started.session
        sessions.set(key, session)
        watch(session)
        // A conversation picked up again after a restart: the new session has not seen what came before
        const earlier = req.messages.slice(0, -1).flatMap((m) => (m.role === 'user' ? [`Person: ${m.text}`] : m.role === 'assistant' && m.text ? [`You: ${m.text}`] : []))
        if (earlier.length) text = `Earlier in this conversation:\n\n${earlier.join('\n\n').slice(-12000)}\n\nNow:\n\n${text}`
      }
      // Stop pressed while the agent was starting: nothing is sent
      if (signal.aborted) {
        yield { type: 'done', reason: 'stopped' }
        return
      }
      const id = session
      const queue = new Queue<AgentEvent | { type: 'end'; stop: string } | { type: 'fail'; error: AgentFailure }>()
      active.add(id)
      const off = bridge.onEvent((s, ev) => s === id && queue.push(ev))
      const onAbort = () => void bridge.cancel(id)
      signal.addEventListener('abort', onAbort)
      const tools = new Map<string, AgentToolUpdate & { paths: string[] }>()
      bridge.prompt(id, text).then(
        (r) => queue.push(r.ok ? { type: 'end', stop: r.stop } : { type: 'fail', error: r.error }),
        (e) => queue.push({ type: 'fail', error: { kind: 'failed', message: e instanceof Error ? e.message : String(e) } }),
      )
      try {
        for (;;) {
          const ev = await queue.next()
          if (ev.type === 'text') yield { type: 'text', delta: ev.delta }
          else if (ev.type === 'thought') yield { type: 'thinking', delta: ev.delta }
          else if (ev.type === 'tool') {
            // A later update names only what changed: keep what is known about each tool
            const known = tools.get(ev.tool.id)
            const t = { ...known, ...ev.tool, paths: [...new Set([...(known?.paths ?? []), ...(ev.tool.paths ?? [])])] }
            tools.set(t.id, t)
            if (!known) yield { type: 'tool_call', call: { id: t.id, name: t.kind ?? 'other', input: { paths: t.paths } }, label: t.title ?? t.kind ?? 'Working' }
            if (ev.tool.status === 'completed' || ev.tool.status === 'failed') {
              yield { type: 'tool_result', result: { id: t.id, name: t.kind ?? 'other', output: '', ...(t.status === 'failed' ? { isError: true } : {}) } }
              // An agent that reads with its own tools: the notes it read
              if (t.status === 'completed' && t.kind === 'read' && t.paths.length) yield { type: 'used', paths: t.paths }
              if (t.status === 'completed' && (t.kind === 'edit' || t.kind === 'delete' || t.kind === 'move') && t.paths.length) yield { type: 'changed', paths: t.paths }
            }
          } else if (ev.type === 'permission') {
            asking.set(ev.request.id, id)
            yield { type: 'permission', request: ev.request }
          } else if (ev.type === 'read') {
            yield { type: 'used', paths: [ev.path] }
            try {
              void bridge.fsReply(id, ev.id, { content: await read(ev.path, ev.line, ev.limit) })
            } catch {
              void bridge.fsReply(id, ev.id, { error: `Could not read ${ev.path}` })
            }
          } else if (ev.type === 'write') {
            // Never written here. It waits for the person, and the agent reads it back as if it were
            let before: string | null = null
            try {
              before = /\.md$/i.test(ev.path) ? await o.notes.read(ev.path) : await o.readFile(ev.path)
            } catch {
              before = null
            }
            const edit = book.propose(ev.path, before, ev.content)
            if (edit) yield { type: 'proposed_edit', edit }
            void bridge.fsReply(id, ev.id, {})
          } else if (ev.type === 'exit') {
            forget(id)
            yield { type: 'error', error: failure(agent, { kind: 'failed', message: ev.message }) }
            return
          } else if (ev.type === 'fail') {
            // A session that failed to answer is started fresh next time
            forget(id)
            void bridge.close(id)
            yield { type: 'error', error: failure(agent, ev.error) }
            return
          } else {
            yield { type: 'done', reason: ev.stop === 'cancelled' ? 'stopped' : ev.stop === 'max_tokens' ? 'length' : ev.stop === 'refusal' ? 'refusal' : 'end' }
            return
          }
        }
      } finally {
        off()
        active.delete(id)
        signal.removeEventListener('abort', onAbort)
        // Questions nobody answered are turned down, so the agent isn't left waiting
        for (const [req, s] of asking) {
          if (s !== id) continue
          asking.delete(req)
          void bridge.permission(id, req, null)
        }
      }
    },

    close() {
      for (const s of [...sessions.values()]) {
        forget(s)
        void bridge.close(s)
      }
    },
  }
}
