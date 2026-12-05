import { type ComponentProps, lazy, Suspense, useState } from 'react'

type Editors = typeof import('./editors.ts')
// Once fetched they're used directly: a lazy component that has never drawn suspends on its first draw even
// when its code is already here, and React then holds the page back up to 300 ms before showing it
let loaded: Editors | null = null
const load = () => import('./editors.ts').then((m) => (loaded = m))
const LazyNote = lazy(() => load().then((m) => ({ default: m.NoteEditor })))
const LazyChat = lazy(() => load().then((m) => ({ default: m.ChatBox })))

/**
 * The editor loads after the first screen (boards don't need it), and is
 * fetched in idle time right after, so opening a task or a channel doesn't wait.
 */
export function preloadEditor() {
  const go = () => void load()
  if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 2000 })
  else setTimeout(go, 300)
}

export function Editor(props: { path: string; placeholder: string }) {
  // Chosen once per editor: switching from the lazy one to the loaded one on a later draw would start the editor over
  const [NoteEditor] = useState(() => loaded?.NoteEditor ?? LazyNote)
  // Its place is held while it loads, so nothing below it moves
  return (
    <Suspense fallback={<div className="t-editor" aria-busy="true" />}>
      {/* One editor per note: another note never starts from this one's text or save state */}
      <NoteEditor key={props.path} {...props} />
    </Suspense>
  )
}

/** The message box: Hatch's editor with the / menu, [[links]] and @ people (ChatBox.tsx) */
export function Composer(props: ComponentProps<Editors['ChatBox']>) {
  const [ChatBox] = useState(() => loaded?.ChatBox ?? LazyChat)
  return (
    <Suspense
      fallback={
        <div className="t-composer" aria-busy="true">
          <div className="t-composer-box" />
          <div className="t-composer-foot" />
        </div>
      }
    >
      <ChatBox {...props} />
    </Suspense>
  )
}
