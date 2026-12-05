import { basename, stripExt } from '@hatch/vault'
import type { LinkCandidate } from '@hatch/editor'
import { HatchEditor } from '@hatch/editor/react'
import { useNoteText } from '@hatch/react'
import { go, useSession } from './state.ts'

/**
 * A note's text in the Hatch editor, saved under its properties as you type.
 * When someone else changes the note (sync, an agent), the editor takes the
 * new text unless you're mid-edit.
 */
export function NoteEditor({ path, placeholder }: { path: string; placeholder: string }) {
  const { team } = useSession()
  const vault = team.vault
  const { body, onChange, failed, conflict } = useNoteText(team.notes, path, { title: basename(stripExt(path)) })

  const candidates = (): LinkCandidate[] =>
    vault
      .allNotes()
      .filter((n) => n.path !== path && !team.isThreadFolder(n.path) && !n.path.startsWith('Chat/'))
      .map((n): LinkCandidate => ({ target: n.name, title: n.name, folder: n.folder, mtime: n.mtime }))
      // People on the team come first after @
      .concat(people().map((m) => ({ target: m, title: m, folder: '', person: true })))
  const people = () => team.info().members.filter((m) => m.toLowerCase() !== 'agent' && !vault.resolveLink(m, path))

  // Reserve the editor's place while the note is read, so nothing below it jumps
  if (body === null) return <div className="t-editor" aria-busy="true" />
  return (
    <>
      {conflict ? (
        <p className="t-save-failed" role="alert">
          Someone changed the same lines while you were typing. Yours is saved here, theirs is kept in {conflict}.
        </p>
      ) : null}
      {failed ? (
        <p className="t-save-failed" role="alert">
          Couldn't save the latest changes. Trying again.
        </p>
      ) : null}
      <HatchEditor
        key={path}
        className="t-editor"
        value={body}
        onChange={onChange}
        placeholder={placeholder}
        linkExists={(t) => vault.resolveLink(t, path) !== null || people().includes(t)}
        linkCandidates={candidates}
        onOpenLink={(t) => {
          const to = vault.resolveLink(t.split('#')[0]!, path)
          if (to) go({ kind: 'open', path: to })
        }}
        onCreateNote={(name) => void team.createDoc(null, name)}
      />
    </>
  )
}
