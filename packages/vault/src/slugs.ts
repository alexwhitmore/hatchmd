import type { Vault } from './vault.ts'

/** Only .md comes off: a folder or note named "v1.2 notes" keeps its dot */
const noMd = (p: string) => p.replace(/\.md$/i, '')

/** A name as an address part: "Launch plan" is launch-plan, "Hatch's" is hatchs. Letters of any script stay; accents and punctuation go */
export const slug = (s: string) =>
  s
    .replace(/['\u2019\u02bc]/g, '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')

/** A path as an address: each part slugged, without .md */
export const slugPath = (path: string) => noMd(path).split('/').map(slug).join('/')

export interface Slugs {
  /** The address for a note or folder: its slug path, or its real path when another one has the same slug */
  href(path: string): string
  /** The note or folder an address names, without .md (a page and its folder of sub-pages are one place): the path itself when it's there (old addresses), else the one whose slug matches */
  find(path: string): string
  /** Told when notes come, go or move (not when one's text changes), so an address can be looked up again */
  subscribe(fn: () => void): () => void
  /** Goes up each time `subscribe` tells */
  version(): number
}

/**
 * Clean addresses for a vault's notes (/docs/launch-plan/pricing-notes)
 * that still find the note when it was written with its real name, and fall
 * back to the real name when two notes slug the same.
 */
export function vaultSlugs(vault: Vault): Slugs {
  let map: Map<string, string | null> | null = null
  let n = 0
  const listeners = new Set<() => void>()
  vault.on((e) => {
    // Typing changes a note's text, never its name: the map stays
    if (e.type === 'changed') return
    if (e.type === 'reindexed' && !e.removed.length && e.changed.every((p) => vault.has(p) && map?.has(slugPath(noMd(p))))) return
    map = null
    n++
    for (const fn of listeners) fn()
  })
  const index = () => {
    if (map) return map
    const m = new Map<string, string | null>()
    const add = (path: string) => {
      const p = noMd(path)
      const k = slugPath(p)
      const had = m.get(k)
      if (had === undefined) m.set(k, p)
      else if (had !== p) m.set(k, null)
    }
    for (const n of vault.allNotes()) {
      add(n.path)
      const parts = n.path.split('/')
      for (let i = 1; i < parts.length; i++) add(parts.slice(0, i).join('/'))
    }
    map = m
    return m
  }
  return {
    href(path) {
      const k = slugPath(path)
      return index().get(k) === noMd(path) ? k : noMd(path)
    },
    find(path) {
      const p = noMd(path)
      if (vault.has(`${p}.md`)) return p
      return index().get(slugPath(p)) ?? p
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    version: () => n,
  }
}
