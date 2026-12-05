import { useEffect, useMemo, useState } from 'react'
import { useListbox } from '../listbox.ts'
import { useResetOn } from '../hooks.ts'
import { useAppState, useStore } from '../store.ts'
import { listTemplates, readTemplateSettings } from '../templates.ts'
import { Icon } from './Icon.tsx'
import { Dialog } from './ui.tsx'

/** Pick a template: to start a new note, or to insert into the open one */
export function TemplatePicker() {
  const store = useStore()
  const mode = useAppState((s) => s.templatePicker)
  const vault = useAppState((s) => s.vault)
  const indexVersion = useAppState((s) => s.indexVersion)
  const [folder, setFolder] = useState<string | null>(null)
  const [query, setQuery] = useState('')

  // Each time it opens: an empty search, and the folder read fresh
  useResetOn(mode, () => {
    setFolder(null)
    setQuery('')
  })
  useEffect(() => {
    if (!mode || !vault) return
    void readTemplateSettings(vault).then((s) => setFolder(s.folder))
  }, [mode, vault])

  const all = useMemo(() => (vault && folder ? listTemplates(vault, folder) : []), [vault, folder, indexVersion])
  const shown = all.filter((p) => p.toLowerCase().includes(query.toLowerCase()))
  const close = () => store.set({ templatePicker: null })
  const pick = (path: string) => {
    close()
    void (mode === 'new' ? store.newNoteFromTemplate(path) : store.insertTemplate(path))
  }
  const lb = useListbox(shown, { onPick: (p) => pick(p), resetOn: query })
  const name = (p: string) => p.slice((folder?.length ?? 0) + 1).replace(/\.md$/, '')

  return (
    <Dialog open={!!mode} onClose={close} title={mode === 'new' ? 'New note from template' : 'Insert template'} className="h-tpl">
      {folder !== null && !all.length ? (
        <div className="h-tpl-empty">
          <p>
            Notes in your <strong>{folder}</strong> folder are templates. Use <code>{'{{title}}'}</code>, <code>{'{{date}}'}</code> and <code>{'{{time}}'}</code> in them.
          </p>
          <div className="h-confirm-actions">
            <button
              type="button"
              className="h-btn"
              onClick={() => {
                close()
                store.set({ galleryOpen: true })
              }}
            >
              Browse gallery
            </button>
            <button
              type="button"
              className="h-btn primary"
              onClick={() =>
                void store.createTemplatesFolder().then((p) => {
                  close()
                  if (p) store.open(p)
                })
              }
            >
              Make an example template
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="h-tpl-search">
            <Icon name="search" size={15} />
            <input
              autoFocus
              data-autofocus
              value={query}
              placeholder="Find a template"
              aria-label="Find a template"
              {...lb.inputProps}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={lb.onKeyDown}
            />
          </div>
          <ul {...lb.listProps} aria-label="Templates" className="h-tpl-list">
            {shown.map((p, i) => (
              <li key={p} {...lb.optionProps(i)} className="h-tpl-item">
                <Icon name="file" size={15} />
                <span>{name(p)}</span>
              </li>
            ))}
          </ul>
          {folder !== null && !shown.length && (
            <p className="h-tpl-none" role="status">
              No template matches
            </p>
          )}
          <p className="h-tpl-foot">
            From <strong>{folder}</strong>. Change the folder in Settings, Editor.{' '}
            <button
              type="button"
              className="h-linkbtn"
              onClick={() => {
                close()
                store.set({ galleryOpen: true })
              }}
            >
              Browse the gallery
            </button>
          </p>
        </>
      )}
    </Dialog>
  )
}
