import type { Session } from './types.ts'
import { hasHatchHook, withHatchHook } from './guards.ts'
import { CLAIM, EDIT_TOOLS, INTENT, NOT } from './usage.ts'

/**
 * The Stop gate: when an agent ends its turn saying it works ("tests pass",
 * "fixed") and no command ran after its last change, Claude Code's Stop hook
 * sends it back once to run the check and say what it printed. A second stop
 * always goes through (`stop_hook_active`), so the agent can't loop.
 *
 * The script is plain JavaScript, run by Hatch's own Node
 * (ELECTRON_RUN_AS_NODE) through a small `hatch-gate.sh`, so it needs nothing
 * installed, and lets everything through once Hatch is gone. It reads the end of
 * the transcript Claude Code names, prints nothing unless it blocks, and
 * notes each block in a local log, so Hatch can show how often it fired and
 * how often the agent then ran something (a block that was right) or answered
 * without running anything (likely a false alarm).
 */

export interface GateOptions {
  /** Only in these folders and below. Empty: everywhere */
  folders: string[]
  /** Where each block is noted, one JSON line */
  log: string
}

export const GATE_MESSAGE =
  'You said it works, but no command ran after your last change. Run the test or command that shows it, then answer with what it printed. If it can’t be run here, say what you couldn’t check. (A check set in Hatch, Agent sessions.)'

export function gateScript(opts: GateOptions): string {
  const config = JSON.stringify({ folders: opts.folders, log: opts.log, message: GATE_MESSAGE, edits: EDIT_TOOLS.source, claim: CLAIM.source, not: NOT.source, intent: INTENT.source })
  return `// Written by Hatch. Sends an agent back once when it says something works
// but ran nothing after its last change. Change it in Hatch, Agent sessions.
'use strict'
const fs = require('fs')
const path = require('path')
const C = ${config}
let raw = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => { if (raw.length < 1 << 20) raw += d })
process.stdin.on('end', () => {
  try { run(JSON.parse(raw)) } catch { process.exit(0) }
})
function inside(cwd) {
  if (!C.folders.length) return true
  return C.folders.some((f) => cwd === f || cwd.startsWith(f.endsWith(path.sep) ? f : f + path.sep))
}
function tail(file) {
  const size = fs.statSync(file).size
  const take = Math.min(size, 4 << 20)
  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.alloc(take)
    fs.readSync(fd, buf, 0, take, size - take)
    const text = buf.toString('utf8')
    return take < size ? text.slice(text.indexOf('\\n') + 1) : text
  } finally { fs.closeSync(fd) }
}
function run(input) {
  if (!input || input.stop_hook_active === true) return
  const cwd = typeof input.cwd === 'string' ? input.cwd : ''
  const file = input.transcript_path
  if (typeof file !== 'string' || !file.endsWith('.jsonl') || !inside(cwd)) return
  const claim = new RegExp(C.claim, 'i')
  const not = new RegExp(C.not, 'i')
  const intent = new RegExp(C.intent, 'i')
  const edits = new RegExp(C.edits, 'i')
  let ran = false
  let edited = false
  let last = ''
  for (const line of tail(file).split('\\n')) {
    let rec
    try { rec = JSON.parse(line) } catch { continue }
    if (!rec || rec.isSidechain === true || rec.isMeta === true) continue
    const content = rec.message && rec.message.content
    if (rec.type === 'user') {
      const typed = typeof content === 'string' || (Array.isArray(content) && content.some((b) => b && b.type === 'text'))
      if (typed && rec.isCompactSummary !== true) { ran = false; edited = false; last = '' }
    } else if (rec.type === 'assistant' && Array.isArray(content)) {
      for (const b of content) {
        if (!b) continue
        if (b.type === 'tool_use' && edits.test(b.name)) { edited = true; ran = false }
        else if (b.type === 'tool_use' && b.name === 'Bash') ran = true
        else if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) last = b.text
      }
    }
  }
  if (!edited || ran || !last) return
  const said = last.split(/(?<=[.!?])\\s+|\\n+/).find((s) => claim.test(s))
  if (!said || not.test(said) || intent.test(said)) return
  try {
    fs.appendFileSync(C.log, JSON.stringify({ at: Date.now(), session: String(input.session_id || '').slice(0, 80), cwd: cwd.slice(0, 500), said: said.trim().slice(0, 160) }) + '\\n', { mode: 0o600 })
  } catch {}
  process.stderr.write(C.message + '\\n')
  process.exit(2)
}
`
}

export interface GateBlock {
  at: number
  session: string
  cwd: string
  said: string
}

/**
 * Whether each block was right: after it, did the agent run a command before
 * the person's next prompt? `ran` blocks were right, `answered` ones likely
 * false alarms (the agent explained instead), `unknown` when Hatch hasn't
 * read that session yet.
 */
export function gateOutcomes(blocks: GateBlock[], sessions: Session[]): { ran: number; answered: number; unknown: number } {
  const byId = new Map(sessions.map((s) => [s.nativeId, s]))
  const out = { ran: 0, answered: 0, unknown: 0 }
  for (const b of blocks) {
    const s = byId.get(b.session)
    if (!s) {
      out.unknown++
      continue
    }
    let ran = false
    let seen = false
    for (const t of s.turns) {
      if (t.at < b.at) continue
      if (t.kind === 'user') break
      seen = true
      if (t.kind === 'step' && t.command) {
        ran = true
        break
      }
    }
    if (ran) out.ran++
    else if (seen) out.answered++
    else out.unknown++
  }
  return out
}

/** The gate's log, newest last. Lines that don't parse are skipped */
export function readGateLog(text: string): GateBlock[] {
  const out: GateBlock[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const r = JSON.parse(line) as Partial<GateBlock>
      if (typeof r.at === 'number' && typeof r.session === 'string') out.push({ at: r.at, session: r.session, cwd: String(r.cwd ?? ''), said: String(r.said ?? '') })
    } catch {
      // A half-written line
    }
  }
  return out
}

const GATE = /[\\/]hatch-gate\.sh'$/
const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** The hook's command: the wrapper that runs the script with Hatch's own Node */
export function gateCommand(wrapper: string): string {
  return `sh ${quote(wrapper)}`
}

/** Claude Code's settings with the Stop gate added, or taken out when `command` is null */
export function withGateHook(text: string, command: string | null): string {
  return withHatchHook(text, 'Stop', GATE, command)
}

export function hasGateHook(text: string): boolean {
  return hasHatchHook(text, 'Stop', GATE)
}
