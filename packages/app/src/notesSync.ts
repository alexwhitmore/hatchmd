import { NOTES_FOLDER, readNote, type SessionsBridge } from '@hatch/sessions'
import { useEffect } from 'react'
import { useAppState } from './store.ts'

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
