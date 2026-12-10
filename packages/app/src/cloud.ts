import type { Platform } from '@hatch/platform'
import { SYNC_OFF, type SyncStatus } from '@hatch/sync'

/** The notes app's sync state: the shared client's status */
export type CloudState = SyncStatus

export const CLOUD_OFF: CloudState = SYNC_OFF

export function deviceLabel(p: Platform): string {
  const os = { mac: 'Mac', windows: 'Windows', linux: 'Linux', ios: 'iPhone', android: 'Android', unknown: '' }[p.os]
  return p.kind === 'web' ? `${os || 'Web'} browser`.trim() : os || p.kind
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
