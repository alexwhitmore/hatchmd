import { useEffect, useId, useRef, useState } from 'react'
import { SITE_KITS, type SiteKit, startSite } from '../siteKits.ts'
import { sidebarCards } from '../guides.ts'
import { useAppState, useStore } from '../store.ts'
import { Button, Dialog } from './ui.tsx'

/** What a site kit's title field starts with */
const defaultTitle = (kit: SiteKit, name: string | undefined) => {
  const first = name?.trim().split(/\s+/)[0]
  if (kit.id === 'docs') return 'Docs'
  if (kit.id === 'portfolio') return name?.trim() || 'Portfolio'
  return first ? `${first}’s ${kit.title.toLowerCase()}` : `My ${kit.title.toLowerCase()}`
}

/**
 * The first time a vault is made: what are you making? Notes keeps the
 * welcome note open. A site kit adds a few example notes in a new folder,
 * opens its home page and points at Publish. Nothing that's there is touched.
 */
export function Welcome() {
  const store = useStore()
  const open = useAppState((s) => s.welcome)
  const vault = useAppState((s) => s.vault)
  const user = useAppState((s) => s.account.user)
  const [kit, setKit] = useState<SiteKit | null>(null)
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const titleId = useId()
  const field = useRef<HTMLInputElement>(null)
  const grid = useRef<HTMLUListElement>(null)
  // The dialog stays open between its two steps: move focus to the step on screen, and back to the kit picked
  const shown = useRef<SiteKit | null>(null)
  useEffect(() => {
    if (kit) field.current?.select()
    else if (shown.current) grid.current?.querySelector<HTMLElement>(`[data-kit="${shown.current.id}"]`)?.focus()
    shown.current = kit
  }, [kit])

  const close = () => {
    // The sidebar's first-steps guide follows how they started
    sidebarCards(store).begin(kit?.id ?? 'notes')
    setKit(null)
    store.dismissWelcome()
  }
  // Publishing is turned off (Settings, Features): the only way to start is notes, so there's nothing to ask
  const publish = useAppState((s) => s.features.publish)
  // Setups are made of collections, so they're offered only while collections are on
  const collections = useAppState((s) => s.features.collections)
  useEffect(() => {
    if (!open || publish) return
    sidebarCards(store).begin('notes')
    store.dismissWelcome()
  }, [open, publish, store])
  const pick = (k: SiteKit) => {
    setKit(k)
    setTitle(defaultTitle(k, user?.name))
  }
  const create = async () => {
    if (!vault || !kit || busy) return
    setBusy(true)
    try {
      const config = await startSite(vault, kit, {
        title: title.trim() || defaultTitle(kit, user?.name),
        examples: true,
      })
      close()
      if (config.home) store.open(config.home)
      // Its home note opens, and the sidebar card's next step is publishing, so no toast repeats it over the card
    } catch (e) {
      store.notify(`Couldn't start your ${kit.title.toLowerCase()}. ${e instanceof Error ? e.message : ''}`.trim(), 'error')
    } finally {
      setBusy(false)
    }
  }

  if (kit)
    return (
      <Dialog open={open} onClose={() => setKit(null)} title={`Name your ${kit.title.toLowerCase()}`} className="h-welcome">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void create()
          }}
        >
          <div className="h-dialog-body">
            <p>A few example notes go in a new {kit.folder} folder. Change them, then publish. Your other notes stay as they are.</p>
            <div className="h-field">
              <label htmlFor={titleId}>Title</label>
              <input ref={field} id={titleId} className="h-input" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
            </div>
          </div>
          <div className="h-dialog-actions">
            <Button onClick={() => setKit(null)}>Back</Button>
            <Button variant="primary" type="submit" loading={busy}>
              Create {kit.title.toLowerCase()}
            </Button>
          </div>
        </form>
      </Dialog>
    )

  return (
    <Dialog open={open && publish} onClose={close} title="What are you making?" className="h-welcome" closeButton>
      <p className="h-gallery-lede">Pick one to start. You can make a site from any folder later, in Publish.</p>
      <ul ref={grid} className="h-welcome-grid" aria-label="Ways to start">
        <li>
          <button type="button" className="h-gallery-card" data-kit="notes" onClick={close}>
            <span className="h-gallery-title">Notes</span>
            <span className="h-gallery-desc">Write and link notes in plain Markdown files. Start from the welcome note.</span>
          </button>
        </li>
        {collections && (
          <li>
            <button
              type="button"
              className="h-gallery-card"
              data-kit="setups"
              onClick={() => {
                close()
                store.set({ galleryOpen: 'Setups' })
              }}
            >
              <span className="h-gallery-title">A ready setup</span>
              <span className="h-gallery-desc">A second brain, a journal, goals with focus sessions and more, with example notes to change.</span>
            </button>
          </li>
        )}
        {SITE_KITS.map((k) => (
          <li key={k.id}>
            <button type="button" className="h-gallery-card" data-kit={k.id} onClick={() => pick(k)}>
              <span className="h-gallery-title">{k.title}</span>
              <span className="h-gallery-desc">{k.description}</span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
