import { hatchLight, themeToCss } from '@hatch/theme'
import type { PptxPicture } from './pptx.ts'

/**
 * Draw a piece of a slide (a diagram, a chart from a collection, math) as a
 * PNG, for files that can't hold it as it is. It's laid out off screen on a
 * light slide, so it looks the way it does when presenting in the light
 * theme. Returns null when the browser won't draw it.
 */

/** Styles an SVG takes from the page, written onto each of its elements so it draws on its own */
const SVG_STYLES = [
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-dasharray',
  'stroke-linecap',
  'stroke-linejoin',
  'opacity',
  'font-family',
  'font-size',
  'font-weight',
  'text-anchor',
  'dominant-baseline',
  'color',
  'visibility',
  'display',
]

/** The light theme on the slide, and the chart palette made from it */
function lightVars(): string {
  const vars = Object.entries(themeToCss(hatchLight)).map(([k, v]) => `${k}:${v}`)
  return `${vars.join(';')};--hb-c1:#4a4a4a;background:#fff;color:#171717`
}

function load(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('unreadable drawing'))
    img.src = url
  })
}

async function rasterize(svg: string, width: number, height: number): Promise<PptxPicture | null> {
  const scale = 2
  const img = await load(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  // Safari won't read back a drawing of HTML (math): that throws here, and the caller keeps the source
  return { data: canvas.toDataURL('image/png'), width, height }
}

/** Draw the first thing in `html` that is a picture of its own (an SVG), or all of it when it has none */
export async function drawHtml(html: string): Promise<PptxPicture | null> {
  if (typeof document === 'undefined') return null
  const slide = document.createElement('div')
  slide.className = 'hs-slide hs-content'
  slide.setAttribute('aria-hidden', 'true')
  slide.style.cssText = `position:fixed;left:-20000px;top:0;width:1280px;${lightVars()}`
  const body = document.createElement('div')
  body.className = 'hs-body'
  body.style.position = 'static'
  // HTML from the publishing renderer, which sanitizes everything a note can hold
  body.innerHTML = html
  slide.append(body)
  document.body.append(slide)
  try {
    const svg = body.querySelector('svg')
    if (svg) {
      const box = svg.getBoundingClientRect()
      const copy = svg.cloneNode(true) as SVGSVGElement
      const from = [svg, ...svg.querySelectorAll('*')]
      const to = [copy, ...copy.querySelectorAll('*')]
      from.forEach((el, i) => {
        const cs = getComputedStyle(el)
        const target = to[i] as SVGElement
        target.removeAttribute('class')
        for (const p of SVG_STYLES) {
          const v = cs.getPropertyValue(p)
          if (v) target.style.setProperty(p, v)
        }
      })
      copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
      copy.setAttribute('width', String(box.width))
      copy.setAttribute('height', String(box.height))
      copy.style.background = '#fff'
      return await rasterize(new XMLSerializer().serializeToString(copy), box.width, box.height)
    }
    // Math and the like: the HTML itself, inside an SVG
    const first = body.firstElementChild as HTMLElement | null
    if (!first) return null
    const box = first.getBoundingClientRect()
    const width = Math.ceil(box.width)
    const height = Math.ceil(box.height)
    const xhtml = new XMLSerializer().serializeToString(first)
    const cs = getComputedStyle(first)
    const doc = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" style="font-size:${cs.fontSize};font-family:${cs.fontFamily.replace(/"/g, "'")};color:#171717;background:#fff;text-align:center">${xhtml}</div></foreignObject></svg>`
    return await rasterize(doc, width, height)
  } catch {
    return null
  } finally {
    slide.remove()
  }
}
