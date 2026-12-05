/**
 * What crosses between the app and the process that runs local agents (the
 * Electron main process). Plain data only, so it can go over IPC. No Node
 * imports here: the app's window loads this file.
 */
import type { PermissionRequest } from '../types.ts'

/** An agent Hatch knows how to talk to */
export interface AgentDef {
  id: string
  /** Shown in the picker and in settings */
  name: string
  /** The program that speaks the Agent Client Protocol, looked up on PATH */
  command: string
  /** Fixed arguments. Never built from anything a person typed */
  args: string[]
  /** What to type in a terminal to install it. Shown as text, never run */
  install: string
  /** What to type in a terminal to sign in */
  signIn: string
}

/**
 * The agents Hatch can run. Each is the person's own install, signed in by
 * them in a terminal. Hatch starts the program and talks to it. It never
 * sees a sign-in token.
 */
export const AGENTS: AgentDef[] = [
  { id: 'claude', name: 'Claude Code', command: 'claude-agent-acp', args: [], install: 'npm install -g @anthropic-ai/claude-code @agentclientprotocol/claude-agent-acp', signIn: 'claude' },
  { id: 'codex', name: 'Codex', command: 'codex-acp', args: [], install: 'npm install -g @openai/codex @agentclientprotocol/codex-acp', signIn: 'codex login' },
  { id: 'gemini', name: 'Gemini CLI', command: 'gemini', args: ['--acp'], install: 'npm install -g @google/gemini-cli', signIn: 'gemini' },
]

/** Whether an agent is installed on this computer */
export interface AgentStatus {
  id: string
  name: string
  found: boolean
  install: string
  signIn: string
}

/** A tool an agent is running, as it reports it */
export interface AgentToolUpdate {
  id: string
  title?: string
  /** read, edit, delete, move, search, execute, think, fetch, other */
  kind?: string
  status?: 'pending' | 'in_progress' | 'completed' | 'failed'
  /** Vault paths it touches, when inside the vault */
  paths?: string[]
}

/** What the agent process tells the app while a session runs */
export type AgentEvent =
  | { type: 'text'; delta: string }
  /** What the agent thinks on the way */
  | { type: 'thought'; delta: string }
  | { type: 'tool'; tool: AgentToolUpdate }
  | { type: 'permission'; request: PermissionRequest }
  /** The agent asks for a file. Answer with `fsReply` */
  | { type: 'read'; id: string; path: string; line?: number; limit?: number }
  /** The agent wants to write a file. Answer with `fsReply` once it is recorded as a proposal */
  | { type: 'write'; id: string; path: string; content: string }
  /** The agent's process ended */
  | { type: 'exit'; message: string }

/** How a prompt or a session start failed, in a form that survives IPC */
export interface AgentFailure {
  kind: 'sign_in' | 'missing' | 'failed'
  message: string
}

export type AgentReply<T> = ({ ok: true } & T) | { ok: false; error: AgentFailure }

/**
 * The calls the app makes to run agents. On desktop the preload script
 * provides it. Web and phone have none, so agents aren't offered there.
 */
export interface AgentBridge {
  /** Which agents are installed */
  agents(): Promise<AgentStatus[]>
  /** Start an agent in a vault folder and open a session */
  start(agent: string, vault: string): Promise<AgentReply<{ session: string }>>
  /** Send a message. Resolves when the agent's turn is over */
  prompt(session: string, text: string): Promise<AgentReply<{ stop: string }>>
  cancel(session: string): Promise<void>
  /** The person's answer to a permission request. Null: they turned it down */
  permission(session: string, requestId: string, optionId: string | null): Promise<void>
  /** The answer to a `read` or `write` event */
  fsReply(session: string, requestId: string, result: { content?: string; error?: string }): Promise<void>
  close(session: string): Promise<void>
  onEvent(fn: (session: string, event: AgentEvent) => void): () => void
}
