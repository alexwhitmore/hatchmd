import { arr, countPatch, describe, jsonLines, ms, num, obj, SessionBuilder, str } from './build.ts'
import type { Session } from './types.ts'

/**
 * Claude Code writes one JSONL file per session in
 * `~/.claude/projects/<folder>/<session id>.jsonl`, and a subagent's own file
 * in `<session id>/subagents/`. Each line is a record: `user` and `assistant`
 * carry an Anthropic API message, others carry titles, costs and settings.
 *
 * The format has no published schema and gains fields often, so this reads
 * only what it needs and counts what it can't place.
 */

/** Text Claude Code adds to a prompt that the person never typed */
const INJECTED =
  /<(system-reminder|local-command-stdout|local-command-stderr|command-stdout|bash-stdout|bash-stderr|task-notification|user-prompt-submit-hook|session-start-hook|ide_selection|ide_opened_file|ide_diagnostics)>[\s\S]*?<\/\1>/g

/** `/review 12` as typed, from the tags Claude Code wraps a slash command in */
function slashCommand(text: string): string | null {
  const name = /<command-name>([^<]*)<\/command-name>/.exec(text)?.[1]?.trim()
  if (!name) return null
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1]?.trim()
  return args ? `${name} ${args}` : name
}

function promptText(raw: string): string {
  const slash = slashCommand(raw)
  if (slash) return slash
  // A shell command typed after `!`
  const bash = /<bash-input>([\s\S]*?)<\/bash-input>/.exec(raw)?.[1]?.trim()
  if (bash) return `!${bash}`
  return raw
    .replace(INJECTED, '')
    .replace(/<command-message>[\s\S]*?<\/command-message>/g, '')
    .trim()
}

const INTERRUPTED = /^\[Request interrupted by user/

/**
 * Claude Code writes an API error as an assistant record of its own
 * (`isApiErrorMessage`), with the error as its text. The usage limit reads
 * "Claude AI usage limit reached|<time>", "5-hour limit reached ∙ resets 3pm"
 * or "You've hit your limit · resets 3pm", depending on the version.
 */
const LIMIT = /usage limit|limit reached|hit your (?:usage )?limit/i

export function readClaude(text: string, opts: { nativeId?: string; parent?: string } = {}): Session {
  const b = new SessionBuilder('claude', opts.nativeId ?? '')
  if (opts.parent) b.parent = opts.parent
  /** One API message is written as several records while it streams: count its usage once */
  const counted = new Set<string>()
  /** Messages in this file, so a summary of another session's thread isn't taken as this one's title */
  const uuids = new Set<string>()
  const summaries: { leaf: string; text: string }[] = []
  let named = false

  for (const rec of jsonLines(text)) {
    if (!rec) {
      b.unparsed++
      continue
    }
    const at = ms(rec.timestamp)
    if (str(rec.uuid)) uuids.add(str(rec.uuid))
    // A subagent's turns, copied into its parent's file. They have a file of their own
    if (rec.isSidechain === true && !opts.parent) continue
    if (!b.nativeId && str(rec.sessionId)) b.nativeId = str(rec.sessionId)
    if (str(rec.cwd)) b.cwd = str(rec.cwd)
    if (str(rec.gitBranch) && str(rec.gitBranch) !== 'HEAD') b.branch = str(rec.gitBranch)
    if (str(rec.version)) b.version = str(rec.version)

    switch (rec.type) {
      case 'user': {
        // Hidden prompts, and the summary Claude Code writes when it compacts a conversation: not the person's words
        if (rec.isMeta === true || rec.isCompactSummary === true) break
        const message = obj(rec.message)
        const content = message.content
        if (typeof content === 'string') {
          if (INTERRUPTED.test(content)) b.interrupt(at)
          else b.user(promptText(content), at)
          break
        }
        const result = obj(rec.toolUseResult)
        for (const block of arr(content).map(obj)) {
          if (block.type === 'text') {
            const t = str(block.text)
            if (INTERRUPTED.test(t)) b.interrupt(at)
            else b.user(promptText(t), at)
          } else if (block.type === 'tool_result') {
            // How much went back into the agent's context: text, and pictures (screenshots)
            const parts = typeof block.content === 'string' ? [{ type: 'text', text: block.content }] : arr(block.content).map(obj)
            const size = parts.reduce((n, p) => n + (p.type === 'text' ? str(p.text).length : 0), 0)
            const images = parts.filter((p) => p.type === 'image').length
            const failed = block.is_error === true
            b.result(str(block.tool_use_id), !failed, at, size, images, failed ? parts.map((p) => (p.type === 'text' ? str(p.text) : '')).join('\n') : undefined)
            // Edits report the change they made as a patch
            const file = str(result.filePath)
            const patch = arr(result.structuredPatch).map(obj)
            if (file && patch.length) {
              const { added, removed } = countPatch(patch.flatMap((h) => arr(h.lines).map(String)))
              b.file(file, added, removed)
            } else if (file && result.type === 'create' && typeof result.content === 'string') {
              b.file(file, result.content.split('\n').length, 0)
            }
          }
        }
        break
      }
      case 'assistant': {
        const message = obj(rec.message)
        // An error Claude Code showed, not something the model said
        if (rec.isApiErrorMessage === true) {
          const said = arr(message.content)
            .map(obj)
            .map((block) => str(block.text))
            .join(' ')
          if (rec.error === 'rate_limit' || LIMIT.test(said)) b.limit = at
          b.time(at)
          break
        }
        if (str(message.model) && !str(message.model).startsWith('<')) b.model = str(message.model)
        const id = str(message.id)
        const usage = obj(message.usage)
        if (id && !counted.has(id) && Object.keys(usage).length) {
          counted.add(id)
          const cachedRead = num(usage.cache_read_input_tokens)
          b.addUsage({ input: num(usage.input_tokens) + cachedRead + num(usage.cache_creation_input_tokens), output: num(usage.output_tokens), cached: cachedRead })
        }
        for (const block of arr(message.content).map(obj)) {
          if (block.type === 'text') b.agent(str(block.text), at)
          else if (block.type === 'tool_use') {
            const name = str(block.name)
            const d = describe(name, obj(block.input))
            b.step(str(block.id), name, d.title, at, d)
          }
        }
        break
      }
      case 'summary':
        if (str(rec.summary)) summaries.push({ leaf: str(rec.leafUuid), text: str(rec.summary) })
        break
      case 'custom-title':
      case 'ai-title':
        if (str(rec.customTitle) || str(rec.title) || str(rec.aiTitle)) {
          b.title = str(rec.customTitle) || str(rec.title) || str(rec.aiTitle)
          named = true
        }
        break
      case 'cost-state':
        if (typeof rec.totalCostUSD === 'number' && b.usage) b.usage.costUsd = rec.totalCostUSD
        else if (typeof rec.totalCostUSD === 'number') b.usage = { input: 0, output: 0, cached: 0, costUsd: rec.totalCostUSD }
        break
      case 'system':
      case 'attachment':
      case 'file-history-snapshot':
      case 'queue-operation':
      case 'last-prompt':
      case 'mode':
      case 'tools-used':
      case 'progress':
        break
      default:
        // Settings and bookkeeping records come and go between versions: only
        // a record that looks like conversation and wasn't read counts
        if (rec.message) b.unparsed++
    }
  }
  if (!named) {
    const own = summaries.filter((s) => !s.leaf || uuids.has(s.leaf)).pop()
    if (own) b.title = own.text
  }
  return b.done()
}
