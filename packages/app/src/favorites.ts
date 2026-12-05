import type { Vault } from '@hatch/vault'

/**
 * Favorites are Obsidian's bookmarks: `.obsidian/bookmarks.json`, so a vault
 * shows the same ones in both apps. Hatch lists the files at the top level.
 * Everything else in the file (groups, searches, headings, fields we don't
 * know) is kept as it is.
 */

const FILE = '.obsidian/bookmarks.json'

type Item = Record<string, unknown>
export interface Bookmarks {
  raw: Record<string, unknown>
  items: Item[]
}

const isFav = (it: Item): it is Item & { path: string } => it.type === 'file' && typeof it.path === 'string' && !it.subpath

/** The files bookmarked at the top level, in their order */
export const favoritePaths = (b: Bookmarks) => b.items.filter(isFav).map((it) => it.path)

/** Null when the file is there but can't be read, so nothing writes over it */
export async function readBookmarks(vault: Vault): Promise<Bookmarks | null> {
  try {
    const raw = JSON.parse(await vault.fs.readText(FILE)) as unknown
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const items = (raw as Item).items
    if (items !== undefined && !Array.isArray(items)) return null
    return { raw: raw as Item, items: ((items ?? []) as unknown[]).filter((it): it is Item => !!it && typeof it === 'object') }
  } catch {
    return (await vault.fs.exists(FILE)) ? null : { raw: {}, items: [] }
  }
}

export async function writeBookmarks(vault: Vault, b: Bookmarks) {
  await vault.fs.writeText(FILE, JSON.stringify({ ...b.raw, items: b.items }, null, 2))
}

/** Add a file at the end, or take it out */
export function toggled(b: Bookmarks, path: string, on: boolean): Bookmarks {
  const rest = b.items.filter((it) => !(isFav(it) && it.path === path))
  return { ...b, items: on ? [...rest, { type: 'file', ctime: Date.now(), path }] : rest }
}

/** Files that moved keep their place */
export function moved(b: Bookmarks, where: (path: string) => string | null): Bookmarks {
  let changed = false
  const items = b.items.map((it) => {
    if (!isFav(it)) return it
    const to = where(it.path)
    if (!to || to === it.path) return it
    changed = true
    return { ...it, path: to }
  })
  return changed ? { ...b, items } : b
}
