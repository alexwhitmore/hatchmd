import { useMemo, useState } from 'react'
import { moveDestinations } from '../fileMoves.ts'
import { useResetOn } from '../hooks.ts'
import { useListbox } from '../listbox.ts'
import { useAppState, useStore } from '../store.ts'
import { Icon } from './Icon.tsx'
import { Dialog } from './ui.tsx'

/**
 * Pick the folder a note or a folder moves to. `path` is what moves, or null
 * while the picker is closed. `onMoved` gets its new path.
 */
export function MovePicker({ path, onClose, onMoved }: { path: string | null; onClose(): void; onMoved?(to: string): void }) {
  const store = useStore()
  const vault = useAppState((s) => s.vault)
  const indexVersion = useAppState((s) => s.indexVersion)
  const [query, setQuery] = useState('')
  useResetOn(path, () => setQuery(''))

  // Everywhere it can go: not where it is, and for a folder not inside itself
  const all = useMemo(() => (vault && path ? moveDestinations(vault, path) : []), [vault, path, indexVersion])
  const q = query.trim().toLowerCase()
  const label = (folder: string) => folder || 'Top of the vault'
  const shown = all.filter((f) => label(f).toLowerCase().includes(q))
  const pick = (folder: string) => {
    const from = path
    onClose()
    if (from) void store.moveTo(from, folder).then((to) => to && onMoved?.(to))
  }
  const lb = useListbox(shown, { onPick: (f) => pick(f), resetOn: query })
  const name = path?.slice(path.lastIndexOf('/') + 1).replace(/\.(md|canvas|base)$/, '') ?? ''

  return (
    <Dialog open={!!path} onClose={onClose} title={`Move “${name}” to a folder`} className="h-tpl h-move">
      <div className="h-tpl-search">
        <Icon name="search" size={15} />
        <input autoFocus data-autofocus value={query} placeholder="Find a folder" aria-label="Find a folder" {...lb.inputProps} onChange={(e) => setQuery(e.target.value)} onKeyDown={lb.onKeyDown} />
      </div>
      <ul {...lb.listProps} aria-label="Folders" className="h-tpl-list">
        {shown.map((f, i) => (
          <li key={f || '/'} {...lb.optionProps(i)} className="h-tpl-item" data-folder={f}>
            <Icon name="folder" size={15} />
            <span className="h-move-name">{f ? f.slice(f.lastIndexOf('/') + 1) : label(f)}</span>
            {f.includes('/') && <span className="h-move-in">{f.slice(0, f.lastIndexOf('/'))}</span>}
          </li>
        ))}
      </ul>
      {!shown.length && <p className="h-tpl-none">{all.length ? 'No folder with that name' : 'There is no other folder to move it to'}</p>}
    </Dialog>
  )
}
