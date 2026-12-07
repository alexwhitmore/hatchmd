import { accountName, type Tool, TOOL_NAMES } from '@hatch/sessions'

/** What the Agent sessions screens share: the tools in order, and how folders and errors read */

/** The tools with hooks to set up */
export const TOOLS: Tool[] = ['claude', 'codex', 'grok']
/** Every tool whose sessions Hatch reads */
export const LIST_TOOLS: Tool[] = [...TOOLS, 'opencode', 'agy']

/** `Claude Code (work)` for a session from another account, `Claude Code` for the usual one */
export const toolName = (s: { tool: Tool; account?: string }) => {
  const account = accountName(s.account)
  return account ? `${TOOL_NAMES[s.tool]} (${account})` : TOOL_NAMES[s.tool]
}

/** ~/dev/hatch for a folder in the home folder */
export const tilde = (path: string | undefined, home: string) => {
  if (!path || !home) return path ?? ''
  // ~/dev for /Users/a/dev, but /Users/alex stays as it is when home is /Users/a
  return path === home || path.startsWith(home + '/') || path.startsWith(home + '\\') ? `~${path.slice(home.length)}` : path
}
/** What the desktop shell said went wrong, without Electron's wrapping */
export const why = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '') : fallback)
export const lastPart = (path: string | undefined) =>
  path
    ? (path
        .replace(/[\\/]+$/, '')
        .split(/[\\/]/)
        .pop() ?? path)
    : ''

/** `3 days ago`, in words, for a sentence */
export function sinceWords(at: number, now = Date.now()): string {
  const m = Math.round((now - at) / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return m === 1 ? '1 minute ago' : `${m} minutes ago`
  const h = Math.round(m / 60)
  if (h < 24) return h === 1 ? '1 hour ago' : `${h} hours ago`
  const d = Math.round(h / 24)
  return d === 1 ? 'yesterday' : `${d} days ago`
}
