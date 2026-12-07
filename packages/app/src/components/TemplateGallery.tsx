import { useId, useState } from 'react'
import { addsList, addsSummary, GALLERY, type GalleryCategory, type GalleryItem, galleryFeature } from '../gallery.ts'
import { useAppState, useStore } from '../store.ts'
import { Icon } from './Icon.tsx'
import { Dialog, Segmented } from './ui.tsx'

const CATEGORIES: ('All' | GalleryCategory)[] = ['All', 'Setups', 'Work', 'Personal', 'Planning', 'Writing']

/** Ready-made templates and collections, copied into the vault as plain files */
export function TemplateGallery() {
  const store = useStore()
  const open = useAppState((s) => s.galleryOpen)
  const [cat, setCat] = useState<(typeof CATEGORIES)[number]>('All')
  // Opened on a category (the start screen opens it on Setups): show that one each time it opens
  const [openedOn, setOpenedOn] = useState(open)
  if (open !== openedOn) {
    setOpenedOn(open)
    setCat(typeof open === 'string' ? open : 'All')
  }
  const [picked, setPicked] = useState<GalleryItem | null>(null)
  const [busy, setBusy] = useState(false)
  const listId = useId()
  const close = () => {
    store.set({ galleryOpen: false })
    setPicked(null)
  }
  const features = useAppState((s) => s.features)
  const shown = GALLERY.filter((g) => (cat === 'All' || g.category === cat) && ((f) => !f || features[f])(galleryFeature(g)))
  const add = async (item: GalleryItem) => {
    setBusy(true)
    try {
      await store.addFromGallery(item)
      close()
    } catch (e) {
      store.notify(`Couldn't add ${item.title}: ${(e as Error).message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={!!open} onClose={close} title="Template gallery" className="h-gallery" closeButton>
      <p className="h-gallery-lede">Pick one to copy it into your vault. It's yours to change: nothing stays linked to the gallery.</p>
      <div className="h-gallery-cats">
        <Segmented<(typeof CATEGORIES)[number]> label="Category" value={cat} options={CATEGORIES.map((c) => ({ value: c, label: c }))} onChange={setCat} />
      </div>
      <div className="h-gallery-body">
        <ul className="h-gallery-grid" id={listId} aria-label="Templates">
          {shown.map((g) => (
            <li key={g.id}>
              <button type="button" className="h-gallery-card" aria-pressed={picked?.id === g.id} onClick={() => setPicked(g)} onDoubleClick={() => void add(g)}>
                <span className="h-gallery-title">{g.title}</span>
                <span className="h-gallery-desc">{g.description}</span>
                <span className="h-gallery-kind">{g.kind}</span>
              </button>
            </li>
          ))}
        </ul>
        {picked && (
          <aside className="h-gallery-detail" aria-label={picked.title}>
            <h3>{picked.title}</h3>
            <p className="h-gallery-detail-desc">{picked.description}</p>
            <p className="h-gallery-adds">{addsSummary(picked)}</p>
            <p className="h-gallery-files-h">Adds</p>
            <ul className="h-gallery-files">
              {addsList(picked).map((a) => (
                <li key={a.label}>
                  <Icon name={a.icon} size={14} />
                  <span>{a.label}</span>
                </li>
              ))}
            </ul>
            <button type="button" className="h-btn primary" aria-disabled={busy} onClick={() => !busy && void add(picked)}>
              <Icon name="plus" size={14} /> Add to vault
            </button>
          </aside>
        )}
      </div>
    </Dialog>
  )
}
