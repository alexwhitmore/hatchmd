import { imageSize, stripLocation } from '@hatch/media'
import { inlineHead } from './inlineHead.ts'
import type { Page } from './templates.ts'

/**
 * The last step of a build: name static files by their content and add
 * image sizes.
 *
 * - Assets, the style sheet and scripts get their content hash in the name
 *   (site.css becomes site.3f2a9c1e0b.css). A hashed name never changes
 *   meaning, so browsers and a CDN can keep it for a year, and a new publish
 *   is picked up because its pages point at new names.
 * - Raster images lose their GPS position (photos leave the device here), get
 *   smaller WebP copies (when the caller can make them, see `ImageSizer`)
 *   and every <img> gets srcset, sizes, width and height, so phones download
 *   a phone-sized image and pages don't jump as images load. Without copies
 *   the size still comes from the file's header.
 *
 * - With `firstPaint`, pages then carry their style sheet and more (inlineHead.ts).
 *
 * Files the server or scripts read by name (search.json, jobs.json and the
 * like) keep their names.
 */

export interface ImageVariant {
  width: number
  data: Uint8Array
  type: string
}
export interface SizedImage {
  width: number
  height: number
  variants: ImageVariant[]
}
/** Reads an image's size and makes smaller copies. The app does this with the browser's canvas. */
export type ImageSizer = (data: Uint8Array, type: string) => Promise<SizedImage | null>

/** Widths worth having for a page that is at most 720px wide, on screens up to 2x */
export const IMAGE_WIDTHS = [480, 960, 1440]

const RASTER = /\.(png|jpe?g|webp)$/i
/** Images whose location data is stripped before publishing, including ones that aren't resized */
const PHOTO = /\.(png|jpe?g|webp|avif|heic)$/i
const RENAME = /^(assets\/.+|[^/]+\.(css|js))$/
const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }

export async function hash10(data: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>))
  return [...d.slice(0, 5)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const withHash = (path: string, h: string, suffix = '') => {
  const dot = path.lastIndexOf('.')
  return `${path.slice(0, dot)}${suffix}.${h}${path.slice(dot)}`
}

/** A root stylesheet's url("…") to a renamed file, in its new name */
function cssUrls(raw: Uint8Array, renamed: Map<string, string>): Uint8Array {
  const css = new TextDecoder().decode(raw)
  if (!css.includes('url("assets/')) return raw
  return new TextEncoder().encode(css.replace(/url\("(assets\/[^"]+)"\)/g, (m, u: string) => (renamed.has(u) ? `url("${renamed.get(u)}")` : m)))
}

export async function fingerprint(files: Map<string, Uint8Array>, pages: Page[], sizer?: ImageSizer, siteUrl?: string, firstPaint?: { deferMode: boolean }): Promise<{ renamed: Map<string, string> }> {
  const renamed = new Map<string, string>()
  const images = new Map<string, { width: number; height: number; srcset: string; largest: string }>()

  // Stylesheets last: a url("assets/…") in one (a font file) takes the file's hashed name before the stylesheet gets its own
  const cssLast = [...files].sort(([a], [b]) => Number(a.endsWith('.css')) - Number(b.endsWith('.css')))
  for (const [path, raw] of cssLast) {
    if (!RENAME.test(path)) continue
    const raster = RASTER.test(path)
    const data = PHOTO.test(path) ? stripLocation(raw).data : path.endsWith('.css') && !path.includes('/') ? cssUrls(raw, renamed) : raw
    const target = withHash(path, await hash10(data))
    files.delete(path)
    files.set(target, data)
    renamed.set(path, target)

    if (!raster) continue
    const sized = sizer ? await sizer(data, TYPES[path.split('.').pop()!.toLowerCase()]!).catch(() => null) : null
    if (!sized) {
      const size = imageSize(data)
      if (size) images.set(target, { ...size, srcset: `${target} ${size.width}w`, largest: target })
      continue
    }
    const parts: string[] = []
    let largest = target
    let largestWidth = 0
    for (const v of sized.variants.filter((x) => x.width < sized.width).sort((a, b) => a.width - b.width)) {
      const name = withHash(path.replace(/\.[a-z]+$/i, '.webp'), await hash10(v.data), `-${v.width}`)
      files.set(name, v.data)
      parts.push(`${name} ${v.width}w`)
      largest = name
      largestWidth = v.width
    }
    // The original stays the biggest choice in srcset, but the plain src (for
    // anything that ignores srcset) is the largest copy, not a full-size photo
    if (sized.width > largestWidth) parts.push(`${target} ${sized.width}w`)
    images.set(target, { width: sized.width, height: sized.height, srcset: parts.join(', '), largest })
  }

  // Only whole attribute values change: a relative path to the file (../../site.css), or the
  // site's own address plus the path. Text, external links and other attributes stay as written.
  const own = siteUrl ? siteUrl.replace(/\/?$/, '/') : null
  const swap = (url: string) => {
    const m = /^((?:\.\.\/)*)(.*)$/.exec(url)!
    if (renamed.has(m[2]!)) return m[1] + renamed.get(m[2]!)!
    if (own && url.startsWith(own) && renamed.has(url.slice(own.length))) return own + renamed.get(url.slice(own.length))!
    return url
  }
  const rewrite = (html: string) =>
    html
      .replace(/(\s(?:src|href|content)=")([^"]*)"/g, (_m, attr: string, url: string) => `${attr}${swap(url)}"`)
      .replace(/<img\b([^>]*?)\ssrc="([^"]*)"([^>]*)>/g, (tag, before: string, src: string, after: string) => {
        const m = /^((?:\.\.\/)*)(.*)$/.exec(src)!
        const img = images.get(m[2]!)
        if (!img || /\ssrcset=/.test(tag)) return tag
        const prefix = m[1]!
        const attrs = `${before} ${after}`
        const setW = /\swidth="(\d+)"/.exec(attrs)
        // A width written in the note wins; the height follows it
        const width = setW ? Number(setW[1]) : img.width
        const height = Math.round((img.height * width) / img.width)
        const srcset = img.srcset
          .split(', ')
          .map((x) => prefix + x)
          .join(', ')
        const rest = `${before}${after}`.replace(/\s(width|height)="\d+"/g, '')
        // A picture written wider than the page's column (a landing's hero) asks for copies that fill that width
        const sizes = setW && width > 720 ? `(max-width: ${width + 40}px) 100vw, ${width}px` : '(max-width: 760px) 100vw, 720px'
        return `<img${rest} src="${prefix}${img.largest}" srcset="${srcset}" sizes="${sizes}" width="${width}" height="${height}" decoding="async">`
      })

  const dec = new TextDecoder()
  const enc = new TextEncoder()
  for (const [path, data] of files) if (path.endsWith('.html') && !path.startsWith('frames/')) files.set(path, enc.encode(rewrite(dec.decode(data))))
  for (const p of pages) {
    p.html = rewrite(p.html)
    if (p.cover && renamed.has(p.cover)) p.cover = renamed.get(p.cover)!
  }
  // With the final names known, pages can carry what their first paint needs (BuildOptions.firstPaint)
  if (firstPaint) inlineHead(files, firstPaint)
  return { renamed }
}
