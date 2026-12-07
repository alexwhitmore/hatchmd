import { existsSync } from 'node:fs'
import { open, readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { readClaude } from '../claude.ts'
import { readCodex } from '../codex.ts'
import { readGrok } from '../grok.ts'
import { readOpencode } from '../opencode.ts'
import { readAgy } from '../agy.ts'
import { agyMeta, agyPlace } from './agy.ts'
import { opencodeRows, opencodeSessions } from './opencode.ts'
import type { Session, Tool } from '../types.ts'

/**
 * Where each tool keeps its sessions, and how to read one. Each source file
 * (or folder, for Grok) is one session. OpenCode keeps them all in one
 * database: each of its sessions is `<db>#<session id>`, with the session's
 * own update time.
 */

export interface SourceFile {
  tool: Tool
  /** The file whose size and time say when it changed */
  path: string
  size: number
  mtime: number
  /** Claude Code: the config folder, one per account */
  account?: string
}

export interface Roots {
  /** Claude Code config folders, one per account. Sessions are in `<folder>/projects` */
  claude: string[]
  codex: string
  grok: string
  /** OpenCode's database */
  opencode: string
  /** Antigravity CLI's folder: conversations in `brain/<id>/`, their folders in `conversation_summaries.db` */
  agy?: string
}

export function roots(home: string, env: Record<string, string | undefined> = {}): Roots {
  return {
    claude: [env.CLAUDE_CONFIG_DIR || join(home, '.claude')],
    codex: join(env.CODEX_HOME || join(home, '.codex'), 'sessions'),
    grok: join(env.GROK_HOME || join(home, '.grok'), 'sessions'),
    opencode: join(env.XDG_DATA_HOME || join(home, '.local', 'share'), 'opencode', 'opencode.db'),
    // ~/.gemini is Gemini CLI's too: Antigravity only once its own folder is there
    ...(existsSync(join(home, '.gemini', 'antigravity-cli')) ? { agy: join(home, '.gemini', 'antigravity-cli') } : {}),
  }
}

/** Where Antigravity keeps one conversation's steps: the full file, else the one with long fields cut */
const AGY_LOG = join('.system_generated', 'logs')
const agyDb = (root: string) => join(root, 'conversation_summaries.db')
const agyId = (path: string) => basename(dirname(dirname(dirname(path))))

async function dirs(path: string): Promise<string[]> {
  try {
    return (await readdir(path, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => join(path, d.name))
  } catch {
    return []
  }
}

async function files(path: string, match: (name: string) => boolean): Promise<string[]> {
  try {
    return (await readdir(path, { withFileTypes: true })).filter((d) => d.isFile() && match(d.name)).map((d) => join(path, d.name))
  } catch {
    return []
  }
}

async function described(tool: Tool, path: string, account?: string): Promise<SourceFile | null> {
  try {
    const s = await stat(path)
    return { tool, path, size: s.size, mtime: s.mtimeMs, ...(account ? { account } : {}) }
  } catch {
    return null
  }
}

/**
 * Every Claude Code config folder on this computer. People with several
 * subscriptions run each with its own `CLAUDE_CONFIG_DIR`, usually a folder
 * next to `~/.claude` (`~/.claude-work`, `~/.claude-max2`). Those are found
 * when they hold sessions. Others are added by hand (`extra`).
 */
export async function claudeDirs(home: string, env: Record<string, string | undefined> = {}, extra: string[] = []): Promise<string[]> {
  const found = new Set<string>([join(home, '.claude')])
  if (env.CLAUDE_CONFIG_DIR) found.add(env.CLAUDE_CONFIG_DIR.replace(/[\\/]+$/, ''))
  for (const d of await dirs(home)) {
    if (!/^\.claude[-_.]./.test(basename(d))) continue
    if ((await dirs(d)).some((x) => basename(x) === 'projects')) found.add(d)
  }
  for (const e of extra) found.add(e.replace(/[\\/]+$/, ''))
  return [...found]
}

/** Every session file the tools have now */
export async function listSources(r: Roots): Promise<SourceFile[]> {
  const paths: [Tool, string, string?][] = []
  // Claude Code: projects/<folder>/<id>.jsonl, and projects/<folder>/<id>/subagents/<agent>.jsonl, in each account's folder
  for (const account of r.claude) {
    for (const project of await dirs(join(account, 'projects'))) {
      for (const f of await files(project, (n) => n.endsWith('.jsonl'))) paths.push(['claude', f, account])
      for (const session of await dirs(project)) for (const f of await files(join(session, 'subagents'), (n) => n.endsWith('.jsonl'))) paths.push(['claude', f, account])
    }
  }
  // Codex: sessions/YYYY/MM/DD/rollout-*.jsonl
  for (const y of await dirs(r.codex))
    for (const m of await dirs(y)) for (const d of await dirs(m)) for (const f of await files(d, (n) => n.startsWith('rollout-') && n.endsWith('.jsonl'))) paths.push(['codex', f])
  // Grok: sessions/<folder>/<id>/updates.jsonl
  for (const folder of await dirs(r.grok)) for (const session of await dirs(folder)) paths.push(['grok', join(session, 'updates.jsonl')])
  // Antigravity: brain/<id>/.system_generated/logs/transcript_full.jsonl
  if (r.agy)
    for (const c of await dirs(join(r.agy, 'brain'))) {
      const logs = await files(join(c, AGY_LOG), (n) => n === 'transcript_full.jsonl' || n === 'transcript.jsonl')
      const pick = logs.find((f) => f.endsWith('transcript_full.jsonl')) ?? logs[0]
      if (pick) paths.push(['agy', pick])
    }
  const out = (await Promise.all(paths.map(([tool, p, account]) => described(tool, p, account)))).filter((x): x is SourceFile => !!x)
  // OpenCode: one database, a row per session
  if (r.opencode) for (const s of await opencodeSessions(r.opencode)) out.push({ tool: 'opencode', path: `${r.opencode}#${s.id}`, size: s.size, mtime: s.updated })
  // The same session in two account folders (a copied folder, a backup): the newest file is the session
  const newest = new Map<string, SourceFile>()
  for (const f of out) {
    const key = f.account ? `${f.tool}:${f.path.slice(f.account.length)}` : f.path
    const had = newest.get(key)
    if (!had || f.mtime > had.mtime) newest.set(key, f)
  }
  return [...newest.values()]
}

/** Files over this size are left out (and counted as skipped): a transcript that big is mostly tool output */
const MAX_READ = 64 * 1024 * 1024

export async function readSource(src: SourceFile): Promise<Session | null> {
  if (src.size > MAX_READ) return null
  if (src.tool === 'opencode') {
    const at = src.path.lastIndexOf('#')
    const rows = await opencodeRows(src.path.slice(0, at), src.path.slice(at + 1))
    return rows ? readOpencode(rows) : null
  }
  const text = await readFile(src.path, 'utf8')
  switch (src.tool) {
    case 'agy': {
      const id = agyId(src.path)
      const row = (await agyMeta(agyDb(dirname(dirname(dirname(dirname(dirname(src.path)))))))).get(id)
      const { cwd } = agyPlace(row)
      return readAgy(text, { nativeId: id, ...(cwd ? { cwd } : {}), ...(row?.title ? { title: row.title } : {}), ...(row?.parent ? { parent: row.parent } : {}) })
    }
    case 'claude': {
      // A subagent's file sits under its parent session's folder
      const sub = basename(dirname(src.path)) === 'subagents'
      const parentId = sub ? basename(dirname(dirname(src.path))) : undefined
      const s = readClaude(text, { nativeId: basename(src.path, '.jsonl'), ...(parentId ? { parent: `claude:${parentId}` } : {}) })
      if (sub) {
        s.nativeId = `${parentId}/${basename(src.path, '.jsonl')}`
        s.id = `claude:${s.nativeId}`
      }
      if (src.account) s.account = src.account
      return s
    }
    case 'codex':
      return readCodex(text, { nativeId: /([0-9a-f]{8}-[0-9a-f-]{27,})\.jsonl$/i.exec(src.path)?.[1] ?? basename(src.path, '.jsonl') })
    case 'grok': {
      const dir = dirname(src.path)
      const summary = await readFile(join(dir, 'summary.json'), 'utf8').catch(() => undefined)
      let folder: string | undefined
      try {
        folder = decodeURIComponent(basename(dirname(dir)))
      } catch {}
      return readGrok(text, { nativeId: basename(dir), ...(summary ? { summary } : {}), ...(folder?.startsWith('/') || /^[A-Za-z]:/.test(folder ?? '') ? { folder } : {}) })
    }
  }
}

/**
 * Which folder a session ran in, from the start of its file only, and whether
 * it's a subagent. Enough to apply the folder rules before reading a whole
 * transcript from a folder the person hasn't included.
 */
export async function peekCwd(src: SourceFile): Promise<{ cwd?: string; sub: boolean }> {
  if (src.tool === 'opencode') {
    const at = src.path.lastIndexOf('#')
    const s = (await opencodeSessions(src.path.slice(0, at))).find((x) => x.id === src.path.slice(at + 1))
    return { cwd: s?.directory, sub: !!s?.parent }
  }
  if (src.tool === 'agy') {
    const row = (await agyMeta(agyDb(dirname(dirname(dirname(dirname(dirname(src.path)))))))).get(agyId(src.path))
    return { cwd: agyPlace(row).start, sub: !!row?.parent }
  }
  if (src.tool === 'grok') {
    try {
      const folder = decodeURIComponent(basename(dirname(dirname(src.path))))
      return { cwd: folder.startsWith('/') || /^[A-Za-z]:/.test(folder) ? folder : undefined, sub: false }
    } catch {
      return { sub: false }
    }
  }
  const sub = src.tool === 'claude' && basename(dirname(src.path)) === 'subagents'
  let head = ''
  try {
    const f = await open(src.path, 'r')
    try {
      const buf = Buffer.alloc(Math.min(src.size, 256 * 1024))
      const { bytesRead } = await f.read(buf, 0, buf.length, 0)
      head = buf.subarray(0, bytesRead).toString('utf8')
    } finally {
      await f.close()
    }
  } catch {
    return { sub }
  }
  for (const line of head.split('\n')) {
    let rec: Record<string, unknown>
    try {
      rec = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    if (src.tool === 'claude' && typeof rec.cwd === 'string' && rec.cwd) return { cwd: rec.cwd, sub }
    if (src.tool === 'codex' && rec.type === 'session_meta') {
      const meta = (rec.payload ?? {}) as Record<string, unknown>
      return { cwd: typeof meta.cwd === 'string' ? meta.cwd : undefined, sub: typeof meta.parent_thread_id === 'string' && !!meta.parent_thread_id }
    }
  }
  return { sub }
}

const quote = (p: string) => `'${p.replace(/'/g, `'\\''`)}'`

/** The command that opens a session again in its own tool */
export function resumeCommand(s: { tool: Tool; nativeId: string; cwd?: string; account?: string }): string {
  // Pasted into a shell: folders are single-quoted, and an id is only ever letters, digits and dashes
  const cd = s.cwd ? `cd ${quote(s.cwd)} && ` : ''
  // Another account's session opens with that account's folder
  const env = s.account && basename(s.account) !== '.claude' ? `CLAUDE_CONFIG_DIR=${quote(s.account)} ` : ''
  const raw = s.nativeId.split('/')[0] ?? ''
  const id = /^[\w.-]+$/.test(raw) ? raw : ''
  switch (s.tool) {
    case 'claude':
      return `${cd}${env}claude --resume ${id}`
    case 'codex':
      return `${cd}codex resume ${id}`
    case 'grok':
      return `${cd}grok --resume ${id}`
    case 'opencode':
      return `${cd}opencode --session ${id}`
    case 'agy':
      return `${cd}agy --resume ${id}`
  }
}
