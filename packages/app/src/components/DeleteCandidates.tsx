import { deleteCandidates } from '../careers.ts'
import { useAppState, useStore } from '../store.ts'
import { Confirm } from './ui.tsx'

/**
 * Asks before candidates are deleted for good, from a note, a board card or
 * the retention callout. Nothing about them is kept in Hatch afterwards.
 */
export default function DeleteCandidates() {
  const store = useStore()
  const paths = useAppState((s) => s.deleteCandidates)
  const vault = useAppState((s) => s.vault)
  const notes = (paths ?? []).map((p) => vault?.get(p)).filter((n) => !!n)
  const n = notes.length
  const one = n === 1 ? notes[0] : null
  const names =
    notes
      .slice(0, 5)
      .map((x) => x.title)
      .join(', ') + (n > 5 ? ` and ${n - 5} more` : '')
  return (
    <Confirm
      open={n > 0}
      title={one ? `Delete ${one.title} for good?` : `Delete ${n} candidates for good?`}
      body={`${one ? 'Their note goes' : `${names}. Their notes go`} from this vault with resumes, saved versions and comments. Other devices delete them when they sync. Git backups and copies outside Hatch aren’t touched. You can’t undo this.`}
      action={one ? 'Delete candidate' : `Delete ${n} candidates`}
      onResult={(ok) => {
        store.set({ deleteCandidates: null })
        if (!ok) return
        void deleteCandidates(
          store,
          notes.map((x) => x.path),
        ).catch((e: unknown) => store.notify(e instanceof Error ? e.message : String(e), 'error'))
      }}
    />
  )
}
