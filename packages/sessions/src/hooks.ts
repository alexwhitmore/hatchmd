import { hookKind, type HookEvent } from './board.ts'
import type { Tool } from './types.ts'

/** The tools that run hooks. OpenCode takes JavaScript plugins instead, so it has none */
/** Tools whose hooks Hatch adds. Antigravity has hooks too, in its own format: not yet */
export type HookTool = Exclude<Tool, 'opencode' | 'agy'>

/**
 * Hooks tell the board what a transcript can't: that a turn started or
 * ended, or that the agent is waiting on a permission prompt. Each tool runs
 * a small script Hatch writes, which appends the event to a file Hatch
 * reads. The script prints nothing, so the agent never sees it, and it works
 * whether or not Hatch is open.
 *
 * Claude Code, Codex and Grok share one hook format (`{ hooks: { Event: [{
 * hooks: [{ type: 'command', command }] }] } }`), in different files:
 *
 * - Claude Code: `~/.claude/settings.json`, among the person's other settings
 * - Codex: `~/.codex/hooks.json`. Codex asks the person to trust new hooks in
 *   `/hooks` before they run.
 * - Grok: `~/.grok/hooks/hatch.json`, a file of Hatch's own. Grok also runs
 *   the hooks in Claude Code's settings, so Hatch drops the copies.
 */

export const HOOK_FILES: Record<HookTool, string> = {
  claude: '.claude/settings.json',
  codex: '.codex/hooks.json',
  grok: '.grok/hooks/hatch.json',
}

const EVENTS: Record<HookTool, string[]> = {
  // PostToolUse: a tool ran, so a permission that was waiting has been answered
  claude: ['SessionStart', 'UserPromptSubmit', 'PermissionRequest', 'Notification', 'PostToolUse', 'Stop', 'SessionEnd'],
  codex: ['SessionStart', 'UserPromptSubmit', 'PermissionRequest', 'PostToolUse', 'Stop', 'SessionEnd'],
  grok: ['SessionStart', 'UserPromptSubmit', 'Notification', 'Stop', 'StopFailure', 'SessionEnd'],
}

/**
 * The script each hook runs. It keeps only what the board needs: the event's
 * name, the session, its folder, and whether a notification is about a
 * permission. Never the prompt or anything else the agent sends, so the
 * events file holds nothing private. A value with a quote or backslash in it
 * is left out rather than escaped. Paths are quoted for sh.
 */
export function hookScript(eventsFile: string): string {
  const q = eventsFile.replace(/'/g, `'\\''`)
  return `#!/bin/sh
# Written by Hatch. Notes when an agent's turn starts or ends, or it waits on
# you, for the board in Sessions. Keeps no prompt or output. Prints nothing,
# so the agent never sees it.
# Reads all of what the agent sends before it exits, or the agent's write can fail
case "$1" in claude|codex|grok) ;; *) cat >/dev/null; exit 0 ;; esac
line=$(head -c 65536 | tr -d '\\r\\n\\t')
cat >/dev/null
# One field per line first: a pattern that starts with .* backtracks across 64 KB on macOS sed and can take minutes
pick() { printf '%s' "$line" | tr ',{}' '\\n\\n\\n' | sed -n "s/^[[:space:]]*\\"$1\\"[[:space:]]*:[[:space:]]*\\"\\\\([^\\"\\\\\\\\]*\\\\)\\"[[:space:]]*$/\\\\1/p" | head -n 1; }
name=$(pick hook_event_name); [ -n "$name" ] || name=$(pick hookEventName); [ -n "$name" ] || name="\${GROK_HOOK_EVENT:-}"
session=$(pick session_id); [ -n "$session" ] || session=$(pick sessionId)
case "$name" in ''|*[!A-Za-z]*) exit 0 ;; esac
case "$session" in ''|*[!A-Za-z0-9_.:-]*) exit 0 ;; esac
cwd=$(pick cwd)
message=""
if [ "$name" = Notification ]; then
  case "$(pick message)$(pick title)" in *[Pp]ermission*|*[Aa]pprov*|*[Aa]llow*) message="Waiting for your permission" ;; esac
fi
printf '{"tool":"%s","at":%s,"grok":"%s","event":{"hook_event_name":"%s","session_id":"%s","cwd":"%s","message":"%s"}}\\n' "$1" "$(date +%s)" "\${GROK_HOOK_EVENT:+1}" "$name" "$session" "$cwd" "$message" >> '${q}' 2>/dev/null
exit 0
`
}

export function hookCommand(scriptPath: string, tool: HookTool): string {
  return `sh '${scriptPath.replace(/'/g, `'\\''`)}' ${tool}`
}

type Entry = { matcher?: string; hooks?: { type?: string; command?: string }[] }

function parse(text: string): Record<string, unknown> {
  if (!text.trim()) return {}
  const v: unknown = JSON.parse(text)
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('This settings file is not a JSON object')
  return v as Record<string, unknown>
}

/** Hatch's own hook: its script, run for one tool. A person's own script with a similar name is not */
const OURS = /[\\/]hatch-hook\.sh' (?:claude|codex|grok)$/
const ours = (e: Entry) => Array.isArray(e?.hooks) && e.hooks.some((h) => typeof h?.command === 'string' && OURS.test(h.command))

/** Are Hatch's hooks in this file */
export function hasHooks(text: string): boolean {
  try {
    const hooks = parse(text).hooks
    if (!hooks || typeof hooks !== 'object') return false
    return Object.values(hooks as Record<string, Entry[]>).some((list) => Array.isArray(list) && list.some(ours))
  } catch {
    return false
  }
}

/**
 * The settings file with Hatch's hooks added (or, with `command` null, taken
 * out). Everything else in it is kept as it was. Throws when the file isn't
 * JSON, so a broken settings file is never overwritten.
 */
export function withHooks(text: string, tool: HookTool, command: string | null): string {
  const settings = parse(text)
  const hooks: Record<string, Entry[]> = { ...(settings.hooks as Record<string, Entry[]> | undefined) }
  for (const [name, list] of Object.entries(hooks)) {
    if (!Array.isArray(list)) continue
    const kept = list.filter((e) => !ours(e))
    if (kept.length) hooks[name] = kept
    else delete hooks[name]
  }
  if (command) {
    for (const name of EVENTS[tool]) {
      const list = hooks[name] ?? []
      if (!Array.isArray(list)) throw new Error(`The ${name} hooks in this file aren’t a list`)
      hooks[name] = [...list, { hooks: [{ type: 'command', command }] }]
    }
  }
  const next = { ...settings }
  if (Object.keys(hooks).length) next.hooks = hooks
  else delete next.hooks
  return JSON.stringify(next, null, 2) + '\n'
}

/** One line of the events file, or null */
export function readHookLine(line: string): HookEvent | null {
  let v: Record<string, unknown>
  try {
    v = JSON.parse(line) as Record<string, unknown>
  } catch {
    return null
  }
  const e = (v.event ?? {}) as Record<string, unknown>
  const tool: HookTool | null = v.grok === '1' ? 'grok' : v.tool === 'claude' || v.tool === 'codex' || v.tool === 'grok' ? v.tool : null
  const text = (v: unknown) => (typeof v === 'string' ? v : '')
  const name = text(e.hook_event_name) || text(e.hookEventName)
  const session = text(e.session_id) || text(e.sessionId)
  const message = typeof e.message === 'string' ? e.message : typeof e.title === 'string' ? e.title : undefined
  const kind = hookKind(name, message)
  const at = typeof v.at === 'number' ? v.at * 1000 : 0
  if (!tool || !session || !kind || !at) return null
  return { tool, session, event: kind, at, ...(typeof e.cwd === 'string' && e.cwd ? { cwd: e.cwd } : {}), ...(message ? { message } : {}) }
}

/** Events from the file, without the copies Grok makes when it also runs Claude Code's hooks */
export function readHookEvents(text: string): HookEvent[] {
  const out: HookEvent[] = []
  const seen = new Set<string>()
  for (const line of text.split('\n')) {
    const e = line.trim() ? readHookLine(line) : null
    if (!e) continue
    const key = `${e.tool}:${e.session}:${e.event}:${Math.round(e.at / 2000)}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(e)
  }
  return out
}
