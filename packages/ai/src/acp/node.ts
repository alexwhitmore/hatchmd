/**
 * Runs local agents (Claude Code, Codex, Gemini CLI) as child processes and
 * talks to them over the Agent Client Protocol: JSON-RPC on stdin and stdout.
 * Node only. On desktop this runs in the Electron main process, and the
 * window reaches it through the preload bridge.
 *
 * What it never does: read, store or pass on an agent's sign-in. The agent
 * is the person's own install and uses its own stored sign-in.
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { Readable, Writable } from 'node:stream'
import type * as AcpSdk from '@agentclientprotocol/sdk'
import type { ClientConnection } from '@agentclientprotocol/sdk'
import type { PermissionRequest } from '../types.ts'
import { type AgentBridge, type AgentDef, type AgentEvent, type AgentFailure, type AgentReply, AGENTS, type AgentStatus } from './protocol.ts'

type Env = Record<string, string | undefined>

/** Folders where command line tools are often installed. An app started from the dock gets a short PATH without them */
function extraDirs(env: Env, platform: string): string[] {
  const home = env.HOME ?? env.USERPROFILE ?? homedir()
  if (platform === 'win32') return [join(env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'npm'), join(home, '.bun', 'bin'), join(home, '.volta', 'bin')]
  return [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    join(home, '.local', 'bin'),
    join(home, '.npm-global', 'bin'),
    join(home, '.bun', 'bin'),
    join(home, '.volta', 'bin'),
    join(home, '.claude', 'local'),
    join(home, '.nvm', 'current', 'bin'),
  ]
}

/** PATH with the usual install folders added at the end */
export function searchPath(env: Env = process.env, platform: string = process.platform): string {
  const have = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)
  return [...have, ...extraDirs(env, platform).filter((d) => !have.includes(d))].join(delimiter)
}

/** Where a program is, looking through PATH the way a shell would. No shell is run. Null when it isn't installed */
export function findProgram(name: string, env: Env = process.env, platform: string = process.platform): string | null {
  // A bare name only: never a path, and nothing a shell could read as more than a name
  if (!/^[\w.-]+$/.test(name)) return null
  const exts = platform === 'win32' ? (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean) : ['']
  for (const dir of searchPath(env, platform).split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue
    for (const ext of exts) {
      const file = join(dir, name + ext)
      try {
        if (!statSync(file).isFile()) continue
        if (platform !== 'win32') accessSync(file, constants.X_OK)
        return file
      } catch {
        // Not here
      }
    }
  }
  return null
}

/** Which of the known agents are installed */
export function detectAgents(defs: AgentDef[] = AGENTS, env: Env = process.env, platform: string = process.platform): AgentStatus[] {
  return defs.map((d) => ({ id: d.id, name: d.name, found: !!findProgram(d.command, env, platform), install: d.install, signIn: d.signIn }))
}

/** An absolute path from the agent, as a vault path. Null when it is outside the vault */
export function vaultPath(root: string, file: string): string | null {
  const rel = relative(resolve(root), resolve(root, file))
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null
  return rel.split(sep).join('/')
}

/** An MCP server handed to the agent when a session starts */
export interface McpStdio {
  name: string
  command: string
  args: string[]
  env: { name: string; value: string }[]
}

export interface AgentManagerOptions {
  agents?: AgentDef[]
  env?: Env
  /** MCP servers to give an agent working in this vault (Hatch's own, read-only) */
  mcpServers?(vault: string): McpStdio[]
  /** Refuse to start in a folder that isn't an open vault */
  allowVault?(vault: string): boolean
  /** Where an agent's program is. Tests point this at a script */
  locate?(def: AgentDef): { command: string; args: string[] } | null
}

interface Waiting<T> {
  resolve(v: T): void
  reject(e: unknown): void
}

interface Session {
  key: string
  def: AgentDef
  root: string
  child: ChildProcess
  conn: ClientConnection
  sessionId: string
  stderr: string
  ended: boolean
  seq: number
  permissions: Map<string, Waiting<string | null>>
  files: Map<string, Waiting<{ content?: string; error?: string }>>
  /** Resolves when the agent is stopped or exits, so nothing waits on it for ever */
  gone: Promise<string>
  leave(why: string): void
}

const TEXT_LIMIT = 2_000_000
/** The protocol library loads when the first agent starts, not with the app: loading it takes about 30 ms of every launch otherwise */
let acp: typeof AcpSdk | undefined
const loadAcp = async () => (acp ??= await import('@agentclientprotocol/sdk'))
const START_TIMEOUT = 60_000

const asFailure = (e: unknown, stderr = ''): AgentFailure => {
  // -32000 is the protocol's "sign in first"
  const code = (e as { code?: number } | null)?.code
  const message = e instanceof Error ? e.message : typeof (e as { message?: unknown })?.message === 'string' ? (e as { message: string }).message : String(e)
  if (code === -32000 || /auth(entication)?[ _]required|not (logged|signed) in|please run \/login/i.test(`${message}\n${stderr}`)) return { kind: 'sign_in', message }
  if ((e as { code?: string } | null)?.code === 'ENOENT') return { kind: 'missing', message }
  return { kind: 'failed', message: message.slice(0, 400) }
}

/**
 * Starts agents, keeps their sessions, and passes what they say to whoever
 * listens. It is the `AgentBridge` the app uses, so on desktop the main
 * process only has to forward each call.
 */
export class AgentManager implements AgentBridge {
  private sessions = new Map<string, Session>()
  /** Every agent process that is running, those still starting included */
  private running = new Set<Session>()
  private listeners = new Set<(session: string, event: AgentEvent) => void>()
  private count = 0

  constructor(private opts: AgentManagerOptions = {}) {}

  private get defs() {
    return this.opts.agents ?? AGENTS
  }
  private get env(): Env {
    return this.opts.env ?? process.env
  }

  async agents(): Promise<AgentStatus[]> {
    return this.defs.map((d) => ({ id: d.id, name: d.name, found: !!this.locate(d), install: d.install, signIn: d.signIn }))
  }

  private locate(def: AgentDef): { command: string; args: string[] } | null {
    if (this.opts.locate) return this.opts.locate(def)
    const file = findProgram(def.command, this.env)
    return file ? { command: file, args: def.args } : null
  }

  onEvent(fn: (session: string, event: AgentEvent) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  private emit(s: Session, event: AgentEvent) {
    for (const fn of this.listeners) fn(s.key, event)
  }

  async start(agent: string, vault: string): Promise<AgentReply<{ session: string }>> {
    const def = this.defs.find((d) => d.id === agent)
    if (!def) return { ok: false, error: { kind: 'missing', message: 'Unknown agent' } }
    if (typeof vault !== 'string' || !isAbsolute(vault) || (this.opts.allowVault && !this.opts.allowVault(vault)))
      return { ok: false, error: { kind: 'failed', message: 'This vault is not a folder on this computer.' } }
    const where = this.locate(def)
    if (!where) return { ok: false, error: { kind: 'missing', message: `${def.command} was not found` } }

    let sdk: typeof AcpSdk
    try {
      sdk = await loadAcp()
    } catch (e) {
      return { ok: false, error: asFailure(e) }
    }
    const env: Env = { ...this.env, PATH: searchPath(this.env) }
    // Claude Code: use the person's own install as it is, when there is one
    if (def.id === 'claude' && !env.CLAUDE_CODE_EXECUTABLE) {
      const cli = findProgram('claude', this.env)
      if (cli) env.CLAUDE_CODE_EXECUTABLE = cli
    }
    let child: ChildProcess
    try {
      child = launch(where.command, where.args, vault, env)
    } catch (e) {
      return { ok: false, error: asFailure(e) }
    }
    let leave: (why: string) => void = () => {}
    const gone = new Promise<string>((r) => {
      leave = r
    })
    const s: Session = {
      key: `s${++this.count}`,
      def,
      root: vault,
      child,
      conn: null as unknown as ClientConnection,
      sessionId: '',
      stderr: '',
      ended: false,
      seq: 0,
      permissions: new Map(),
      files: new Map(),
      gone,
      leave,
    }
    this.running.add(s)
    child.stderr?.on('data', (d: Buffer) => {
      s.stderr = (s.stderr + d.toString('utf8')).slice(-2000)
    })
    const exited = new Promise<never>((_, reject) => {
      child.once('error', (e) => reject(e))
      child.once('exit', (code) => reject(new Error(lastLine(s.stderr) || `It exited with code ${code ?? 'unknown'}`)))
    })
    exited.catch(() => {})
    child.once('exit', () => this.ended(s))
    child.once('error', () => this.ended(s))

    try {
      s.conn = this.connect(s, sdk)
      const timeout = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('It did not answer.')), START_TIMEOUT).unref()
      })
      const stopped = s.gone.then((why) => Promise.reject(new Error(why)))
      stopped.catch(() => {})
      await Promise.race([
        stopped,
        s.conn.agent.request('initialize', {
          protocolVersion: sdk.PROTOCOL_VERSION,
          clientInfo: { name: 'hatch', version: '0.0.1' },
          // No terminal, and no sign-in methods: Hatch never runs a login for the agent
          clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false },
        }),
        exited,
        timeout,
      ])
      const making: Promise<{ sessionId: string }> = s.conn.agent.request('session/new', { cwd: vault, mcpServers: this.opts.mcpServers?.(vault) ?? [] })
      s.sessionId = (await Promise.race([making, exited, timeout, stopped])).sessionId
    } catch (e) {
      const error = asFailure(e, s.stderr)
      this.kill(s)
      return { ok: false, error }
    }
    this.sessions.set(s.key, s)
    return { ok: true, session: s.key }
  }

  private connect(s: Session, { client, ndJsonStream, RequestError }: typeof AcpSdk): ClientConnection {
    const stream = ndJsonStream(Writable.toWeb(s.child.stdin!) as WritableStream<Uint8Array>, Readable.toWeb(s.child.stdout!) as unknown as ReadableStream<Uint8Array>)
    const inside = (file: string) => {
      const path = vaultPath(s.root, file)
      if (!path) throw RequestError.invalidParams(undefined, 'Hatch only gives agents the files inside the open vault.')
      return path
    }
    const ask = (kind: 'read' | 'write', event: (id: string) => AgentEvent) =>
      new Promise<{ content?: string; error?: string }>((res, rej) => {
        const id = `${kind[0]}${++s.seq}`
        s.files.set(id, { resolve: res, reject: rej })
        this.emit(s, event(id))
      })
    return client({ name: 'hatch' })
      .onNotification('session/update', ({ params }) => {
        const u = params.update
        if (u.sessionUpdate === 'agent_message_chunk') {
          if (u.content.type === 'text' && u.content.text) this.emit(s, { type: 'text', delta: u.content.text })
        } else if (u.sessionUpdate === 'agent_thought_chunk') {
          if (u.content.type === 'text' && u.content.text) this.emit(s, { type: 'thought', delta: u.content.text })
        } else if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') {
          const paths = [...(u.locations ?? []).map((l) => l.path), ...(u.content ?? []).flatMap((c) => (c.type === 'diff' ? [c.path] : []))]
            .map((p) => vaultPath(s.root, p))
            .filter((p): p is string => !!p)
          this.emit(s, {
            type: 'tool',
            tool: {
              id: u.toolCallId,
              ...(u.title ? { title: u.title } : {}),
              ...(u.kind ? { kind: u.kind } : {}),
              ...(u.status ? { status: u.status } : {}),
              ...(paths.length ? { paths: [...new Set(paths)] } : {}),
            },
          })
        }
      })
      .onRequest('fs/read_text_file', async ({ params }) => {
        const path = inside(params.path)
        const r = await ask('read', (id) => ({ type: 'read', id, path, ...(params.line ? { line: params.line } : {}), ...(params.limit ? { limit: params.limit } : {}) }))
        if (r.error !== undefined || r.content === undefined) throw RequestError.resourceNotFound(params.path)
        return { content: r.content }
      })
      .onRequest('fs/write_text_file', async ({ params }) => {
        const path = inside(params.path)
        if (path.split('/').some((p) => p.startsWith('.'))) throw RequestError.invalidParams(undefined, 'Hatch does not let agents write hidden files.')
        if (params.content.length > TEXT_LIMIT) throw RequestError.invalidParams(undefined, 'That file is too large.')
        const r = await ask('write', (id) => ({ type: 'write', id, path, content: params.content }))
        if (r.error !== undefined) throw RequestError.internalError(undefined, r.error)
        return {}
      })
      .onRequest('session/request_permission', async ({ params }) => {
        const t = params.toolCall
        const id = `p${++s.seq}`
        const diffs = (t.content ?? []).flatMap((c) => {
          const path = c.type === 'diff' ? vaultPath(s.root, c.path) : null
          return c.type === 'diff' && path ? [{ path, before: c.oldText ?? null, after: c.newText }] : []
        })
        const raw = t.rawInput as { command?: unknown; description?: unknown } | null | undefined
        const command = typeof raw?.command === 'string' ? raw.command : Array.isArray(raw?.command) ? raw.command.join(' ') : undefined
        // A file outside the vault has no diff here, so the card names it plainly
        const outside = [...new Set([...(t.locations ?? []).map((l) => l.path), ...(t.content ?? []).flatMap((c) => (c.type === 'diff' ? [c.path] : []))].filter((p) => !vaultPath(s.root, p)))]
        const detail = [command, outside.length ? `Outside your vault: ${outside.join(', ')}` : ''].filter(Boolean).join('\n\n') || undefined
        const request: PermissionRequest = {
          id,
          title: t.title ?? 'The agent asks to continue',
          ...(detail ? { detail: detail.slice(0, 2000) } : {}),
          ...(diffs.length ? { diffs } : {}),
          options: params.options.map((o) => ({ id: o.optionId, label: o.name, kind: o.kind })),
        }
        const picked = await new Promise<string | null>((res, rej) => {
          s.permissions.set(id, { resolve: res, reject: rej })
          this.emit(s, { type: 'permission', request })
        })
        return picked !== null && params.options.some((o) => o.optionId === picked) ? { outcome: { outcome: 'selected' as const, optionId: picked } } : { outcome: { outcome: 'cancelled' as const } }
      })
      .connect(stream)
  }

  async prompt(session: string, text: string): Promise<AgentReply<{ stop: string }>> {
    const s = this.sessions.get(session)
    if (!s || s.ended) return { ok: false, error: { kind: 'failed', message: 'The agent is no longer running.' } }
    try {
      const asking = s.conn.agent.request('session/prompt', { sessionId: s.sessionId, prompt: [{ type: 'text', text }] })
      asking.catch(() => {})
      const r = await Promise.race([asking, s.gone.then((why) => Promise.reject(new Error(why)))])
      return { ok: true, stop: r.stopReason }
    } catch (e) {
      return { ok: false, error: asFailure(e, s.stderr) }
    }
  }

  async cancel(session: string): Promise<void> {
    const s = this.sessions.get(session)
    if (!s || s.ended) return
    // The protocol asks that open questions are answered "cancelled" when a turn is stopped
    for (const w of s.permissions.values()) w.resolve(null)
    s.permissions.clear()
    await s.conn.agent.notify('session/cancel', { sessionId: s.sessionId }).catch(() => {})
  }

  async permission(session: string, requestId: string, optionId: string | null): Promise<void> {
    const s = this.sessions.get(session)
    const w = s?.permissions.get(requestId)
    if (!s || !w) return
    s.permissions.delete(requestId)
    w.resolve(typeof optionId === 'string' ? optionId : null)
  }

  async fsReply(session: string, requestId: string, result: { content?: string; error?: string }): Promise<void> {
    const s = this.sessions.get(session)
    const w = s?.files.get(requestId)
    if (!s || !w) return
    s.files.delete(requestId)
    w.resolve({ ...(typeof result?.content === 'string' ? { content: result.content } : {}), ...(typeof result?.error === 'string' ? { error: result.error } : {}) })
  }

  async close(session: string): Promise<void> {
    const s = this.sessions.get(session)
    if (s) this.kill(s)
  }

  /** Stop every agent (the app is quitting, or another vault was opened) */
  closeAll() {
    for (const s of [...this.running]) this.kill(s)
  }

  private kill(s: Session) {
    this.sessions.delete(s.key)
    this.running.delete(s)
    const was = s.ended
    this.settle(s)
    s.ended = true
    s.leave('It was stopped.')
    try {
      s.conn?.close()
    } catch {}
    if (!was && s.child.exitCode === null) s.child.kill()
  }

  private settle(s: Session) {
    for (const w of s.permissions.values()) w.resolve(null)
    for (const w of s.files.values()) w.resolve({ error: 'The agent stopped' })
    s.permissions.clear()
    s.files.clear()
  }

  private ended(s: Session) {
    if (s.ended) return
    s.ended = true
    this.running.delete(s)
    this.settle(s)
    s.leave(lastLine(s.stderr) || 'It closed without saying why.')
    if (this.sessions.delete(s.key)) this.emit(s, { type: 'exit', message: lastLine(s.stderr) || 'It closed without saying why.' })
  }
}

const lastLine = (text: string) => text.trim().split('\n').pop()?.trim().slice(0, 300) ?? ''

/**
 * Start a program with its arguments as a list, never through a shell
 * string. On Windows an npm-installed tool is a .cmd file, which only
 * cmd.exe can run: there the file and the fixed arguments are quoted and
 * passed to it. Nothing a person typed is ever part of the command.
 */
function launch(command: string, args: string[], cwd: string, env: Env): ChildProcess {
  const stdio: ['pipe', 'pipe', 'pipe'] = ['pipe', 'pipe', 'pipe']
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(command)) {
    if (/["%!^&|<>\r\n]/.test(command) || args.some((a) => !/^[\w./:=@-]+$/.test(a))) throw new Error('That program cannot be started safely.')
    const line = [`"${command}"`, ...args].join(' ')
    return spawn(env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], { cwd, env, stdio, windowsVerbatimArguments: true, windowsHide: true })
  }
  return spawn(command, args, { cwd, env, stdio, shell: false, windowsHide: true })
}
