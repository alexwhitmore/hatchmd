import { ChatFailure, errorDetail, httpError, isAbort, networkError } from './errors.ts'
import { sseEvents } from './sse.ts'
import type { ChatMessage, ChatProvider, ChatRequest, Fetch, ModelInfo, StopReason, StreamEvent, ToolCall } from './types.ts'

export interface AnthropicOptions {
  apiKey: string
  /** Default https://api.anthropic.com */
  baseUrl?: string
  fetch?: Fetch
}

/** Shown when the list can't be fetched (no key yet, offline) */
export const ANTHROPIC_MODELS: ModelInfo[] = [
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
]

/** The transcript in the shape the Messages API takes */
export function anthropicMessages(messages: ChatMessage[]): unknown[] {
  return messages.map((m) => {
    if (m.role === 'user') return { role: 'user', content: m.text }
    if (m.role === 'tool') return { role: 'user', content: m.results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.output, ...(r.isError ? { is_error: true } : {}) })) }
    // The answer as Anthropic sent it, signed thinking and all
    if (m.native?.provider === 'anthropic' && m.native.content.length) return { role: 'assistant', content: m.native.content }
    return {
      role: 'assistant',
      content: [...(m.text ? [{ type: 'text', text: m.text }] : []), ...(m.toolCalls ?? []).map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input }))],
    }
  })
}

/** The parts of a stream event that are read here. Anything may be missing */
type AnthropicEvent = {
  type?: string
  index?: number
  content_block?: { type?: string; id?: string; name?: string; data?: string }
  delta?: { type?: string; text?: string; thinking?: string; signature?: string; partial_json?: string; stop_reason?: string }
  error?: { type?: string; message?: string }
}

/**
 * Models that think as they see fit (adaptive thinking): Claude 4.6 and later,
 * and Haiku from 5. Older models refuse the setting, so they get none.
 */
export function thinksAdaptively(model: string): boolean {
  const m = /^claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(model)
  if (!m) return false
  const version = Number(m[2]) + Number(m[3] ?? 0) / 10
  return m[1] === 'haiku' ? version >= 5 : version >= 4.6
}

/** One block of an answer as it arrives */
type Block =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string; signature: string }
  | { type: 'redacted_thinking'; data: string }
  | { type: 'tool_use'; id: string; name: string; json: string }

const STOP: Record<string, StopReason> = { end_turn: 'end', stop_sequence: 'end', tool_use: 'tool_use', max_tokens: 'length', refusal: 'refusal' }

/**
 * Anthropic's Messages API, straight from this device with the person's own
 * key. Plain fetch and server-sent events, no SDK.
 */
export function anthropicProvider(opts: AnthropicOptions): ChatProvider {
  const base = (opts.baseUrl ?? 'https://api.anthropic.com').replace(/\/+$/, '')
  const doFetch: Fetch = opts.fetch ?? ((url, init) => fetch(url, init))
  const headers = () => ({
    'x-api-key': opts.apiKey,
    'anthropic-version': '2023-06-01',
    // Anthropic refuses calls from a browser page unless the page says it means to
    'anthropic-dangerous-direct-browser-access': 'true',
  })

  return {
    id: 'anthropic',
    kind: 'model',

    async models(signal) {
      let res: Response
      try {
        res = await doFetch(`${base}/v1/models?limit=100`, { headers: headers(), signal })
      } catch (e) {
        if (isAbort(e)) throw e
        throw new ChatFailure(networkError('Anthropic', base))
      }
      if (!res.ok) throw new ChatFailure(httpError('Anthropic', res.status, await errorDetail(res), opts.apiKey))
      const body = (await res.json()) as { data?: { id: string; display_name?: string }[] }
      return (body.data ?? []).map((m) => ({ id: m.id, label: m.display_name ?? m.id }))
    },

    async *stream(req: ChatRequest, signal: AbortSignal): AsyncGenerator<StreamEvent> {
      const thinks = thinksAdaptively(req.model)
      let res: Response
      try {
        res = await doFetch(`${base}/v1/messages`, {
          method: 'POST',
          signal,
          headers: { ...headers(), 'content-type': 'application/json' },
          body: JSON.stringify({
            model: req.model,
            max_tokens: req.maxTokens ?? (thinks ? 16000 : 8192),
            stream: true,
            // A short summary of its thinking, so the panel can show it. Thinking itself is the model's choice
            ...(thinks ? { thinking: { type: 'adaptive', display: 'summarized' } } : {}),
            ...(req.system ? { system: req.system } : {}),
            messages: anthropicMessages(req.messages),
            ...(req.tools.length ? { tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) } : {}),
          }),
        })
      } catch (e) {
        if (isAbort(e)) {
          yield { type: 'done', reason: 'stopped' }
          return
        }
        yield { type: 'error', error: networkError('Anthropic', base) }
        return
      }
      if (!res.ok || !res.body) {
        yield { type: 'error', error: httpError('Anthropic', res.status, await errorDetail(res), opts.apiKey) }
        return
      }

      // Every block, kept in order: the answer goes back to the model as it came, thinking and all.
      // Tool input arrives as pieces of JSON, one block at a time
      const blocks = new Map<number, Block>()
      let reason: StopReason = 'end'
      try {
        for await (const ev of sseEvents(res.body)) {
          let d: AnthropicEvent
          try {
            d = JSON.parse(ev.data) as AnthropicEvent
          } catch {
            continue
          }
          const at = d.index ?? 0
          const b = blocks.get(at)
          if (d.type === 'content_block_start') {
            const c = d.content_block
            if (c?.type === 'tool_use') blocks.set(at, { type: 'tool_use', id: c.id ?? '', name: c.name ?? '', json: '' })
            else if (c?.type === 'text') blocks.set(at, { type: 'text', text: '' })
            else if (c?.type === 'thinking') blocks.set(at, { type: 'thinking', thinking: '', signature: '' })
            else if (c?.type === 'redacted_thinking') blocks.set(at, { type: 'redacted_thinking', data: c.data ?? '' })
          } else if (d.type === 'content_block_delta') {
            const t = d.delta?.type
            if (t === 'text_delta' && d.delta?.text) {
              if (b?.type === 'text') b.text += d.delta.text
              else if (!b) blocks.set(at, { type: 'text', text: d.delta.text })
              yield { type: 'text', delta: d.delta.text }
            } else if (t === 'thinking_delta' && b?.type === 'thinking') {
              b.thinking += d.delta?.thinking ?? ''
              if (d.delta?.thinking) yield { type: 'thinking', delta: d.delta.thinking }
            } else if (t === 'signature_delta' && b?.type === 'thinking') b.signature += d.delta?.signature ?? ''
            else if (t === 'input_json_delta' && b?.type === 'tool_use') b.json += d.delta?.partial_json ?? ''
          } else if (d.type === 'content_block_stop') {
            if (b?.type === 'tool_use') yield { type: 'tool_call', call: toolCall(b) }
          } else if (d.type === 'message_delta') {
            if (d.delta?.stop_reason) reason = STOP[d.delta.stop_reason] ?? 'end'
          } else if (d.type === 'error') {
            const kind = d.error?.type === 'overloaded_error' ? 529 : d.error?.type === 'rate_limit_error' ? 429 : 400
            yield { type: 'error', error: httpError('Anthropic', kind, d.error?.message ?? '', opts.apiKey) }
            return
          }
        }
      } catch (e) {
        if (isAbort(e) || signal.aborted) {
          yield { type: 'done', reason: 'stopped' }
          return
        }
        yield { type: 'error', error: { code: 'network', message: 'The answer stopped part way. Check your connection and send again.' } }
        return
      }
      // Only thinking needs the record. Without it the transcript says the same
      const ordered = [...blocks].toSorted((a, b) => a[0] - b[0]).map(([, b]) => b)
      if (ordered.some((b) => b.type !== 'text' && b.type !== 'tool_use')) yield { type: 'native', turn: { provider: 'anthropic', content: ordered.map(nativeBlock) } }
      yield { type: 'done', reason }
    },
  }
}

/** A block as the Messages API takes it back */
function nativeBlock(b: Block): unknown {
  if (b.type === 'tool_use') {
    const { id, name, input } = toolCall(b)
    return { type: 'tool_use', id, name, input }
  }
  return b
}

/** A finished tool call. Input that isn't valid JSON becomes an empty object, and the tool says what is missing */
export function toolCall(t: { id: string; name: string; json: string }): ToolCall {
  let input: unknown = {}
  try {
    input = t.json.trim() ? JSON.parse(t.json) : {}
  } catch {
    input = {}
  }
  return { id: t.id, name: t.name, input: input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {} }
}
