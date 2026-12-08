import { basename } from 'node:path'

/**
 * The vaults the Mac, Windows and Linux app keeps in its list, so switching is one
 * click (sidebar, vault name) or one shortcut. Each has a name the person picks and
 * the folder under it. Kept in hatch.json beside the open vault. Pure, so it's tested
 * without Electron (vaults.test.ts).
 */
export interface SavedVault {
  name: string
  path: string
}

/** Longest name kept. Longer ones are cut, so the sidebar never wraps */
export const NAME_MAX = 60

/** The list as saved, cleaned: no blanks, no folder twice, names trimmed */
export function cleanVaults(raw: unknown): SavedVault[] {
  if (!Array.isArray(raw)) return []
  const out: SavedVault[] = []
  for (const v of raw) {
    if (!v || typeof v !== 'object') continue
    const { name, path } = v as Record<string, unknown>
    if (typeof path !== 'string' || !path || out.some((o) => o.path === path)) continue
    out.push({ path, name: cleanName(name, path) })
  }
  return out
}

/** A name to show: what the person typed, or the folder's own name when they left it blank */
function cleanName(name: unknown, path: string): string {
  const n = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) : ''
  return n || basename(path) || path
}

/** The list with this folder in it. A folder already there keeps its place and name */
export function withVault(list: SavedVault[], path: string): SavedVault[] {
  return list.some((v) => v.path === path) ? list : [...list, { name: cleanName('', path), path }]
}

export function renamed(list: SavedVault[], path: string, name: unknown): SavedVault[] {
  if (!list.some((v) => v.path === path)) throw new Error('That vault is not in the list')
  return list.map((v) => (v.path === path ? { ...v, name: cleanName(name, path) } : v))
}

/** The list without this folder. The open vault stays: there is always one to show */
export function forgotten(list: SavedVault[], path: string, open: string): SavedVault[] {
  if (path === open) throw new Error('Switch to another vault before removing this one')
  return list.filter((v) => v.path !== path)
}
