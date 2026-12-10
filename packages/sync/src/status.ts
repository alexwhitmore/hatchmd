// Its own module so an app can show sync state (and start from SYNC_OFF) without loading the sync client

export type SyncStatusKind = 'off' | 'idle' | 'syncing' | 'offline' | 'error' | 'held' | 'locked'

export interface SyncStatus {
  status: SyncStatusKind
  /** `owner` is set when someone else's vault is shared with you */
  remote: { id: string; name: string; encrypted?: boolean; owner?: string; readOnly?: boolean } | null
  lastSync: number | null
  error: string | null
  /** Local deletions waiting for a yes */
  held: string[]
  /** Changes here the server won't take: their folder is view-only for this account, or hidden. They stay on this device. */
  refused?: string[]
  /** Encrypted vaults: files from the server that failed an integrity check and weren't used. Kept until dismissed. */
  untrusted?: string[]
  /** Encrypted vaults: deletes the server reported that no device with the key signed. The files stay here. Kept until dismissed. */
  unconfirmedDeletes?: string[]
}

/** Not linked to a server vault */
export const SYNC_OFF: SyncStatus = { status: 'off', remote: null, lastSync: null, error: null, held: [] }
