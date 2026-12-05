import { isMobile, savedPanel } from './store/state.ts'
import type { Store } from './store.ts'

/**
 * A window dragged narrower than the two-column layout: the sidebar and the side
 * panel would both lie over the note, so they close. Widened again, they come
 * back as they were left. What is kept on this device isn't touched.
 */
export function watchNarrow(store: Store): () => void {
  let narrow = isMobile()
  const check = () => {
    const now = isMobile()
    if (now === narrow) return
    narrow = now
    if (now) {
      // A panel being used (a message half written in the chat) stays
      const using = !!document.activeElement?.closest('.h-rightpanel')
      store.set({ sidebarOpen: false, ...(using ? {} : { panel: null }) })
      return
    }
    store.set({
      sidebarOpen: store.platform.settings.get('sidebarOpen', true),
      ...(store.state.panel ? {} : { panel: ((p) => (store.features.shows(p) ? p : null))(savedPanel((k, f) => store.platform.settings.get(k, f))) }),
    })
  }
  addEventListener('resize', check)
  return () => removeEventListener('resize', check)
}
