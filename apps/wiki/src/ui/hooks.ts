import type { InboxItem, PageEdit, Trashed } from '@hatch/wiki-model'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useCloud, useSession, useVaultVersion } from './state.ts'

/** Changes to the hidden files (stars, the trash list), by this app or read again from the disk */
function useWikiChanges(): number {
  const { wiki } = useSession()
  const [n, setN] = useState(0)
  useEffect(() => wiki.onChange(() => setN((x) => x + 1)), [wiki])
  return n
}

/** Something read from the wiki that takes a moment (a hidden file), again whenever the wiki changes */
function useLoaded<T>(load: () => Promise<T>, initial: T, key: unknown): T {
  const v = useVaultVersion()
  const c = useWikiChanges()
  const [value, setValue] = useState(initial)
  // The latest loader, read when the vault, the hidden files or the key change
  const loader = useRef(load)
  loader.current = load
  useEffect(() => {
    let live = true
    void loader.current().then((x) => live && setValue(x))
    return () => {
      live = false
    }
  }, [v, c, key])
  return value
}

const none: string[] = []
const noTrash: Trashed[] = []

/** Your starred pages, as they are now (renames followed) */
export function useStars(): string[] {
  const { wiki, me } = useSession()
  // Before a name is picked, stars are kept for this browser (the same file setStar writes for no name)
  return useLoaded(() => wiki.stars(me), none, `${wiki.vault.name}:${me}`)
}

/** What you follow: pages and collections */
export function useFollows(): string[] {
  const { wiki, me } = useSession()
  return useLoaded(() => (me ? wiki.inbox.follows(me) : Promise.resolve(none)), none, `${wiki.vault.name}:${me}`)
}

const noItems: InboxItem[] = []
/** Who else changed a page, by account and page: asked again when the page changes here, or after a few minutes */
const editsSeen = new Map<string, { mtime: number; asked: number; edits: PageEdit[] }>()
const EDITS_FOR = 5 * 60 * 1000

/** Your inbox, newest first. In a wiki that syncs, changes by other people to what you follow are in it too */
export function useInbox(): InboxItem[] {
  const { wiki, me, cloud } = useSession()
  const editsOf = async (path: string, since: number): Promise<PageEdit[]> => {
    const sync = cloud.sync
    const you = cloud.snapshot().user?.id
    const mtime = wiki.vault.get(path)?.mtime ?? 0
    const key = `${cloud.snapshot().sync.remote?.id}:${you ?? ''}:${path}`
    const kept = editsSeen.get(key)
    if (kept && kept.mtime === mtime && Date.now() - kept.asked < EDITS_FOR) return kept.edits
    const versions = sync ? await sync.history(path).catch(() => null) : null
    if (!versions) return []
    const edits = versions.filter((v) => v.at >= since && !v.deleted && v.by && v.by.id !== you).map((v) => ({ at: v.at, by: v.by!.name }))
    editsSeen.set(key, { mtime, asked: Date.now(), edits })
    return edits
  }
  const linked = useCloud().sync.remote?.id ?? ''
  return useLoaded(() => wiki.inbox.items(me, linked ? editsOf : undefined), noItems, `${wiki.vault.name}:${me}:${linked}`)
}

export function useTrash(): Trashed[] {
  const { wiki } = useSession()
  return useLoaded(() => wiki.trashed(), noTrash, wiki)
}

/** Which tree rows are open, kept per wiki on this device */
const OPEN = 'wiki:open'
let open: Set<string> | null = null
const listeners = new Set<() => void>()
const readOpen = () => {
  if (open) return open
  try {
    open = new Set(JSON.parse(localStorage.getItem(OPEN) ?? '[]') as string[])
  } catch {
    open = new Set()
  }
  return open
}
export function setOpen(path: string, on: boolean) {
  const next = new Set(readOpen())
  if (on) next.add(path)
  else next.delete(path)
  open = next
  try {
    localStorage.setItem(OPEN, JSON.stringify([...next]))
  } catch {}
  for (const fn of listeners) fn()
}
export function useOpenRows(): Set<string> {
  return useSyncExternalStore((fn) => {
    listeners.add(fn)
    return () => void listeners.delete(fn)
  }, readOpen)
}
