import { type FileInfo, vaultFiles as read } from '@hatch/bases'
import type { Vault } from '@hatch/vault'

/**
 * Every visible file, as collections see them. Worked out once per change to
 * the vault and shared by every collection, chart and embed on screen:
 * resolving every link in a big vault takes a while.
 */
const cache = new WeakMap<Vault, { version: number; files: FileInfo[] }>()

export function vaultFiles(vault: Vault, version: number): FileInfo[] {
  const hit = cache.get(vault)
  if (hit && hit.version === version) return hit.files
  const files = read(vault)
  cache.set(vault, { version, files })
  return files
}
