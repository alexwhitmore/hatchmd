import { diffLines } from '@hatch/text'
import { arr, describe, jsonLines, ms, num, obj, SessionBuilder, str } from './build.ts'
import type { Session } from './types.ts'

/**
 * Grok Build keeps each session in a folder,
 * `~/.grok/sessions/<url-encoded working folder>/<session id>/`, with:
 *
 * - `summary.json`: the id, folder, times and model
 * - `updates.jsonl`: the conversation as Agent Client Protocol (ACP)
 *   `session/update` notifications, the same messages Hatch's chat reads from
 *   agents
 *
 * xAI publishes no schema for these files, so this reads the ACP updates it
 * knows and counts the rest as unparsed. The first time it meets real files
 * with many unparsed lines, the reader needs a look.
 */

function asText(content: unknown): string {
  const c = obj(content)
  if (c.type === 'text' || typeof c.text === 'string') return str(c.text)
  return arr(content)
    .map((x) => str(obj(x).text) || str(obj(obj(x).content).text))
    .join('')
}

export function readGrok(updates: string, opts: { nativeId: string; summary?: string; folder?: string }): Session {
  const b = new SessionBuilder('grok', opts.nativeId)
  if (opts.folder) b.cwd = opts.folder
  if (opts.summary) {
    try {
      const s = obj(JSON.parse(opts.summary))
      if (str(s.id) || str(s.sessionId) || str(s.session_id)) b.nativeId = str(s.id) || str(s.sessionId) || str(s.session_id)
      if (str(s.cwd)) b.cwd = str(s.cwd)
      if (str(s.title) || str(s.name)) b.title = str(s.title) || str(s.name)
      if (str(s.current_model_id) || str(s.model)) b.model = str(s.current_model_id) || str(s.model)
      b.time(ms(s.created_at ?? s.createdAt))
      b.time(ms(s.updated_at ?? s.updatedAt))
      if (str(s.parent_session_id) || str(s.parentSessionId)) b.parent = `grok:${str(s.parent_session_id) || str(s.parentSessionId)}`
    } catch {
      b.unparsed++
    }
  }

  let prompt = ''
  for (const rec of jsonLines(updates)) {
    if (!rec) {
      b.unparsed++
      continue
    }
    const params = obj(rec.params)
    const update = obj(params.update ?? rec.update)
    const kind = str(update.sessionUpdate)
    const at = ms(rec.timestamp ?? rec.ts ?? obj(params._meta).timestamp) || b.updated
    const meta = obj(params._meta)
    // A new prompt starts a new user turn even when the last one was also the person's
    const promptId = str(meta.promptId) || str(update.prompt_id)
    if (promptId && promptId !== prompt && kind === 'user_message_chunk') {
      prompt = promptId
      b.chunk('user', asText(update.content), at, true)
      continue
    }
    switch (kind) {
      case 'user_message_chunk':
        b.chunk('user', asText(update.content), at)
        break
      case 'agent_message_chunk':
        b.chunk('agent', asText(update.content), at)
        break
      case 'agent_thought_chunk':
      case 'plan':
      case 'available_commands_update':
      case 'current_mode_update':
      case 'usage_update':
        b.time(at)
        break
      case 'tool_call':
      case 'tool_call_update': {
        const id = str(update.toolCallId)
        const input = obj(update.rawInput)
        const location = str(obj(arr(update.locations)[0]).path)
        const d = describe(str(update.kind) || 'tool', { ...input, ...(location && !input.path && !input.file_path ? { path: location } : {}) })
        if (kind === 'tool_call' || str(update.title)) b.step(id, str(update.kind) || 'tool', str(update.title) || d.title, at, d)
        for (const c of arr(update.content).map(obj)) {
          if (c.type === 'diff' && str(c.path)) {
            const lines = diffLines(str(c.oldText), str(c.newText))
            b.file(str(c.path), lines.filter((l) => l.kind === 'add').length, lines.filter((l) => l.kind === 'del').length)
          }
        }
        if (update.status === 'completed') b.result(id, true, at)
        else if (update.status === 'failed') b.result(id, false, at)
        break
      }
      case 'turn_completed': {
        const u = obj(update.usage)
        b.addUsage({ input: num(u.inputTokens), output: num(u.outputTokens), cached: num(u.cachedReadTokens) })
        b.time(at)
        break
      }
      default:
        b.unparsed++
    }
  }
  return b.done()
}
