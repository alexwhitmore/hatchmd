import { SECRET_SHAPES } from './secrets.ts'

/**
 * Guards: commands the person told agents never to run, stopped before they
 * run. Claude Code runs a PreToolUse hook before each shell command; when it
 * exits with 2, the command doesn't run and what it printed goes to the
 * agent, so the agent learns why and tries another way. Nothing to remember.
 *
 * Hatch writes `hatch-guard.js` with every guard in it, run by Hatch's own
 * Node (ELECTRON_RUN_AS_NODE) through a small `hatch-guard.sh`, and one
 * PreToolUse entry for that in each Claude Code account's settings.json.
 *
 * The script reads the command the way a shell would: quotes, escapes,
 * `;`, `&&`, `|`, new lines, subshells, `$(…)`, `sh -c "…"`, and wrappers
 * like `sudo`, `env`, `time` or `FOO=1` in front. A banned word inside a
 * quoted argument (`git commit -m "use npm"`) never trips a guard. It's a
 * guard against habits, not a sandbox: an agent set on running something
 * can still write it to a file and run that.
 */

export interface Guard {
  id: string
  /** As typed at the start of a shell command: `npm`, `git push --force` */
  command: string
  /** Shown to the agent when it's stopped */
  why: string
  /** Only in this folder and below, or everywhere */
  folder?: string
}

const GUARD = /[\\/]hatch-guard\.sh'$/

/**
 * The outbound check: text an agent is about to send out of the computer, in
 * a commit message, a pull request, an issue or a comment (`git commit -m`,
 * `gh pr create --body`, `gh api -f body=`, a heredoc or a body file), is
 * read before it goes: the whole command line, heredocs and `$(…)` included,
 * and body files. A secret in it, or a word the person never wants sent,
 * stops the command with what to fix. For a word, running the very same
 * command again in the same session within 15 minutes lets it through, so a
 * false alarm costs one retry, and each such retry is counted. A secret is
 * never let through that way.
 */
export interface Outbound {
  /** Words or phrases never to send, matched without case */
  phrases: string[]
  /** Look for secrets too */
  secrets: boolean
  /** Only in this folder and below, or everywhere */
  folder?: string
}

/** A guard's command must look like a command: words and flags only */
export function validCommand(command: string): boolean {
  return /^[a-z][\w.+-]*(?: -{0,2}[\w][\w.=-]*){0,3}$/i.test(command.trim())
}

/** A string quoted for a POSIX shell */
export const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
/** A folder as the hook's cwd will show it: no trailing slash */
export const normalFolder = (f: string) => (f.length > 1 ? f.replace(/[\\/]+$/, '') : f)

/**
 * The guard script. `log` is where each stop is noted (time, session, which
 * guard), so Hatch can show how often each fired.
 */
/**
 * The read guard: a whole-file Read of a big file is stopped, with the fix
 * in the message (read a part with offset and limit, or search first).
 * `max` is in characters, roughly 4 to a token.
 */
export interface ReadGuard {
  max: number
}

/** Files a Read hands over as pictures or pages, not text: never stopped */
const NOT_TEXT = /\.(?:png|jpe?g|gif|webp|bmp|svg|pdf|ipynb)$/i

export function guardScript(guards: Guard[], log = '', read?: ReadGuard, outbound?: Outbound): string {
  const list = guards
    .filter((g) => validCommand(g.command))
    .map((g) => ({
      id: g.id,
      words: g.command.trim().split(/\s+/),
      folder: g.folder ? normalFolder(g.folder) : '',
      message: `Hatch blocked \`${g.command}\`: ${String(g.why)
        .replace(/[\r\n]+/g, ' ')
        .slice(0, 300)} (a guard set in Hatch, Agent sessions)`,
    }))
  return `// Written by Hatch. Stops commands you told agents never to run, and tells
// the agent why. Edit them in Hatch, Agent sessions, not here.
'use strict'
const C = ${JSON.stringify({
    guards: list,
    log,
    readMax: read ? Math.max(10_000, Math.round(read.max)) : 0,
    notText: NOT_TEXT.source,
    outbound: outbound
      ? {
          phrases: outbound.phrases
            .map((p) => p.trim())
            .filter(Boolean)
            .slice(0, 50)
            .map((p) => p.slice(0, 80)),
          secrets: outbound.secrets ? SECRET_SHAPES : [],
          folder: outbound.folder ? normalFolder(outbound.folder) : '',
        }
      : null,
  })}
${GUARD_JS}`
}

/** The part of the script that doesn't change: read the hook's input, split the command like a shell, match */
const GUARD_JS = String.raw`let raw = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => { if (raw.length < 4 << 20) raw += d })
process.stdin.on('end', () => {
  let input
  try { input = JSON.parse(raw) } catch { return }
  const tool = input && input.tool_input
  if (!tool) return
  const cwd = typeof input.cwd === 'string' ? input.cwd : ''
  const session = String(input.session_id || '').slice(0, 80)
  const cmd = line(tool.command)
  const hit = input.tool_name === 'Read' ? bigRead(tool) : cmd !== null ? check(cmd, cwd) || outbound(cmd, cwd, session) : null
  if (!hit) return
  if (C.log) {
    try { require('fs').appendFileSync(C.log, JSON.stringify({ at: Date.now(), session, guard: hit.id, ...(hit.key ? { key: hit.key } : {}), ...(hit.pass ? { pass: true } : {}) }) + '\n', { mode: 0o600 }) } catch {}
  }
  // A second try of the same outbound command goes through: only counted
  if (hit.pass) return
  process.stderr.write(hit.message + '\n')
  process.exitCode = 2
})
/** The command as one line: Claude Code sends a string, Codex can send its words (["bash", "-lc", "npm i"]) */
function line(c) {
  if (typeof c === 'string') return c
  if (!Array.isArray(c) || !c.length || !c.every((w) => typeof w === 'string')) return null
  return c.map((w) => /^[\w@%+=:,./-]+$/.test(w) ? w : "'" + w.replace(/'/g, "'\\''") + "'").join(' ')
}
function bigRead(tool) {
  if (!C.readMax || typeof tool.file_path !== 'string' || tool.offset != null || tool.limit != null) return null
  if (new RegExp(C.notText, 'i').test(tool.file_path)) return null
  let size = 0
  try { size = require('fs').statSync(tool.file_path).size } catch { return null }
  if (size <= C.readMax) return null
  const kb = Math.round(size / 1000)
  return { id: 'read', message: 'Hatch stopped reading all of ' + tool.file_path.split('/').pop() + ' (' + kb + ' KB, about ' + Math.round(size / 4000) + 'K tokens). Search it first (Grep), then Read the lines you need with offset and limit. (A guard set in Hatch, Agent sessions.)' }
}
function check(cmd, cwd) {
  const here = C.guards.filter((g) => !g.folder || cwd === g.folder || cwd.startsWith(g.folder === '/' ? '/' : g.folder + '/'))
  if (!here.length) return null
  for (const seg of commands(cmd, 0)) for (const g of here) if (matches(seg, g.words)) return g
  return null
}
/** Which kind of text a simple command sends out, or '' when it sends none */
function sends(seg) {
  const base = seg[0].split('/').pop()
  const rest = seg.slice(1)
  if (base === 'git') {
    // git's own options come before the subcommand: -C path, -c key=value
    let i = 0
    while (i < rest.length && rest[i].startsWith('-')) i += rest[i] === '-C' || rest[i] === '-c' ? 2 : 1
    return rest[i] === 'commit' ? 'commit message' : rest[i] === 'tag' ? 'tag message' : ''
  }
  if (base !== 'gh') return ''
  const sub = rest.filter((w) => !w.startsWith('-'))
  if (sub[0] === 'api') return 'GitHub text'
  const SENDS = { pr: ['create', 'edit', 'comment', 'review', 'close', 'merge', 'reopen'], issue: ['create', 'edit', 'comment', 'close', 'reopen'], release: ['create', 'edit'], gist: ['create', 'edit'] }
  if (!SENDS[sub[0]] || !SENDS[sub[0]].includes(sub[1])) return ''
  return sub[0] === 'pr' ? 'pull request text' : sub[0] === 'issue' ? 'issue text' : sub[0] + ' text'
}
/** Files a command sends as its text: -F, --body-file, --notes-file, --input, and @file fields. Only regular files, at most 200 KB */
function bodyFiles(seg, cwd) {
  const fs = require('fs')
  const FILE = new Set(['-F', '--file', '--body-file', '--notes-file', '--input'])
  const out = []
  for (let i = 1; i < seg.length; i++) {
    const w = seg[i]
    const eq = w.indexOf('=')
    let value = null
    if (w.startsWith('--') && eq > 0 && FILE.has(w.slice(0, eq))) value = w.slice(eq + 1)
    else if (FILE.has(w) && i + 1 < seg.length) value = seg[++i]
    else if ((w === '-f' || w === '-F' || w === '--field' || w === '--raw-field') && i + 1 < seg.length && /^[^=]*=@/.test(seg[i + 1])) value = seg[++i].replace(/^[^=]*=/, '')
    if (value === null || value === '-') continue
    let file = value.replace(/^@/, '')
    if (file.startsWith('~/')) file = require('os').homedir() + file.slice(1)
    try {
      const path = require('path').resolve(cwd || '.', file)
      const st = fs.statSync(path)
      if (!st.isFile() || st.size > 200000) continue
      const fd = fs.openSync(path, 'r')
      const buf = Buffer.alloc(st.size)
      fs.readSync(fd, buf, 0, st.size, 0)
      fs.closeSync(fd)
      out.push(buf.toString('utf8'))
    } catch {}
  }
  return out
}
/** The command with each heredoc body taken out, line by line (no backtracking), so body lines aren't read as commands */
function withoutHeredocs(cmd) {
  const lines = cmd.split('\n')
  const out = []
  let end = ''
  for (const line of lines) {
    if (end) { if (line.trim() === end) end = ''; continue }
    out.push(line)
    const m = /<<-?[ \t]*(['"]?)([A-Za-z_][A-Za-z0-9_-]*)\1/.exec(line)
    if (m) end = m[2]
  }
  return out.join('\n')
}
/** A phrase that is a word matches whole words only, so "ai" doesn't stop "main"; anything else matches anywhere */
function has(low, phrase) {
  const p = phrase.toLowerCase()
  if (!/^[a-z0-9_ ]+$/.test(p)) return low.includes(p)
  let i = low.indexOf(p)
  while (i >= 0) {
    const before = i ? low[i - 1] : ' '
    const after = low[i + p.length] || ' '
    if (!/[a-z0-9_]/.test(before) && !/[a-z0-9_]/.test(after)) return true
    i = low.indexOf(p, i + 1)
  }
  return false
}
function outbound(cmd, cwd, session) {
  const o = C.outbound
  if (!o || (!o.phrases.length && !o.secrets.length)) return null
  if (o.folder && !(cwd === o.folder || cwd.startsWith(o.folder === '/' ? '/' : o.folder + '/'))) return null
  // Cheap first look: only git and gh send text out
  if (!/\b(?:git|gh)\b/.test(cmd)) return null
  let what = ''
  const files = []
  for (const seg of commands(withoutHeredocs(cmd), 0)) {
    const w = sends(seg)
    if (!w) continue
    what = what || w
    files.push(...bodyFiles(seg, cwd))
  }
  if (!what) return null
  // The whole command line is read, heredocs and $(…) included: that's where agents put the text they send
  const text = [cmd, ...files].join('\n')
  let problem = ''
  let secret = false
  for (const [src, kind] of o.secrets) if (new RegExp(src).test(text)) { problem = 'what looks like a secret (' + kind + '). Take it out'; secret = true; break }
  if (!problem) {
    const low = text.toLowerCase()
    const p = o.phrases.find((x) => has(low, x))
    if (p) problem = '“' + p + '”, which the person asked agents never to send. Rewrite it without that'
  }
  if (!problem) return null
  const key = hash(cmd)
  // A second try passes for a listed word (it may be a false alarm), never for a secret
  const retry = !secret && !!C.log && !!session
  return { id: 'outbound', key, pass: retry && tried(session, key), message: 'Hatch stopped this ' + what + ': it has ' + problem + ', then run it again.' + (retry ? ' If this is a false alarm, run the same command again and it goes through.' : '') + ' (A check set in Hatch, Agent sessions.)' }
}
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(36) }
/** Whether this session was stopped on this very command in the last 15 minutes */
function tried(session, key) {
  if (!C.log || !session) return false
  try {
    const fs = require('fs')
    const size = fs.statSync(C.log).size
    const fd = fs.openSync(C.log, 'r')
    const buf = Buffer.alloc(Math.min(size, 65536))
    fs.readSync(fd, buf, 0, buf.length, size - buf.length)
    fs.closeSync(fd)
    const since = Date.now() - 15 * 60000
    return buf.toString('utf8').split('\n').some((l) => { try { const r = JSON.parse(l); return r.session === session && r.key === key && !r.pass && r.at >= since } catch { return false } })
  } catch { return false }
}
function matches(seg, words) {
  const base = seg[0].split('/').pop()
  return base === words[0] && words.slice(1).every((w) => seg.slice(1).includes(w))
}
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])
const SKIP = new Set(['then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '{', '}', 'time', 'nohup', 'command', 'builtin', 'exec', 'nice', 'eval'])
const WITH_ARG = { sudo: ['-u', '-g', '-C', '-h', '-p', '-U'], doas: ['-u', '-C'], env: ['-u', '-C', '-S'], xargs: ['-I', '-n', '-P', '-L', '-d', '-E', '-s', '-a'], timeout: ['-s', '-k'], nice: ['-n'] }
const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/
/** Every simple command in a command line, each as its words with quotes taken off */
function commands(src, depth) {
  if (depth > 3) return []
  const out = []
  const subs = []
  for (const words of split(src, subs)) {
    const w = words.slice()
    while (w.length) {
      const first = w[0]
      if (ASSIGN.test(first) || SKIP.has(first)) { w.shift(); continue }
      const base = first.split('/').pop()
      if (!WITH_ARG[base]) break
      w.shift()
      while (w.length && (w[0].startsWith('-') || ASSIGN.test(w[0]) || (base === 'timeout' && /^[0-9.]+[smhd]?$/.test(w[0])))) {
        if (WITH_ARG[base].includes(w[0])) w.shift()
        w.shift()
      }
    }
    if (!w.length) continue
    out.push(w)
    if (SHELLS.has(w[0].split('/').pop())) {
      const c = w.findIndex((x, i) => i > 0 && /^-[a-z]*c[a-z]*$/.test(x))
      if (c > 0 && w[c + 1] !== undefined) out.push(...commands(w[c + 1], depth + 1))
    }
  }
  for (const s of subs) out.push(...commands(s, depth + 1))
  return out
}
const TICK = String.fromCharCode(96)
const BS = String.fromCharCode(92)
/** Split like a shell: words, and simple commands between ; & | ( ) and new lines. $(...) and backticks go to subs */
function split(src, subs) {
  const segs = []
  let words = []
  let w = ''
  let has = false
  let q = ''
  const endWord = () => { if (has) words.push(w); w = ''; has = false }
  const endSeg = () => { endWord(); if (words.length) segs.push(words); words = [] }
  const sub = (i) => {
    if (src[i] === TICK) {
      const end = src.indexOf(TICK, i + 1)
      const stop = end < 0 ? src.length : end
      subs.push(src.slice(i + 1, stop))
      return stop
    }
    let depth = 0
    for (let j = i + 1; j < src.length; j++) {
      if (src[j] === '(') depth++
      else if (src[j] === ')' && --depth === 0) { subs.push(src.slice(i + 2, j)); return j }
    }
    subs.push(src.slice(i + 2))
    return src.length
  }
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (q === "'") { if (c === "'") q = ''; else w += c; continue }
    if (q === '"') {
      if (c === BS && i + 1 < src.length) { w += src[++i]; continue }
      if (c === '"') { q = ''; continue }
      if (c === TICK || (c === '$' && src[i + 1] === '(')) { i = sub(i); has = true; continue }
      w += c
      continue
    }
    if (c === BS) { if (src[i + 1] === '\n') i++; else if (i + 1 < src.length) { w += src[++i]; has = true } continue }
    if (c === "'" || c === '"') { q = c; has = true; continue }
    if (c === TICK || (c === '$' && src[i + 1] === '(')) { i = sub(i); has = true; continue }
    if (c === '#' && !has) { const nl = src.indexOf('\n', i); i = nl < 0 ? src.length : nl - 1; continue }
    if (c === ';' || c === '&' || c === '|' || c === '\n' || c === '(' || c === ')') { endSeg(); continue }
    if (c === ' ' || c === '\t' || c === '\r') { endWord(); continue }
    w += c
    has = true
  }
  endSeg()
  return segs
}
`

/** The small shell script the hook runs: Hatch's own Node with the guard script, or nothing if Hatch is gone */
export function nodeWrapper(node: string, script: string): string {
  return `#!/bin/sh
# Written by Hatch. Runs ${script.split(/[\\/]/).pop()} with Hatch's own Node.
# If Hatch was moved or removed, it lets everything through.
if [ -x ${quote(node)} ] && [ -f ${quote(script)} ]; then
  ELECTRON_RUN_AS_NODE=1 exec ${quote(node)} ${quote(script)}
fi
cat >/dev/null
exit 0
`
}

export function guardCommand(scriptPath: string): string {
  return `sh ${quote(scriptPath)}`
}

type Entry = { matcher?: string; hooks?: { type?: string; command?: string }[] }
const runs = (marker: RegExp) => (e: Entry) => Array.isArray(e?.hooks) && e.hooks.some((h) => typeof h?.command === 'string' && marker.test(h.command))

/**
 * Claude Code's settings with one hook of Hatch's for `event` (told apart by
 * `marker` in its command) added, or taken out when `command` is null. The
 * rest of the file is kept.
 */
export function withHatchHook(text: string, event: string, marker: RegExp, command: string | null, matcher?: string): string {
  const settings: Record<string, unknown> = text.trim() ? (JSON.parse(text) as Record<string, unknown>) : {}
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('This settings file is not a JSON object')
  const hooks: Record<string, Entry[]> = { ...(settings.hooks as Record<string, Entry[]> | undefined) }
  const list = hooks[event] ?? []
  if (!Array.isArray(list)) throw new Error(`The ${event} hooks in this file aren’t a list`)
  // Nothing of Hatch's to take out: the file stays exactly as it is, or isn't made
  if (!command && !list.some(runs(marker))) return text
  const kept = list.filter((e) => !runs(marker)(e))
  const next = command ? [...kept, { ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command }] }] : kept
  if (next.length) hooks[event] = next
  else delete hooks[event]
  const out = { ...settings }
  if (Object.keys(hooks).length) out.hooks = hooks
  else delete out.hooks
  return JSON.stringify(out, null, 2) + '\n'
}

/** Claude Code's settings with Hatch's guard hook added, or taken out when `command` is null. The rest is kept */
export function withGuardHook(text: string, command: string | null): string {
  return withHatchHook(text, 'PreToolUse', GUARD, command, 'Bash|Read')
}

/** Whether a settings file has one of Hatch's hooks for `event` */
export function hasHatchHook(text: string, event: string, marker: RegExp): boolean {
  try {
    const list = (JSON.parse(text) as { hooks?: Record<string, Entry[]> }).hooks?.[event] ?? []
    return Array.isArray(list) && list.some(runs(marker))
  } catch {
    return false
  }
}

/** Whether a settings file runs Hatch's guards */
export function hasGuardHook(text: string): boolean {
  return hasHatchHook(text, 'PreToolUse', GUARD)
}
