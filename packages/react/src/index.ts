/**
 * Headless React hooks over a Hatch vault. Hatch keeps the data (plain notes
 * that agents, sync and Obsidian read too); you bring the markup.
 *
 *   <HatchProvider vault={vault} me="Alex">
 *     <App />
 *   </HatchProvider>
 *
 *   const { columns, moveTask } = useBoard('Website')
 *   const { messages, send, typing } = useChannel('general')
 *   const { query, setQuery, results } = useVaultSearch()
 *   useWebMcpTools([...]) // the browser's AI calls your component's actions directly
 */
export { HatchProvider, useHatch, useLive, useTeam, useVault, type Hatch, type HatchProviderProps, type LiveOptions } from './provider.tsx'
export { oneAtATime } from '@hatch/vault'
export { useBoard, type Board, type BoardColumn } from './useBoard.ts'
export { useChannel, useThread, type Channel, type ChannelOptions, type Thread } from './useChannel.ts'
export { useVaultSearch, type VaultSearch, type VaultSearchOptions } from './useVaultSearch.ts'
export { useVaultValue, useVaultVersion } from './useVaultVersion.ts'
export { useGrow } from './useGrow.ts'
export { useWebMcpTools } from './useWebMcpTools.ts'
export { hasWebMcp, registerTools, type RegisterOptions, type ToolCall, type WebMcpTool } from '@hatch/webmcp'
export { useHistory, useMembers, useRole, useSyncStatus, type History, type HistorySource, type Members } from './useSync.ts'
export { useNoteText, type NoteText } from './useNoteText.ts'
export { tabsTransport, type Hint, type LivePeer, type LiveTransport } from './live.ts'
export type { Message, Project, Task, TaskInput, TeamHit } from '@hatch/team-model'
