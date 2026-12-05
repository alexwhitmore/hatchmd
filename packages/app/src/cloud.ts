import type { Platform } from '@hatch/platform'
import { mergeText } from '@hatch/text'
import { deviceBaseStore, deviceKeyStore, type SyncReport, SyncClient, SYNC_OFF, type SyncStatus } from '@hatch/sync'
import type { Vault } from '@hatch/vault'

/** The notes app's sync state: the shared client's status */
export type CloudState = SyncStatus

export const CLOUD_OFF: CloudState = SYNC_OFF

type Request = (path: string, init?: RequestInit) => Promise<Response>

export function deviceLabel(p: Platform): string {
  const os = { mac: 'Mac', windows: 'Windows', linux: 'Linux', ios: 'iPhone', android: 'Android', unknown: '' }[p.os]
  return p.kind === 'web' ? `${os || 'Web'} browser`.trim() : os || p.kind
}

/**
 * Keeps one local vault in step with one remote vault. The loop itself is
 * `SyncClient` in @hatch/sync; this gives it the app's platform settings,
 * device name and merging. Owned by the store; one per open vault.
 */
export class Cloud extends SyncClient {
  constructor(
    platform: Platform,
    request: Request,
    vault: Vault,
    /** Identifies the local vault, e.g. its folder path */
    key: string,
    emit: (s: Partial<CloudState>) => void,
    /** Called after files changed on disk because of a pull */
    onPulled: (report: SyncReport) => void | Promise<void>,
  ) {
    // Keys and bases where the app has always kept them
    super({
      request,
      fs: vault.fs,
      key,
      settings: platform.settings,
      keys: deviceKeyStore(platform.settings),
      bases: deviceBaseStore,
      device: deviceLabel(platform),
      merge: mergeText,
      onStatus: emit,
      onPulled,
    })
  }
}

export function syncLabel(cloud: CloudState | null): { text: string; dot: string } {
  if (!cloud || cloud.status === 'off') return { text: 'Local only', dot: 'off' }
  switch (cloud.status) {
    case 'syncing':
      return { text: 'Syncing', dot: 'syncing' }
    case 'offline':
      return { text: 'Offline', dot: 'warn' }
    case 'error':
      return { text: 'Sync paused', dot: 'warn' }
    case 'held':
      return { text: 'Sync needs you', dot: 'warn' }
    case 'locked':
      return { text: 'Sync locked', dot: 'warn' }
    default:
      return { text: 'Synced', dot: 'ok' }
  }
}
