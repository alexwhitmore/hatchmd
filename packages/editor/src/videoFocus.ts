// A video added to a note gets the keys, so K, Space and the arrows work on it
// right away, as its play button says.

/** Give a video's player the keys. A player still loading its file gets them once it's ready */
export function focusVideo(box: Node | null | undefined): void {
  if (!(box instanceof HTMLElement) || !box.classList.contains('h-video')) return
  const ready = () => box.classList.contains('hb-video-ready')
  if (ready()) return box.focus({ preventScroll: true })
  const watch = new MutationObserver(() => {
    if (!ready()) return
    watch.disconnect()
    // Unless they've gone on to something outside the note meanwhile
    const now = document.activeElement
    if (!now || now === document.body || now.contains(box)) box.focus({ preventScroll: true })
  })
  watch.observe(box, { attributes: true, attributeFilter: ['class'] })
}
