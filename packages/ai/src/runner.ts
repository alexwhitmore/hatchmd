import type { Tool } from './tools.ts'
import type { ChatMessage, ChatProvider, NativeTurn, StopReason, StreamEvent, ToolCall, ToolResult } from './types.ts'

export interface TurnOptions {
  provider: ChatProvider
  model: string
  system: string
  /** The transcript so far, ending with the person's message */
  messages: ChatMessage[]
  tools: Tool[]
  signal: AbortSignal
  conversation?: string
  /** How many times the model may ask for tools before the turn is ended. Default 16 */
  maxSteps?: number
}

/**
 * Runs one turn: the person's message in, the answer out. With a `model`
 * provider it loops: ask the model, run the tools it asked for, hand the
 * results back, until it answers without asking for more. An `agent`
 * provider does all of that itself and is passed straight through.
 *
 * It yields what happens as it happens. When it is done, the generator's
 * return value is the messages to add to the transcript.
 */
export async function* runTurn(o: TurnOptions): AsyncGenerator<StreamEvent, ChatMessage[]> {
  const added: ChatMessage[] = []
  const maxSteps = o.maxSteps ?? 16
  const byName = new Map(o.tools.map((t) => [t.name, t]))
  const specs = o.provider.kind === 'agent' ? [] : o.tools.map(({ name, description, parameters }) => ({ name, description, parameters }))

  for (let step = 0; step < maxSteps; step++) {
    let text = ''
    let native: NativeTurn | undefined
    const calls: ToolCall[] = []
    let reason: StopReason = 'end'
    let failed = false
    const request = { model: o.model, system: o.system, messages: [...o.messages, ...added], tools: specs, conversation: o.conversation }
    for await (const ev of o.provider.stream(request, o.signal)) {
      if (ev.type === 'done') {
        reason = ev.reason
        continue
      }
      if (ev.type === 'native') {
        native = ev.turn
        continue
      }
      if (ev.type === 'text') text += ev.delta
      else if (ev.type === 'tool_call' && o.provider.kind === 'model') calls.push(ev.call)
      else if (ev.type === 'error') failed = true
      yield ev
    }
    const stopped = o.signal.aborted || reason === 'stopped'
    // What was said before a stop or a failure is kept. Tool calls nobody answered are not: a model refuses a transcript that has them
    const keepCalls = !stopped && !failed && calls.length > 0
    // So is the provider's own record, which names the same calls: only a turn that ended cleanly keeps it
    const keepNative = native && !stopped && !failed
    if (text || keepCalls) added.push({ role: 'assistant', text, ...(keepCalls ? { toolCalls: calls } : {}), ...(keepNative ? { native } : {}) })
    if (failed) return added
    if (stopped) {
      yield { type: 'done', reason: 'stopped' }
      return added
    }
    if (!calls.length) {
      yield { type: 'done', reason }
      return added
    }

    const results: ToolResult[] = []
    for (const call of calls) {
      const tool = byName.get(call.name)
      let result: ToolResult
      if (!tool) result = { id: call.id, name: call.name, output: `There is no tool called ${call.name}.`, isError: true }
      else {
        try {
          const r = await tool.run(call.input)
          for (const ev of r.events ?? []) yield ev
          result = { id: call.id, name: call.name, output: r.output, ...(r.isError ? { isError: true } : {}) }
        } catch (e) {
          result = { id: call.id, name: call.name, output: `The tool failed: ${e instanceof Error ? e.message : String(e)}`, isError: true }
        }
      }
      results.push(result)
      yield { type: 'tool_result', result }
    }
    // Every call gets its result, even after a stop, so the transcript stays one a model accepts
    added.push({ role: 'tool', results })
    if (o.signal.aborted) {
      yield { type: 'done', reason: 'stopped' }
      return added
    }
  }
  yield { type: 'error', error: { code: 'steps', message: `Stopped after ${maxSteps} rounds of looking things up. Ask again with a narrower question.` } }
  return added
}
