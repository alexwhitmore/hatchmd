import { toolCall } from './anthropic.ts'
import { ChatFailure, errorDetail, httpError, isAbort, networkError } from './errors.ts'
import { sseEvents } from './sse.ts'
import type { ChatMessage, ChatProvider, ChatRequest, Fetch, StopReason, StreamEvent } from './types.ts'

export interface OpenAiOptions {
  /** Empty for a local server that asks for none (Ollama, LM Studio) */
  apiKey: string
  /** Up to and including /v1. Default https://api.openai.com/v1 */
  baseUrl?: string
  fetch?: Fetch
}

export const OPENAI_BASE = 'https://api.openai.com/v1'

/** The transcript in the shape Chat Completions takes */
export function openAiMessages(system: string, messages: ChatMessage[]): unknown[] {
  const out: unknown[] = system ? [{ role: 'system', content: system }] : []
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', content: m.text })
    else if (m.role === 'tool') for (const r of m.results) out.push({ role: 'tool', tool_call_id: r.id, content: r.output })
    else
      out.push({
        role: 'assistant',
        content: m.text || null,
        ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input) } })) } : {}),
      })
  }
  return out
}

/** The parts of a stream chunk that are read here. Anything may be missing */
type OpenAiChunk = {
  error?: { code?: string | number; message?: string }
  choices?: {
    delta?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown; tool_calls?: { index?: unknown; id?: string; function?: { name?: string; arguments?: string } }[] }
    finish_reason?: string | null
  }[]
}

const STOP: Record<string, StopReason> = { stop: 'end', tool_calls: 'tool_use', function_call: 'tool_use', length: 'length', content_filter: 'refusal' }

/**
 * Any service that speaks OpenAI's Chat Completions: OpenAI, OpenRouter,
 * Ollama, LM Studio and others. Plain fetch and server-sent events, no SDK.
 */
export function openAiProvider(opts: OpenAiOptions): ChatProvider {
  const base = (opts.baseUrl?.trim() || OPENAI_BASE).replace(/\/+$/, '')
  const doFetch: Fetch = opts.fetch ?? ((url, init) => fetch(url, init))
  const auth = (): Record<string, string> => (opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {})
  const service = base === OPENAI_BASE ? 'OpenAI' : 'The server'

  return {
    id: 'openai',
    kind: 'model',

    async models(signal) {
      let res: Response
      try {
        res = await doFetch(`${base}/models`, { headers: auth(), signal })
      } catch (e) {
        if (isAbort(e)) throw e
        throw new ChatFailure(networkError(service, base))
      }
      if (!res.ok) throw new ChatFailure(httpError(service, res.status, await errorDetail(res), opts.apiKey))
      const body = (await res.json()) as { data?: { id: string; name?: string }[] }
      return (body.data ?? []).map((m) => ({ id: m.id, label: m.name ?? m.id })).sort((a, b) => a.label.localeCompare(b.label))
    },

    async *stream(req: ChatRequest, signal: AbortSignal): AsyncGenerator<StreamEvent> {
      let res: Response
      try {
        res = await doFetch(`${base}/chat/completions`, {
          method: 'POST',
          signal,
          headers: { ...auth(), 'content-type': 'application/json' },
          body: JSON.stringify({
            model: req.model,
            stream: true,
            messages: openAiMessages(req.system, req.messages),
            ...(req.tools.length ? { tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) } : {}),
          }),
        })
      } catch (e) {
        if (isAbort(e)) {
          yield { type: 'done', reason: 'stopped' }
          return
        }
        yield { type: 'error', error: networkError(service, base) }
        return
      }
      if (!res.ok || !res.body) {
        yield { type: 'error', error: httpError(service, res.status, await errorDetail(res), opts.apiKey) }
        return
      }

      // A tool call arrives in pieces, told apart by its index: the id and name first, then the arguments bit by bit
      const calls = new Map<number, { id: string; name: string; json: string }>()
      let reason: StopReason = 'end'
      try {
        for await (const ev of sseEvents(res.body)) {
          if (ev.data === '[DONE]') break
          let d: OpenAiChunk
          try {
            d = JSON.parse(ev.data) as OpenAiChunk
          } catch {
            continue
          }
          if (d.error) {
            yield { type: 'error', error: httpError(service, Number(d.error.code) || 400, d.error.message ?? '', opts.apiKey) }
            return
          }
          const choice = d.choices?.[0]
          if (!choice) continue
          const delta = choice.delta ?? {}
          // Servers that show reasoning name it one of two ways (DeepSeek, Ollama and LM Studio among them)
          const thought = typeof delta.reasoning_content === 'string' ? delta.reasoning_content : typeof delta.reasoning === 'string' ? delta.reasoning : ''
          if (thought) yield { type: 'thinking', delta: thought }
          if (typeof delta.content === 'string' && delta.content) yield { type: 'text', delta: delta.content }
          for (const tc of delta.tool_calls ?? []) {
            const i = typeof tc.index === 'number' ? tc.index : calls.size
            const cur = calls.get(i) ?? { id: '', name: '', json: '' }
            if (tc.id) cur.id = tc.id
            if (tc.function?.name) cur.name += tc.function.name
            if (tc.function?.arguments) cur.json += tc.function.arguments
            calls.set(i, cur)
          }
          if (choice.finish_reason) reason = STOP[choice.finish_reason] ?? 'end'
        }
      } catch (e) {
        if (isAbort(e) || signal.aborted) {
          yield { type: 'done', reason: 'stopped' }
          return
        }
        yield { type: 'error', error: { code: 'network', message: 'The answer stopped part way. Check your connection and send again.' } }
        return
      }
      const done = [...calls].sort((a, b) => a[0] - b[0]).map(([i, c]) => c.name && toolCall({ ...c, id: c.id || `call_${i}` }))
      for (const call of done) if (call) yield { type: 'tool_call', call }
      // Some servers say "stop" even when they asked for tools
      yield { type: 'done', reason: calls.size ? 'tool_use' : reason }
    },
  }
}
