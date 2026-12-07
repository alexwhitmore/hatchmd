import { diffLines } from '@hatch/text'
import { arr, describe, jsonLines, ms, num, obj, SessionBuilder, str } from './build.ts'
import type { Session } from './types.ts'

/**
 * The Antigravity CLI (`agy`, Google's agent that runs Gemini 4 Neon) keeps
 * each conversation in `~/.gemini/antigravity-cli/brain/<id>/`, with the
 * steps as JSON lines in `.system_generated/logs/transcript_full.jsonl`
 * (`transcript.jsonl` is the same with long fields cut). Folder, title and
 * parent come from its `conversation_summaries.db`, read separately.
 *
 * Each record is one step:
 * - `USER_INPUT`: the person's prompt inside `<USER_REQUEST>`, followed by
 *   blocks agy adds itself (settings, metadata)
 * - `PLANNER_RESPONSE`: what the model said, its tokens and model, and its
 *   tool calls (`tool_calls[{name, args}]`)
 * - `GENERIC`: one tool result per call, in the same order, with no id. A
 *   failed one has status `ERROR` and an `error` string
 * - `SYSTEM_MESSAGE`: agy's own notes
 *
 * Google publishes no schema for these files (checked against agy 1.5.25), so
 * anything else is counted as unparsed.
 */

export interface AgyMeta {
  /** The folder it ran in */
  cwd?: string
  title?: string
  /** The conversation that started this one, for subagents */
  parent?: string
}

/** The person's own words: the `<USER_REQUEST>` block, without what agy adds around it */
function request(content: string): string {
  const m = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(content)
  if (m) return m[1]!
  return content.replace(/<(ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>[\s\S]*?<\/\1>/g, '')
}

/** agy's argument names, as the other tools spell them, so steps read the same */
function args(input: Record<string, unknown>): Record<string, unknown> {
  return {
    ...input,
    path: str(input.Path) || str(input.TargetFile) || str(input.AbsolutePath) || str(input.path) || undefined,
    command: str(input.CommandLine) || str(input.command) || undefined,
    prompt: str(input.Prompt) || str(input.prompt) || undefined,
    query: str(input.Query) || str(input.query) || str(input.SearchPath) || undefined,
  }
}

const EDITS = /write|edit|replace|patch|create/i

/** Lines added and removed by one edit's arguments: a whole file, or replacements of a part */
function edited(a: Record<string, unknown>): [number, number] {
  const whole = str(a.Content) || str(a.CodeContent) || str(a.content)
  if (whole) return [whole.split('\n').length, 0]
  const parts = [a, ...arr(a.ReplacementChunks), ...arr(a.Edits), ...arr(a.edits)].map(obj)
  let add = 0
  let del = 0
  for (const p of parts) {
    const before = str(p.Target) || str(p.TargetContent) || str(p.oldText) || str(p.old_string)
    const after = str(p.Replacement) || str(p.ReplacementContent) || str(p.newText) || str(p.new_string)
    if (!before && !after) continue
    for (const l of diffLines(before, after)) {
      if (l.kind === 'add') add++
      else if (l.kind === 'del') del++
    }
  }
  return [add, del]
}
/** "5-hour usage limit reached", or a quota error from the model's server */
const LIMIT = /usage limit|quota exceeded|resource[_ ]exhausted|rate limit/i

export function readAgy(text: string, opts: { nativeId: string } & AgyMeta): Session {
  const b = new SessionBuilder('agy', opts.nativeId)
  if (opts.cwd) b.cwd = opts.cwd
  if (opts.title) b.title = opts.title
  if (opts.parent) b.parent = `agy:${opts.parent}`
  /** Tool calls still waiting for their results, oldest first, with the file each would change */
  const waiting: { id: string; file?: [string, number, number] }[] = []
  let n = 0
  for (const rec of jsonLines(text)) {
    if (!rec) {
      b.unparsed++
      continue
    }
    const at = ms(rec.created_at)
    const status = str(rec.status)
    switch (rec.type) {
      case 'USER_INPUT':
        waiting.length = 0
        b.user(request(str(rec.content)), at)
        break
      case 'PLANNER_RESPONSE': {
        if (str(rec.model)) b.model = str(rec.model)
        const input = num(rec.input_tokens)
        if (input || num(rec.output_tokens)) b.addUsage({ input, output: num(rec.output_tokens), cached: num(rec.cache_read_tokens) })
        if (str(rec.content)) b.agent(str(rec.content), at)
        else b.time(at)
        for (const call of arr(rec.tool_calls).map(obj)) {
          const name = str(call.name)
          const a = args(obj(call.args))
          const d = describe(name, a)
          const id = `s${++n}`
          b.step(id, name, d.title, at, d)
          // Counted as changed only once its result says it worked
          const file = str(a.path)
          waiting.push({ id, ...(file && EDITS.test(name) ? { file: [file, ...edited(a)] as [string, number, number] } : {}) })
        }
        if (status === 'ERROR' && LIMIT.test(str(rec.error))) b.limit = at
        break
      }
      case 'GENERIC': {
        // Still running: the step waits for its final status
        if (status === 'RUNNING' || status === 'PENDING') {
          b.time(at)
          break
        }
        const call = waiting.shift()
        const ok = status === 'DONE'
        const content = str(rec.content)
        if (call) {
          b.result(call.id, ok, at, content.length, arr(rec.media).length || undefined, ok ? undefined : str(rec.error) || content || status.toLowerCase())
          if (ok && call.file) b.file(...call.file)
        } else b.time(at)
        break
      }
      case 'SYSTEM_MESSAGE':
        if (status === 'ERROR' && LIMIT.test(str(rec.error) || str(rec.content))) b.limit = at
        b.time(at)
        break
      default:
        b.unparsed++
    }
    if (status === 'CANCELED') b.interrupt(at)
  }
  return b.done()
}
