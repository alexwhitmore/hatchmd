// K from the page, not only from a focused player, the way video sites do it.
// With no text field holding the caret, K plays or pauses the video under the
// pointer, else the one played last, else the first one on screen. With a caret
// in a note or a field, K types a k.

interface PagePlayer {
  box: HTMLElement
  toggle(): void
}
const pagePlayers = new Set<PagePlayer>()
let hovered: PagePlayer | null = null
let lastPlayed: PagePlayer | null = null
const listening = new WeakSet<Document>()

/** Where a typed k belongs to the text, not to a video */
function typingIn(el: Element | null): boolean {
  if (!el) return false
  if (el instanceof HTMLElement && el.isContentEditable) return true
  return !!el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"], [role="combobox"], [role="searchbox"]')
}

function onScreen(box: HTMLElement): boolean {
  const r = box.getBoundingClientRect()
  const win = box.ownerDocument.defaultView ?? window
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < win.innerHeight && r.right > 0 && r.left < win.innerWidth
}

/** The video K should play or pause, or null when there isn't one */
function pageVideo(doc: Document): PagePlayer | null {
  const here = (p: PagePlayer | null): p is PagePlayer => !!p && p.box.isConnected && p.box.ownerDocument === doc
  if (here(hovered)) return hovered
  if (here(lastPlayed) && onScreen(lastPlayed.box)) return lastPlayed
  for (const p of pagePlayers) if (here(p) && onScreen(p.box)) return p
  return null
}

function listen(doc: Document) {
  if (listening.has(doc)) return
  listening.add(doc)
  doc.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey || (e.key !== 'k' && e.key !== 'K')) return
    const target = e.target instanceof Element ? e.target : null
    // A focused player handles its own keys
    if (target?.closest('.hb-video-ready') || typingIn(target) || typingIn(doc.activeElement)) return
    const p = pageVideo(doc)
    if (!p) return
    e.preventDefault()
    p.toggle()
  })
}

/** Let K reach this player from the page. `played` marks it as the one played last; `remove` when it goes */
export function pageKeys(box: HTMLElement, toggle: () => void): { played(): void; remove(): void } {
  const entry: PagePlayer = { box, toggle }
  pagePlayers.add(entry)
  box.addEventListener('pointerenter', () => (hovered = entry))
  box.addEventListener('pointerleave', () => {
    if (hovered === entry) hovered = null
  })
  listen(box.ownerDocument)
  return {
    played: () => (lastPlayed = entry),
    remove() {
      pagePlayers.delete(entry)
      if (hovered === entry) hovered = null
      if (lastPlayed === entry) lastPlayed = null
    },
  }
}
