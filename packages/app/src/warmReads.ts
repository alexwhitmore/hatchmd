import type { Vault } from '@hatch/vault'

/**
 * Notes read early because the pointer rested on them (intent.ts), kept for
 * the click so opening doesn't read the file again. An entry lasts a few
 * seconds and is dropped as soon as the vault says the file changed, so the
 * editor never starts from text older than the disk.
 */

const FRESH_MS = 5000

interface Warm {
  at: number
  text: Promise<string | null>
}

const byVault = new WeakMap<Vault, Map<string, Warm>>()

function entries(vault: Vault) {
  let map = byVault.get(vault)
  if (!map) {
    const m = (map = new Map<string, Warm>())
    byVault.set(vault, m)
    vault.on((e) => {
      if (e.type === 'changed' || e.type === 'created' || e.type === 'deleted') m.delete(e.path)
      else m.clear()
    })
  }
  return map
}

/** Read a note ahead of opening it. Reading the same note again soon reuses the read. */
export function warmRead(vault: Vault, path: string): Promise<string | null> {
  const map = entries(vault)
  const had = map.get(path)
  if (had && Date.now() - had.at < FRESH_MS) return had.text
  const text = vault.read(path).catch(() => null)
  map.set(path, { at: Date.now(), text })
  return text
}

/** The early read of a note, once, if it's still fresh */
export function takeWarm(vault: Vault, path: string): Promise<string | null> | null {
  const map = byVault.get(vault)
  const had = map?.get(path)
  if (!had) return null
  map!.delete(path)
  return Date.now() - had.at < FRESH_MS ? had.text : null
}
