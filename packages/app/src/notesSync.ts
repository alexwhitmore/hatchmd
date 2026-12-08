import type { SessionsBridge } from '@hatch/sessions'
import { useEffect } from 'react'
import { useAppState, useStore } from './store.ts'

/** Device setting: keep notes without a press (on unless the person turns it off) */
export const AUTO_KEEP = 'sessions:notes:auto'
/** Device setting: when each held-back fact was first seen, so it clears itself after a week */
export const HELD = 'sessions:notes:held'
export const HELD_FOR = 7 * 86_400_000
/** How often Hatch looks for notes to keep on their own */
export const AUTO_EVERY = 2 * 60_000

/**
 * Sends the vault's "Agent notes" to the desktop shell whenever one changes,
 * so the recall hook hands agents the lines the person kept. Only once the
 * person has used Agent sessions, like everything else there.
 */
export function useNotesSync(bridge: SessionsBridge | undefined, on: boolean) {
  const vault = useAppState((s) => s.vault)
  useEffect(() => {
    if (!bridge?.syncNotes || !vault || !on) return
    let stop: (() => void) | null = null
    let gone = false
    void import('./notesWork.ts').then((m) => (stop = gone ? null : m.syncNotes(bridge, vault)))
    return () => {
      gone = true
      stop?.()
    }
  }, [bridge, vault, on])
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
    let stop: (() => void) | null = null
    let gone = false
    void import('./notesWork.ts').then((m) => (stop = gone ? null : m.autoKeep(store, bridge, vault)))
    return () => {
      gone = true
      stop?.()
    }
  }, [bridge, vault, on, store])
}
