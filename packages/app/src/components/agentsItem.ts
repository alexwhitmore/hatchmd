import type { Store } from '../store.ts'
import type { MenuEntry } from './ui.tsx'

/** Keeps the note away from agents (MCP, the chat, WebMCP), or lets them see it again. Checked while it is kept away */
export function hideFromAgentsItem(store: Store, path: string): MenuEntry {
  const hidden = store.hiddenFromAgents(path)
  return { label: 'Hide from agents', icon: 'sparkles', keywords: 'ai private draft mcp chat claude codex', checked: hidden, onSelect: () => void store.setHiddenFromAgents(path, !hidden) }
}
