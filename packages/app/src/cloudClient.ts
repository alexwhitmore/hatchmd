import type { Platform } from '@hatch/platform'
import { deviceBaseStore, deviceKeyStore, type SyncReport, SyncClient } from '@hatch/sync'
import { mergeText } from '@hatch/text'
import type { Vault } from '@hatch/vault'
import { type CloudState, deviceLabel } from './cloud.ts'

type Request = (path: string, init?: RequestInit) => Promise<Response>

// Loaded only once someone signs in to a server with sync, so the sync client and live editing stay out of the startup bundle.
// Live notes and channels need a syncing vault, so they come from here too
export { LiveClient, serverChannel, startLiveSession } from '@hatch/live'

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
