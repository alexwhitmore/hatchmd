/**
 * Mistakes you caught in work agents handed over, by kind, and whether the
 * check for each kind made it rarer (packages/sessions/src/caught.ts).
 *
 *   npx tsx scripts/caught.ts --claude ~/.claude/projects --cwd hatch
 *   npx tsx scripts/caught.ts prompts.jsonl [more.jsonl] [--json]
 *
 * --claude reads Claude Code transcripts in a folder (every account's
 * `projects` folder works); --cwd keeps sessions whose folder contains the
 * text. Sessions a cloud thread or Remote Control started are skipped: an agent
 * wrote their prompts. So are sessions a script ran, where every turn's
 * turnOrigin is "sdk" (claude -p, the Agent SDK). A JSONL file holds prompts from anywhere else, such as cloud threads:
 * one {"at"|"created_at", "text"|"body", "where"|"thread_id"} per line.
 * --guards names the guards file (default scripts/guards.json).
 * --days 7 also compares the last 7 days with the 7 before them, ending at
 * --until (a day, default now): the weekly "better than last week?" line.
 *
 * It only reads. The report says which kind needs a check next and which
 * check still lets its kind through.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { CAUGHT_KINDS, caughtNext, caughtReport, caughtWindows, readClaude, saidIn, type CaughtGuard, type Said } from '../packages/sessions/src/index.ts'

const root = resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const flag = (name: string) => {
  const i = args.indexOf(name)
  if (i < 0) return undefined
  const v = args[i + 1]
  args.splice(i, 2)
  return v
}
const json = args.includes('--json') ? (args.splice(args.indexOf('--json'), 1), true) : false
const claudeDir = flag('--claude')
const cwd = flag('--cwd')
const guardsFile = flag('--guards') ?? join(root, 'scripts/guards.json')
const days = Number(flag('--days') ?? 0)
const untilDay = flag('--until')
// Weeks end at the end of a UTC day, so the two windows never print the same day
const until = (untilDay ? Date.parse(`${untilDay}T00:00:00Z`) : Math.floor(Date.now() / 86_400_000) * 86_400_000) + 86_400_000
if (!Number.isFinite(until) || !Number.isFinite(days) || days < 0) {
  console.error('--days takes a number of days and --until a day like 2026-12-31')
  process.exit(2)
}
const MAX_BYTES = 256 * 1024 * 1024
const skipped = { agent: 0, script: 0, tooBig: 0 }

const said: Said[] = []

function* jsonl(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p, { throwIfNoEntry: false })
    if (!st) continue
    if (st.isDirectory()) {
      if (name !== 'subagents') yield* jsonl(p)
    } else if (name.endsWith('.jsonl')) {
      if (st.size < MAX_BYTES) yield p
      else skipped.tooBig++
    }
  }
}

/** Every prompt record says a script sent it (claude -p, the Agent SDK, tools the desktop app starts) */
function scriptRan(text: string): boolean {
  let prompts = 0
  for (const line of text.split('\n')) {
    if (!line.includes('"type":"user"')) continue
    let r: { type?: string; turnOrigin?: unknown; isMeta?: boolean; message?: { content?: unknown } }
    try {
      r = JSON.parse(line) as typeof r
    } catch {
      continue
    }
    const c = r.message?.content
    const prompt = r.type === 'user' && !r.isMeta && (typeof c === 'string' || (Array.isArray(c) && (c as { type?: string }[]).some((p) => p?.type === 'text')))
    if (!prompt) continue
    prompts++
    // A prompt with no turnOrigin, or any other one, may have been typed
    if (r.turnOrigin !== 'sdk') return false
  }
  return prompts > 0
}

if (claudeDir) {
  for (const file of jsonl(claudeDir)) {
    const text = readFileSync(file, 'utf8')
    const mine = !cwd || text.includes(`"cwd":"${cwd}`)
    // Sessions started from a cloud thread or Remote Control: their prompts were written by an agent
    // (or relay the person's words, which the thread's own export already counts), not typed here
    if (/"(?:textNotTyped|projectsSession)":true/.test(text)) {
      if (mine) skipped.agent++
      continue
    }
    if (scriptRan(text)) {
      if (mine) skipped.script++
      continue
    }
    const s = readClaude(text, {
      nativeId: file
        .split('/')
        .pop()!
        .replace(/\.jsonl$/, ''),
    })
    if (cwd && !s.cwd?.includes(cwd)) continue
    said.push(...saidIn([s]))
  }
}

for (const file of args) {
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue
    const o = JSON.parse(line) as Record<string, unknown>
    const at = typeof o.at === 'number' ? o.at : Date.parse(String(o.at ?? o.created_at))
    const str = (...vs: unknown[]) => vs.find((v): v is string => typeof v === 'string')
    const text = str(o.text, o.body)
    if (Number.isFinite(at) && text) said.push({ at, text, where: str(o.where, o.thread_id) ?? file })
  }
}

const listed = existsSync(guardsFile) ? (JSON.parse(readFileSync(guardsFile, 'utf8')) as { guards: CaughtGuard[] }).guards : []
// A check listed twice for one kind (a line added again in a rebase) is still one check
const guards = [...new Map(listed.map((g) => [`${g.kind} ${g.check}`, g])).values()]
const lines = caughtReport(said, guards)
const windows = days > 0 ? caughtWindows(said, days, until) : null

if (json) {
  console.log(JSON.stringify({ prompts: said.length, skipped, lines, windows }, null, 2))
} else {
  if (claudeDir) {
    // So an empty week can't pass for a clean one
    console.log(
      `Sessions left out: ${skipped.agent} started by a cloud thread or Remote Control (count those from the thread's export), ${skipped.script} run by a script, ${skipped.tooBig} files over ${MAX_BYTES / 1024 / 1024} MB`,
    )
  }
  if (windows) {
    for (const [label, w] of [
      [`Last ${days} days`, windows[0]],
      [`${days} days before`, windows[1]],
    ] as const) {
      const day = (t: number) => new Date(t).toISOString().slice(0, 10)
      const kinds = Object.entries(w.kinds).map(([k, n]) => `${CAUGHT_KINDS[k as keyof typeof CAUGHT_KINDS].toLowerCase()} ${n}`)
      console.log(`${label} (${day(w.from)} to ${day(w.to - 1)}): ${w.prompts} prompts, ${w.caught} caught (${w.per100} per 100)${kinds.length ? `: ${kinds.join(', ')}` : ''}`)
    }
    console.log()
  }
  const total = lines.reduce((n, l) => n + l.caught, 0)
  console.log(`${said.length} prompts, ${total} mistakes you caught (${said.length ? ((total / said.length) * 100).toFixed(1) : 0} per 100 prompts)\n`)
  for (const l of lines) {
    const r = (x?: { per100: number; caught: number; prompts: number }) => (x ? `${x.per100} per 100 (${x.caught} in ${x.prompts})` : '')
    console.log(`${l.name}: ${l.caught}, ${l.verdict}`)
    if (l.guards.length) console.log(`  checks: ${l.guards.map((g) => `${g.check} since ${g.since}`).join('; ')}`)
    if (l.before) console.log(`  before ${r(l.before)}, after ${r(l.after)}`)
    const next = caughtNext(l)
    if (next) console.log(`  next: ${next}`)
    for (const e of l.evidence) console.log(`  - ${new Date(e.at).toISOString().slice(0, 10)} "${e.said}"`)
  }
}
