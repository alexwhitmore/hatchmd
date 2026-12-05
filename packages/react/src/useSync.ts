import type { FileVersion, SyncClient, SyncStatus, TeamSnapshot, VaultPerson, VaultRole, VaultTeam } from '@hatch/sync'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'

/**
 * Hooks over a synced vault's people, roles, history and sync state. They
 * take the objects from `@hatch/sync` (`vaultTeam`, `createSyncClient`), so
 * an app decides how it signs in and where it keeps things. `vaultTeam`
 * gives back the same object for the same request and vault, so it's fine
 * to call during render.
 *
 *   const team = vaultTeam({ request, vault })
 *   const { members, me } = useMembers(team)
 *   const role = useRole(team, 'Projects/Plan.md')
 *   const { versions, open } = useHistory(client, 'Projects/Plan.md')
 *   const sync = useSyncStatus(client)
 */

const none = () => () => {}
const nothing = () => null

/** Sync's state, updated as it changes. Null when there's no client. */
export function useSyncStatus(client: SyncClient | null): SyncStatus | null {
  const subscribe = useCallback((fn: () => void) => (client ? client.subscribe(fn) : () => {}), [client])
  return useSyncExternalStore(subscribe, () => client?.status() ?? null, nothing)
}

/** The team's shared snapshot, loaded once however many components ask */
function useTeamSnapshot(team: VaultTeam | null): TeamSnapshot | null {
  const subscribe = useCallback((fn: () => void) => (team ? team.subscribe(fn) : () => {}), [team])
  const snap = useSyncExternalStore(team ? subscribe : none, () => team?.snapshot() ?? null, nothing)
  useEffect(() => {
    // The error lands in the snapshot
    if (team && !team.snapshot()) team.refresh().catch(() => {})
  }, [team])
  return snap
}

export interface Members {
  /** The owner first, then everyone the vault is shared with. Empty until they load. */
  members: VaultPerson[]
  /** You, with your role. Null until it loads, or when the server doesn't say. */
  me: VaultPerson | null
  loading: boolean
  error: string | null
  /** Read the list again (after an invite or a role change elsewhere). Every hook on this team sees the answer. */
  reload(): void
}

/** Who's in the vault and what each may do */
export function useMembers(team: VaultTeam | null): Members {
  const snap = useTeamSnapshot(team)
  return {
    members: snap?.members ?? [],
    me: snap?.me ?? null,
    error: snap?.error ?? null,
    loading: !!team && (!snap || snap.loading),
    reload: useCallback(() => void team?.refresh().catch(() => {}), [team]),
  }
}

/** Your role for a path, kept current as roles change. Null while it loads, without access, or when it couldn't load (`useMembers` has the error). */
export function useRole(team: VaultTeam | null, path: string): VaultRole | null {
  const snap = useTeamSnapshot(team)
  return snap?.me && team ? team.roleFor(path) : null
}

/** Anything that keeps file history: a `vaultTeam`, or a sync client (which also opens encrypted vaults' versions) */
export interface HistorySource {
  history(path: string): Promise<FileVersion[] | null>
  version(path: string, version: Pick<FileVersion, 'id' | 'hash'>): Promise<Uint8Array | null>
  /** A sync client tells when it uploads, so the list follows */
  onPushed?(fn: (path: string, hash: string) => void): () => void
}

export interface History {
  /** Newest first, each with who saved it. Empty until they load. */
  versions: FileVersion[]
  loading: boolean
  error: string | null
  /** One version as text, or null when it's gone. For other files, call `version` on the source. */
  open(version: FileVersion): Promise<string | null>
  reload(): void
}

/** A file's kept versions on the server. Pass the sync client for an encrypted vault. */
export function useHistory(source: HistorySource | null, path: string | null): History {
  const [version, setVersion] = useState(0)
  const key = source && path ? `${path}\n${version}` : null
  const [got, setGot] = useState<{ source: HistorySource; path: string; key: string; versions: FileVersion[]; error: string | null } | null>(null)
  useEffect(() => {
    if (!source || !path || !key) return
    let live = true
    source.history(path).then(
      (versions) => live && setGot({ source, path, key, versions: versions ?? [], error: null }),
      (e: Error) => live && setGot({ source, path, key, versions: [], error: e.message }),
    )
    return () => {
      live = false
    }
  }, [source, path, key])
  // A new upload of this file is a new version: read the list again
  useEffect(() => {
    if (!source?.onPushed || !path) return
    return source.onPushed((p) => p === path && setVersion((n) => n + 1))
  }, [source, path])
  // While a reload runs the last list stays up, so nothing blinks
  const same = got && got.source === source && got.path === path ? got : null
  const mine = same && same.key === key ? same : null
  const open = useCallback(
    async (v: FileVersion) => {
      if (!source || !path || v.deleted) return null
      const data = await source.version(path, v)
      return data ? new TextDecoder().decode(data) : null
    },
    [source, path],
  )
  return { versions: same?.versions ?? [], error: same?.error ?? null, loading: !!key && !mine, open, reload: useCallback(() => setVersion((n) => n + 1), []) }
}
