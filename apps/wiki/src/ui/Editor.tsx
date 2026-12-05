import { lazy, Suspense, useState } from 'react'
import type { LiveView } from '@hatch/live'
import type { EditorComments } from './NoteEditor.tsx'

type Editors = typeof import('./editors.ts')
// Once fetched it's used directly: a lazy component that has never drawn suspends on its first draw even
// when its code is already here, and React then holds the page back up to 300 ms before showing it
let loaded: Editors | null = null
const load = () => import('./editors.ts').then((m) => (loaded = m))
const LazyNote = lazy(() => load().then((m) => ({ default: m.NoteEditor })))

/** The editor loads after the first screen, fetched in idle time right after, so opening a page doesn't wait */
export function preloadEditor() {
  const go = () => void load()
  if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 2000 })
  else setTimeout(go, 300)
}

export function Editor(props: { path: string; placeholder: string; readOnly?: boolean; comments?: EditorComments; onLive?(view: LiveView | null): void }) {
  // Chosen once per editor: switching from the lazy one to the loaded one on a later draw would start the editor over
  const [NoteEditor] = useState(() => loaded?.NoteEditor ?? LazyNote)
  return (
    <Suspense fallback={<div className="t-editor" aria-busy="true" />}>
      <NoteEditor key={props.path} {...props} />
    </Suspense>
  )
}
