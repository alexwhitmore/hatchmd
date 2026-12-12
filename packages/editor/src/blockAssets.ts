import type { EditorOptions } from './extension.ts'

/** Picture URLs that come later (the host reads the file first): drawn with a stand-in, filled in once known */
const LATER = '#hb-asset:'
export function assetFor(options: EditorOptions) {
  return (src: string): string | null => {
    // Found the way [[links]] are, so a name or a path both work
    const got = options.resolveAsset?.(src, 'wikilink') ?? null
    return typeof got === 'string' || got === null ? got : LATER + encodeURIComponent(src)
  }
}
export function fillLater(out: HTMLElement, options: EditorOptions) {
  out.querySelectorAll<HTMLImageElement>(`img[src^="${LATER}"]`).forEach((img) => {
    const src = decodeURIComponent(img.getAttribute('src')!.slice(LATER.length))
    img.removeAttribute('src')
    // Seen before: it takes its own size now, so nothing moves when it arrives
    const known = options.imageSizes?.get(src, 'wikilink')
    if (known) {
      img.width = known.width
      img.height = known.height
    }
    void Promise.resolve(options.resolveAsset?.(src, 'wikilink')).then((url) => {
      if (url) img.src = url
    })
  })
}
