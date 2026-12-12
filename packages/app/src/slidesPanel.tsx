import { isDeck } from '@hatch/publish'
import type { HatchPlugin } from '@hatch/plugin-api'
import { mountLater, slidesCode } from './deferred.ts'
import type { Store } from './store.ts'

/**
 * The Slides panel: every slide of the open note as a thumbnail, like the
 * strip beside a deck in PowerPoint or Keynote. A press goes to that slide in
 * the note, the slide the caret is in is marked, and Present starts there.
 */

/** Full id of the Slides panel, for `store.togglePanel` */
const SLIDES_PANEL = 'slides:slides'

/** Is the open note a deck (`slides: true`)? */
export const activeIsDeck = (store: Store) => {
  const p = store.state.activePath
  return !!p?.endsWith('.md') && isDeck(store.state.vault?.get(p)?.frontmatter ?? {})
}

/** Make a note a deck: set `slides: true`, and show its slides beside it */
export async function makeDeck(store: Store, path: string) {
  if (!(await store.noteProps.setNoteProperty(path, 'slides', true))) return
  // The panel shows for decks only: open it once the note reads as one
  await new Promise<void>((resolve) => {
    const done = () => {
      off()
      clearTimeout(timer)
      resolve()
    }
    const off = store.subscribe(() => activeIsDeck(store) && done())
    const timer = setTimeout(done, 3000)
    if (activeIsDeck(store)) done()
  })
  if (store.state.activePath === path && activeIsDeck(store) && store.state.panel !== SLIDES_PANEL) store.togglePanel(SLIDES_PANEL)
  store.notify('This note is a deck now. Each --- line starts a new slide.')
}

/** The Slides panel as a built-in plugin, so it can be turned off */
export function slidesPlugin(store: Store): HatchPlugin {
  return {
    manifest: {
      id: 'slides',
      name: 'Slides',
      version: '1.0.0',
      description: 'Shows the slides of the open note beside it, to jump between them and present.',
      permissions: ['vault:read', 'ui'],
      icon: 'presentation',
      builtin: true,
    },
    activate(ctx) {
      ctx.ui!.addPanel({
        id: 'slides',
        title: 'Slides',
        icon: 'presentation',
        // Only for a deck: other notes turn into one from the note menu or the palette
        when: () => activeIsDeck(store),
        render: (el) => mountLater(el, slidesCode, (m) => <m.SlidesPanel store={store} />),
      })
    },
  }
}
