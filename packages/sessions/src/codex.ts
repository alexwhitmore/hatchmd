import { arr, countPatch, describe, jsonLines, ms, num, obj, SessionBuilder, str } from './build.ts'
import type { Session } from './types.ts'

/**
 * Codex writes `~/.codex/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl`. Each
 * line is `{ timestamp, type, payload }`:
 *
 * - `session_meta`: id, cwd, CLI version, git, and the parent for a subagent
 * - `turn_context`: the model and folder for a turn
 * - `response_item`: what went to and from the model (messages, tool calls)
 * - `event_msg`: what the person saw (their prompt, the answer, token counts,
 *   approval requests, turn start and end)
 *
 * Newer versions write the prompt and answer as `event_msg`s and keep the
 * `response_item` messages too, so those are read only when a file has no
 * events (older versions).
 *
 * Newer still, the agent may run commands and edit files from inside its
 * `exec` tool (a script), so the call itself names neither. Each one then
 * comes as an `event_msg` `item_completed`: a `CommandExecution` (the command
 * and its exit code) or a `FileChange` (each file, added, updated with a diff,
 * or deleted). Those are read as steps of their own, unless a call already
 * showed the same command or patch.
 */

/** Text Codex puts into the conversation that the person never typed */
const INJECTED = /^\s*<(environment_context|user_instructions|user_shell_command|turn_aborted|subagent_notification)>|^\s*# AGENTS\.md instructions/

/** A command or file change the agent made from inside a script, as a step */
function completed(b: SessionBuilder, item: Record<string, unknown>, at: number, pending: Map<string, number>) {
  const id = str(item.id)
  if (!id) return
  if (item.type === 'CommandExecution') {
    const command = Array.isArray(item.command) ? item.command.map(String).join(' ') : str(item.command)
    if (!command || b.stepOf(id)) return
    // Already shown from the tool call that ran it: the same command, or it wrapped in a shell (`zsh -lc '…'`)
    const shown = [...pending.keys()].find((c) => c === command || command.includes(c))
    if (shown !== undefined) {
      const left = pending.get(shown)! - 1
      if (left) pending.set(shown, left)
      else pending.delete(shown)
      return
    }
    const ok = item.exit_code === 0 && item.status !== 'failed'
    const printed = str(item.aggregated_output) || str(item.stdout) + str(item.stderr)
    b.step(id, 'exec', `Ran ${command}`, at, { command })
    b.result(id, ok, at, printed.length, undefined, ok ? undefined : printed)
  } else if (item.type === 'FileChange') {
    // An apply_patch call already counted these
    if (b.stepOf(id)?.tool === 'apply_patch') return
    const paths: string[] = []
    for (const [path, raw] of Object.entries(obj(item.changes))) {
      const c = obj(raw)
      const to = str(c.move_path) || path
      const lines = (c.type === 'update' ? str(c.unified_diff) : str(c.content).replace(/\n$/, '')).split('\n')
      const n = c.type === 'update' ? countPatch(lines) : c.type === 'delete' ? { added: 0, removed: lines.length } : { added: lines.length, removed: 0 }
      b.file(to, n.added, n.removed)
      paths.push(to)
    }
    if (!paths.length) return
    // A script's step that turned out to edit files counts as an edit
    const had = b.stepOf(id)
    if (had) had.tool = 'apply_patch'
    b.step(id, 'apply_patch', `Edited ${paths.map((f) => f.split(/[\\/]/).slice(-2).join('/')).join(', ')}`, at, { file: paths[0]! })
    b.result(id, item.status !== 'failed', at)
  }
}

/** Files changed by an apply_patch body */
export function patchFiles(patch: string): { path: string; added: number; removed: number }[] {
  const out: { path: string; added: number; removed: number }[] = []
  let cur: { path: string; lines: string[] } | null = null
  const flush = () => {
    if (cur) out.push({ path: cur.path, ...countPatch(cur.lines) })
    cur = null
  }
  for (const line of patch.split('\n')) {
    const head = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line)
    if (head) {
      flush()
      cur = { path: head[2]!.trim(), lines: [] }
      continue
    }
    if (line.startsWith('*** ')) continue
    cur?.lines.push(line)
  }
  flush()
  return out
}

function argsOf(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string') return obj(raw)
  try {
    return obj(JSON.parse(raw))
  } catch {
    return { input: raw }
  }
}

/** What a command printed, from Codex's JSON wrapper when there is one */
function outputText(raw: unknown): string {
  const text = typeof raw === 'string' ? raw : str(obj(raw).content)
  try {
    const v = obj(JSON.parse(text))
    if (typeof v.output === 'string') return v.output
    const o = obj(v.output)
    // A wrapper in some other shape: its stderr if it has one, never the wrapper itself
    return typeof o.stderr === 'string' ? o.stderr : ''
  } catch {}
  return text
}

function outputOk(raw: unknown): boolean {
  const text = typeof raw === 'string' ? raw : str(obj(raw).content)
  try {
    const exit = obj(obj(JSON.parse(text)).metadata).exit_code
    if (typeof exit === 'number') return exit === 0
  } catch {}
  const m = /Exit code:\s*(\d+)/i.exec(text) ?? /Process exited with code (\d+)/i.exec(text)
  return m ? m[1] === '0' : obj(raw).success !== false
}

export function readCodex(text: string, opts: { nativeId?: string } = {}): Session {
  const b = new SessionBuilder('codex', opts.nativeId ?? '')
  const lines = jsonLines(text)
  const hasEvents = lines.some((l) => l?.type === 'event_msg' && ['user_message', 'agent_message'].includes(str(obj(l.payload).type)))
  let approval = false
  // Commands seen in tool calls and not yet matched to a CommandExecution, so one isn't shown twice
  const pending = new Map<string, number>()

  for (const rec of lines) {
    if (!rec) {
      b.unparsed++
      continue
    }
    const at = ms(rec.timestamp)
    const p = obj(rec.payload)
    switch (rec.type) {
      case 'session_meta': {
        // Some versions nest it: { meta, git }
        const meta = Object.keys(obj(p.meta)).length ? obj(p.meta) : p
        const git = obj(p.git ?? meta.git)
        if (str(meta.id)) b.nativeId = str(meta.id)
        if (str(meta.cwd)) b.cwd = str(meta.cwd)
        if (str(meta.cli_version)) b.version = str(meta.cli_version)
        if (str(git.branch)) b.branch = str(git.branch)
        // A fork the person made stands on its own. Only a subagent belongs under its parent
        const parent = str(meta.parent_thread_id)
        if (parent) b.parent = `codex:${parent}`
        b.time(ms(meta.timestamp) || at)
        break
      }
      case 'turn_context':
        if (str(p.model)) b.model = str(p.model)
        if (str(p.cwd)) b.cwd = str(p.cwd)
        break
      case 'response_item':
        switch (p.type) {
          case 'message': {
            if (hasEvents) break
            const said = arr(p.content)
              .map(obj)
              .map((c) => str(c.text))
              .join('\n')
            if (p.role === 'user') {
              if (!INJECTED.test(said)) b.user(said, at)
            } else if (p.role === 'assistant') b.agent(said, at)
            break
          }
          case 'function_call':
          case 'custom_tool_call':
          case 'local_shell_call': {
            const name = str(p.name) || (p.type === 'local_shell_call' ? 'shell' : 'tool')
            const id = str(p.call_id) || str(p.id)
            const args = p.type === 'custom_tool_call' ? { input: str(p.input) } : p.type === 'local_shell_call' ? obj(p.action) : argsOf(p.arguments)
            const patch = name === 'apply_patch' ? str(args.input) || str(args.patch) : ''
            if (patch) {
              const files = patchFiles(patch)
              for (const f of files) b.file(f.path, f.added, f.removed)
              const short = files.map((f) => f.path.split(/[\\/]/).slice(-2).join('/')).join(', ')
              b.step(id, name, files.length ? `Edited ${short}` : 'Edited files', at, files[0] ? { file: files[0].path } : {})
            } else if (p.type === 'custom_tool_call' && name === 'exec') {
              // A script: what it ran comes after, as items of its own
              b.step(id, name, 'Ran a script', at)
            } else {
              const d = describe(name, args)
              b.step(id, name, d.title, at, d)
              if (d.command) pending.set(d.command, (pending.get(d.command) ?? 0) + 1)
            }
            break
          }
          case 'function_call_output':
          case 'custom_tool_call_output':
            {
              const ok = outputOk(p.output)
              const printed = typeof p.output === 'string' ? p.output : JSON.stringify(p.output ?? '')
              b.result(str(p.call_id), ok, at, printed.length, undefined, ok ? undefined : outputText(p.output))
            }
            break
          case 'reasoning':
          case 'web_search_call':
            break
          default:
            b.unparsed++
        }
        break
      case 'event_msg':
        switch (p.type) {
          case 'user_message':
            approval = false
            if (!INJECTED.test(str(p.message))) b.user(str(p.message), at)
            break
          case 'agent_message':
            approval = false
            b.agent(str(p.message), at)
            break
          case 'token_count': {
            // A running total: the last one is the session's
            const total = obj(obj(p.info).total_token_usage)
            const last = obj(obj(p.info).last_token_usage)
            const prev = b.usage
            if (Object.keys(total).length) {
              b.usage = { input: num(total.input_tokens), output: num(total.output_tokens) + num(total.reasoning_output_tokens), cached: num(total.cached_input_tokens) }
              // Each count follows one model call: the last call's input is how much context it carried
              const calls = (prev?.calls ?? 0) + (Object.keys(last).length ? 1 : 0)
              const peak = Math.max(prev?.peak ?? 0, num(last.input_tokens))
              if (calls) b.usage.calls = calls
              if (peak) b.usage.peak = peak
            }
            break
          }
          case 'turn_aborted':
            b.interrupt(at)
            break
          // A turn that ended at the usage limit says so in its error ("You've hit your usage limit…")
          case 'task_complete':
          case 'error': {
            const error = p.type === 'error' ? p : obj(p.error)
            if (str(error.codex_error_info) === 'usage_limit_exceeded' || /usage limit/i.test(str(error.message))) b.limit = at
            b.time(at)
            break
          }
          case 'exec_approval_request':
          case 'apply_patch_approval_request':
          case 'request_permissions':
            approval = true
            b.time(at)
            break
          case 'item_completed':
            completed(b, obj(p.item), at, pending)
            break
          case 'patch_apply_end':
            for (const [path] of Object.entries(obj(p.changes))) if (!str(p.call_id)) b.file(path, 0, 0)
            break
          default:
            b.time(at)
        }
        break
      // Codex's own bookkeeping: token counts per turn (also in token_count) and what the agent was told
      case 'compacted':
      case 'token_usage_record':
      case 'world_state':
        break
      default:
        b.unparsed++
    }
  }
  const s = b.done()
  // Waiting on an approval the person hasn't answered yet
  if (approval && s.tail !== 'user') s.tail = 'tool'
  return s
}
