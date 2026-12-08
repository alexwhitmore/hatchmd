import { addNote, keptOnTheirOwn, NOTES_FOLDER, noteLine, noteText, noteName, type NoteProposal, readNote, type SessionsBridge } from '@hatch/sessions'
import type { Vault } from '@hatch/vault'
import { useEffect } from 'react'
import { tilde } from './sessionsText.ts'
import { type Store, useAppState, useStore } from './store.ts'

/** Device setting: keep notes without a press (on unless the person turns it off) */
export const AUTO_KEEP = 'sessions:notes:auto'
/** Device setting: when each held-back fact was first seen, so it clears itself after a week */
const HELD = 'sessions:notes:held'
const HELD_FOR = 7 * 86_400_000
/** How often Hatch looks for notes to keep on their own */
const AUTO_EVERY = 2 * 60_000

/**
 * Sends the vault's "Agent notes" to the desktop shell whenever one changes,
 * so the recall hook hands agents the lines the person kept. Only once the
 * person has used Agent sessions, like everything else there.
 */
export function useNotesSync(bridge: SessionsBridge | undefined, on: boolean) {
  const vault = useAppState((s) => s.vault)
  useEffect(() => {
    if (!bridge?.syncNotes || !vault || !on) return
    let timer: ReturnType<typeof setTimeout> | null = null
    // Nothing sent yet: the first look always sends, so notes deleted while Hatch was closed stop reaching agents
    let last: string | null = null
    const send = async () => {
      const metas = vault.allNotes().filter((n) => n.path.startsWith(`${NOTES_FOLDER}/`))
      const sign = metas.map((n) => `${n.path}:${n.mtime}`).join('|')
      if (sign === last) return
      const notes = []
      for (const n of metas.slice(0, 200)) {
        const text = await vault.read(n.path).catch(() => null)
        if (text === null) continue
        const r = readNote(text)
        notes.push({ path: n.path, items: r.items, ...(r.repo ? { repo: r.repo } : {}), ...(r.folder ? { folder: r.folder } : {}) })
      }
      await bridge.syncNotes?.(notes)
      // Only once it got there: a failed send is tried again on the next change
      last = sign
    }
    const soon = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => void send().catch(() => {}), 500)
    }
    soon()
    const off = vault.on(soon)
    return () => {
      off()
      if (timer) clearTimeout(timer)
    }
  }, [bridge, vault, on])
}

/**
 * Adds a fact to its repo's note in "Agent notes" (made when needed), then tells the shell it's kept.
 * A fact the note already has isn't added again, only kept. 'changed' when the note changed while saving.
 */
export async function keepLine(store: Store, bridge: SessionsBridge, p: NoteProposal, home: string, vault: Vault | null = store.state.vault): Promise<'kept' | 'changed'> {
  if (!vault || vault !== store.state.vault) return 'changed'
  const notes = vault.allNotes().filter((n) => n.path.startsWith(`${NOTES_FOLDER}/`))
  const path = notes.find((n) => n.frontmatter.repo === p.repo)?.path ?? noteName(p.repo, (name) => vault.has(name))
  const before = await store.currentText(path)
  const has = before !== null && readNote(before).items.some((i) => noteText(i.text) === noteText(p.text))
  if (!has) {
    const r = await store.applyProposal({ path, before, after: addNote(before, noteLine(p), p.repo, tilde(p.folder, home)) }, 'Note kept')
    if (r === 'changed') return 'changed'
  }
  // In the note first, then kept: if this fails, the line waits as one Hatch wasn't told to keep, and the next run keeps it
  await bridge.keepNote?.(p.id)
  return 'kept'
}

/**
 * Keeps notes without a press, so what was decided and learned reaches the next agent even when nobody opens
 * Notes to keep (keptOnTheirOwn says which). Only in a vault that already has an "Agent notes" folder, so
 * opening some other vault (a shared one, say) never fills it with notes from every repo on this computer.
 * A held-back fact is dropped a week after Hatch first saw it, so nothing piles up. Off with AUTO_KEEP.
 */
export function useAutoKeep(bridge: SessionsBridge | undefined, on: boolean) {
  const store = useStore()
  const vault = useAppState((s) => s.vault)
  useEffect(() => {
    if (!bridge?.notes || !bridge.keepNote || !vault || !on) return
    let live = true
    let busy = false
    let home: string | null = null
    const run = async () => {
      if (busy || !store.platform.settings.get(AUTO_KEEP, true)) return
      if (!vault.allNotes().some((n) => n.path.startsWith(`${NOTES_FOLDER}/`))) return
      busy = true
      try {
        const state = await bridge.notes?.()
        if (!state || !live) return
        const keep = keptOnTheirOwn(state.proposals)
        const ok = new Set(keep.map((p) => p.id))
        if (keep.length) home ??= (await bridge.status()).home
        for (const p of keep) {
          if (!live) return
          try {
            if ((await keepLine(store, bridge, p, home ?? '', vault)) === 'changed') break
          } catch {
            // Gone or changed since the list was read: the next run sees it as it is now
          }
        }
        const seen = store.platform.settings.get<Record<string, number>>(HELD, {})
        const now = Date.now()
        const next: Record<string, number> = {}
        for (const p of state.proposals) {
          if (ok.has(p.id) || !live) continue
          const at = seen[p.id] ?? now
          if (now - at <= HELD_FOR) next[p.id] = at
          else await bridge.dropNote?.(p.id).catch(() => {})
        }
        // One missing from this read (not offered right now) keeps its clock for a while
        for (const [id, at] of Object.entries(seen)) if (!(id in next) && now - at <= 4 * HELD_FOR) next[id] = at
        if (live) store.platform.settings.set(HELD, next)
      } finally {
        busy = false
      }
    }
    const soon = () => void run().catch(() => {})
    const first = setTimeout(soon, 3000)
    const every = setInterval(soon, AUTO_EVERY)
    return () => {
      live = false
      clearTimeout(first)
      clearInterval(every)
    }
  }, [bridge, vault, on, store])
}
