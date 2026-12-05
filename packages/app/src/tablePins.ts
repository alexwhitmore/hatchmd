import type { Vault } from '@hatch/vault'

const KEY = 'hatch:table-pins'
/** Plenty for every table someone pins. The oldest go first */
const MAX = 1000
let pins: Map<string, number> | null = null

function pinMap() {
  if (pins) return pins
  pins = new Map()
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown
    if (Array.isArray(raw))
      for (const e of raw as unknown[]) {
        if (Array.isArray(e) && typeof e[0] === 'string' && Number.isInteger(e[1]) && (e[1] as number) >= 0) pins.set(e[0], e[1] as number)
      }
  } catch {
    // Storage blocked or a bad entry: tables pin their first column, as by default
  }
  return pins
}

/**
 * Pinned table columns (see tablePins.ts in the editor), kept on this device
 * by vault, note and the table's header row. Pinning is how a table is shown,
 * not part of the note, so the Markdown stays the same for every other app.
 */
export const tablePins = {
  get(vault: Vault, note: string, table: string): number | null {
    return pinMap().get(`${vault.name}\n${note}\n${table}`) ?? null
  },
  set(vault: Vault, note: string, table: string, n: number | null) {
    const map = pinMap()
    const key = `${vault.name}\n${note}\n${table}`
    map.delete(key)
    if (n !== null) map.set(key, n)
    for (const k of map.keys()) {
      if (map.size <= MAX) break
      map.delete(k)
    }
    try {
      localStorage.setItem(KEY, JSON.stringify([...map]))
    } catch {
      // Storage full or blocked: the pins last until the note closes
    }
  },
}
