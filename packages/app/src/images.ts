import { type CardRaster, IMAGE_WIDTHS, type ImageSizer } from '@hatch/publish'

/**
 * Smaller copies of images for published sites, made with the browser's own
 * decoder and canvas: no server work and no image library. WebP at a few
 * widths; anything the browser can't decode or encode is published as is.
 */
export const browserImageSizer: ImageSizer = async (data, type) => {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') return null
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(new Blob([data as Uint8Array<ArrayBuffer>], { type }))
  } catch {
    return null
  }
  try {
    const { width, height } = bitmap
    const variants = []
    for (const w of IMAGE_WIDTHS.filter((x) => x < width)) {
      const h = Math.round((height * w) / width)
      const canvas = new OffscreenCanvas(w, h)
      const ctx = canvas.getContext('2d')
      if (!ctx) break
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(bitmap, 0, 0, w, h)
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 })
      // Some browsers quietly hand back PNG for WebP: then copies would be bigger, not smaller
      if (blob.type !== 'image/webp') return { width, height, variants: [] }
      variants.push({ width: w, type: 'image/webp', data: new Uint8Array(await blob.arrayBuffer()) })
    }
    return { width, height, variants }
  } finally {
    bitmap.close()
  }
}

/**
 * Link-preview cards for published posts: the card's SVG drawn onto a canvas and
 * saved as PNG, since link previews don't take SVG. Null where there's no canvas
 */
const drawn = new Map<string, Uint8Array>()
export const browserCardRaster: CardRaster = async (svg, width, height) => {
  if (typeof Image !== 'function' || typeof OffscreenCanvas !== 'function') return null
  // The same card drawn before in this session: publishing again doesn't redraw every post
  const known = drawn.get(svg)
  if (known) return known
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const img = new Image(width, height)
    img.src = url
    await img.decode()
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, width, height)
    const blob = await canvas.convertToBlob({ type: 'image/png' })
    const png = new Uint8Array(await blob.arrayBuffer())
    if (drawn.size > 500) drawn.clear()
    drawn.set(svg, png)
    return png
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}
