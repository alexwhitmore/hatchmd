import { useEffect, useId, useRef, useState } from 'react'
import { isImeKey } from '@hatch/ui-dom'
import { type EditorPrefs, useAppState, useStore } from '../../store.ts'
import { readTemplateSettings, writeTemplateFolder } from '../../templates.ts'
import { Range, Segmented, Switch } from '../ui.tsx'
import { Row } from './Row.tsx'

// -- Editor ---------------------------------------------------------------------------------

export function EditorSettings() {
  const store = useStore()
  const prefs = useAppState((s) => s.prefs)
  const sizeId = useId()
  const set = (p: Partial<EditorPrefs>) => store.setPrefs(p)
  return (
    <>
      <Row
        label="Text size"
        description={`${prefs.fontSize}px. Applies to note text only.`}
        htmlFor={sizeId}
        control={<Range id={sizeId} min={14} max={20} value={prefs.fontSize} onChange={(v) => set({ fontSize: v })} />}
      />
      <Row
        label="Line width"
        description="How wide the text column can get."
        control={
          <Segmented
            label="Line width"
            value={prefs.width}
            options={[
              { value: 'narrow', label: 'Narrow' },
              { value: 'default', label: 'Default' },
              { value: 'wide', label: 'Wide' },
              { value: 'full', label: 'Full' },
            ]}
            onChange={(width) => set({ width })}
          />
        }
      />
      <Row
        label="Font"
        description="Theme uses whatever the current theme picks."
        control={
          <Segmented
            label="Font"
            value={prefs.font}
            options={[
              { value: 'theme', label: 'Theme' },
              { value: 'sans', label: 'Sans' },
              { value: 'serif', label: 'Serif' },
              { value: 'mono', label: 'Mono' },
            ]}
            onChange={(font) => set({ font })}
          />
        }
      />
      <Row label="Spellcheck" description="Underline misspelled words." control={<Switch label="Spellcheck" checked={prefs.spellcheck} onChange={(spellcheck) => set({ spellcheck })} />} />
      {/* The phone app has no status bar: what it shows is under the note's menu there */}
      {store.platform.kind !== 'mobile' && (
        <Row
          label="Status bar"
          description="Word count, backlinks and sync state at the bottom."
          control={<Switch label="Status bar" checked={prefs.statusBar} onChange={(statusBar) => set({ statusBar })} />}
        />
      )}
      <Row
        label="Recent notes"
        description="The notes you opened last, at the top of the sidebar."
        control={<Switch label="Recent notes" checked={prefs.recents} onChange={(recents) => set({ recents })} />}
      />
      <TemplateFolderRow />
    </>
  )
}

function TemplateFolderRow() {
  const store = useStore()
  const vault = useAppState((s) => s.vault)
  const id = useId()
  const [folder, setFolder] = useState<string | null>(null)
  const saved = useRef<string | null>(null)
  useEffect(() => {
    if (vault)
      void readTemplateSettings(vault).then((s) => {
        saved.current = s.folder
        setFolder(s.folder)
      })
  }, [vault])
  if (!vault || folder === null) return null
  const save = (value: string) => {
    const clean = value.trim().replace(/^\/+|\/+$/g, '')
    // Only write when it changed: never touch Obsidian's file for nothing
    if (!clean || clean === saved.current) return
    saved.current = clean
    writeTemplateFolder(vault, clean).catch((e: Error) => store.notify(e.message, 'warning'))
  }
  return (
    <Row
      label="Templates folder"
      description="Notes in this folder show up in New note from template and /template. Shared with Obsidian."
      htmlFor={id}
      control={
        <input
          id={id}
          className="h-input"
          value={folder}
          spellCheck={false}
          onChange={(e) => setFolder(e.target.value)}
          onBlur={(e) => save(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !isImeKey(e) && save(e.currentTarget.value)}
        />
      }
    />
  )
}
