import { BLOCKS_CSS, customBlocksCss } from '@hatch/blocks'
import { HIGHLIGHT_CSS } from '@hatch/highlight'
import type { Block } from '@hatch/markdown'
import { fitSlide, SLIDES_CSS } from '@hatch/publish'
import { esc, type RenderHooks, renderBlocks } from '@hatch/text'
import { CONTROLS_CSS, hatchLight, themeToCss } from '@hatch/theme'
import type { PresentDeck } from '../present.ts'

/**
 * A note as a page to print. The note is drawn with the same renderer as
 * published sites, into a page of its own with print styles: always light,
 * with margins that suit A4 and Letter, and page breaks kept away from
 * headings, tables, code and pictures.
 */

const ASSET = 'hatch-asset://'

/**
 * Print styles. This is a page of its own, outside the app's themes, so it
 * sets its own token values (the light theme's) and may use plain colors.
 */
const PRINT_CSS = `
@page { margin: 18mm 18mm 20mm; }
:root {
  ${Object.entries(themeToCss(hatchLight))
    .map(([k, v]) => `${k}: ${v};`)
    .join(' ')}
  --h-font-ui: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --h-font-serif: Georgia, "Times New Roman", serif;
  --h-font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  --h-bg: #fff; --h-text: #111; --h-surface-hover: #e4e4e4;
  color-scheme: light;
}
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; background: #fff; color: #111; font: 11pt/1.55 var(--h-font-ui); overflow-wrap: break-word; }
main { max-width: 720px; margin: 0 auto; }
@media screen { main { padding: 32px; } }
h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 1.5em 0 .5em; font-weight: 600; break-after: avoid; break-inside: avoid; }
h1 { font-size: 22pt; } h2 { font-size: 16pt; } h3 { font-size: 13pt; } h4, h5, h6 { font-size: 11pt; }
main > :first-child { margin-top: 0; }
.print-title { font-size: 24pt; margin: 0 0 .6em; }
p { margin: 0 0 .8em; orphans: 3; widows: 3; }
a { color: #111; text-decoration: underline; }
.anchor { display: none; }
.unpublished { color: inherit; }
ul, ol { margin: 0 0 .8em; padding-left: 1.6em; }
li { margin: .15em 0; }
li > p { margin-bottom: .3em; }
ul.tasks { list-style: none; padding-left: .2em; }
li.task input { margin: 0 .4em 0 0; vertical-align: -2px; opacity: 1 !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
blockquote { margin: 1em 0; padding: .1em 1em; border-left: 3px solid #bbb; color: #444; }
hr { border: 0; border-top: 1px solid #bbb; margin: 1.6em 0; }
img, svg, figure { max-width: 100%; height: auto; break-inside: avoid; }
img { display: inline-block; vertical-align: middle; }
figure { margin: 1em 0; }
code { font: .9em var(--h-font-mono); background: #f2f2f2; padding: .1em .3em; border-radius: 3px; }
pre { margin: 1em 0; padding: 10px 12px; background: #f6f6f6; border: 1px solid #ddd; border-radius: 4px; white-space: pre-wrap; overflow-wrap: anywhere; break-inside: avoid; font: 9.5pt/1.45 var(--h-font-mono); }
pre code { background: none; padding: 0; font: inherit; }
mark { background: #fff3a3; color: inherit; }
.table { margin: 1em 0; }
table { border-collapse: collapse; width: 100%; font-size: 10pt; break-inside: auto; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th, td { border: 1px solid #bbb; padding: 5px 8px; text-align: left; vertical-align: top; }
th { background: #f2f2f2; font-weight: 600; }
.callout { margin: 1em 0; padding: 10px 14px; border: 1px solid var(--h-info-border); background: var(--h-info-bg); border-radius: 6px; break-inside: avoid; }
.callout > :last-child { margin-bottom: 0; }
.callout-title, .callout summary { margin: 0 0 4px; font-weight: 600; }
.callout-warning, .callout-caution { background: var(--h-warning-bg); border-color: var(--h-warning-border); }
.callout-danger, .callout-error { background: var(--h-danger-bg); border-color: var(--h-danger-border); }
.callout-tip, .callout-success { background: var(--h-success-bg); border-color: var(--h-success-border); }
.math { margin: 1em 0; text-align: center; break-inside: avoid; }
.diagram { text-align: center; break-inside: avoid; }
.embed { margin: 1em 0; padding-left: 14px; border-left: 2px solid #ddd; }
sup.fn { font-size: .75em; }
${CONTROLS_CSS}
${BLOCKS_CSS}
${customBlocksCss()}
${HIGHLIGHT_CSS}
.hb-chart, .hb-progress, .hb-form, .hb-sketch { break-inside: avoid; }
.hb-tip, .hb-copy { display: none !important; }
/* Paper has no tabs: every one shows, under its name */
.hb-tabs { border: 0; }
.hb-tabs .hb-tablist { display: none; }
.hb-tabs [role="tabpanel"] { display: block !important; padding: 0; }
.hb-tabs [role="tabpanel"]::before { content: attr(data-print-title); display: block; font-weight: 600; margin: 1em 0 .4em; break-after: avoid; }
.hb-button { box-shadow: none !important; border: 1px solid #999; background: #fff !important; color: #111 !important; }
`

export interface NotePageOptions {
  title: string
  /** Show the title above the note (when the note doesn't start with a heading) */
  showTitle: boolean
  /** An image in the vault as a data: address. Null leaves it out */
  image(src: string): Promise<string | null>
  math: RenderHooks['math']
  mermaid?: RenderHooks['mermaid']
  collection?: RenderHooks['collection']
}

/** The whole page: a complete HTML document with everything it needs inside it */
export async function notePage(blocks: Block[], o: NotePageOptions): Promise<string> {
  const assets: string[] = []
  let body = renderBlocks(blocks, {
    // Notes aren't pages here, so links between them are plain text
    link: () => null,
    asset: (src) => {
      const at = assets.indexOf(src)
      return ASSET + (at < 0 ? assets.push(src) - 1 : at)
    },
    math: o.math,
    mermaid: o.mermaid,
    collection: o.collection,
    webEmbeds: 'link',
    // Paper can't play a video: its name stands in
    videos: 'name',
  })
  // Pictures go inside the page, so nothing has to be fetched from the vault while printing
  const urls = await Promise.all(assets.map((src) => o.image(src).catch(() => null)))
  body = body.replace(/<img src="hatch-asset:\/\/(\d+)"([^>]*)>/g, (_, i: string, rest: string) => {
    const url = urls[Number(i)]
    return url ? `<img src="${esc(url)}"${rest.replace(' loading="lazy"', '')}>` : ''
  })
  // Each tab's name goes on its panel, for the print styles to show
  body = labelTabs(body)
  const title = o.showTitle ? `<h1 class="print-title">${esc(o.title)}</h1>` : ''
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline'; font-src data:"><title>${esc(o.title)}</title><style>${PRINT_CSS}</style></head><body><main>${title}${body}</main></body></html>`
}

/** Copy each tab button's text onto the panel it controls */
function labelTabs(html: string): string {
  const names = new Map<string, string>()
  for (const m of html.matchAll(/<button type="button" role="tab" id="[^"]*" aria-controls="([^"]*)"[^>]*>([\s\S]*?)<\/button>/g)) names.set(m[1]!, m[2]!)
  return html.replace(/<div role="tabpanel" id="([^"]*)"/g, (all, id: string) => (names.has(id) ? `${all} data-print-title="${names.get(id)!}"` : all))
}

/** Wait until every picture in a document has loaded or failed, so none prints blank */
function imagesReady(doc: Document, timeout = 15000): Promise<void> {
  const pending = [...doc.images].filter((img) => !img.complete)
  if (!pending.length) return Promise.resolve()
  return new Promise((resolve) => {
    let left = pending.length
    const done = () => {
      if (--left <= 0) resolve()
    }
    for (const img of pending) {
      img.addEventListener('load', done, { once: true })
      img.addEventListener('error', done, { once: true })
    }
    setTimeout(resolve, timeout)
  })
}

/**
 * Open the system print dialog for a page, where "Save as PDF" is one of
 * the printers. The page sits in a hidden frame that goes away afterwards.
 */
export async function printPage(html: string): Promise<void> {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  // No scripts run in it. Same origin, so the app can ask it to print
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  const loaded = new Promise<void>((resolve) => {
    frame.addEventListener('load', () => resolve(), { once: true })
  })
  frame.srcdoc = html
  document.body.append(frame)
  await loaded
  const win = frame.contentWindow
  const doc = frame.contentDocument
  if (!win || !doc) {
    frame.remove()
    throw new Error('Printing is not available here')
  }
  await imagesReady(doc)
  await doc.fonts?.ready.catch(() => undefined)
  // The title is the file name browsers suggest for "Save as PDF"
  const before = document.title
  document.title = doc.title || before
  const cleanup = () => {
    document.title = before
    // Some browsers return from print() before the dialog closes
    setTimeout(() => frame.remove(), 1000)
  }
  win.addEventListener('afterprint', cleanup, { once: true })
  try {
    win.focus()
    win.print()
  } catch (e) {
    cleanup()
    throw e
  }
  // Browsers without afterprint (some phones): tidy up much later anyway
  setTimeout(() => {
    if (!frame.isConnected) return
    document.title = before
    frame.remove()
  }, 600_000)
}

/**
 * Slides as a page to print: one slide on each 16:9 page, drawn by the same
 * styles as presenting, always in the light theme. Speaker notes stay out.
 */
const DECK_PRINT_CSS = `
@page { size: 13.333in 7.5in; margin: 0; }
:root {
  ${Object.entries(themeToCss(hatchLight))
    .map(([k, v]) => `${k}: ${v};`)
    .join(' ')}
  --h-font-ui: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --h-font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  color-scheme: light;
}
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; background: #fff; }
${SLIDES_CSS}
${CONTROLS_CSS}
${BLOCKS_CSS}
${customBlocksCss()}
${HIGHLIGHT_CSS}
.hs-slide { width: 13.333in; height: 7.5in; aspect-ratio: auto; break-after: page; break-inside: avoid; }
.hs-slide:last-child { break-after: auto; }
.hb-tip, .hb-copy { display: none !important; }
@media screen { body { background: #eee; } .hs-slide { margin: 0 auto 24px; } }
`

/** A deck as one page with every slide on it */
export function deckPage(deck: PresentDeck): string {
  const slides = deck.slides.map((s) => `<section class="hs-slide hs-${s.layout}"><div class="hs-body">${labelTabs(s.html)}</div></section>`).join('\n')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline'; font-src data:"><title>${esc(deck.title)}</title><style>${DECK_PRINT_CSS}</style></head><body>${slides}</body></html>`
}

/**
 * Shrink each slide's text until it fits, as presenting does. The page is
 * laid out in a hidden frame (no scripts run in it), fitted from here, and
 * handed back with the sizes written in.
 */
export async function fitDeckPage(html: string): Promise<string> {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  frame.setAttribute('sandbox', 'allow-same-origin')
  frame.style.cssText = 'position:fixed;left:-20000px;top:0;width:1280px;height:720px;border:0;visibility:hidden'
  const loaded = new Promise<void>((resolve) => {
    frame.addEventListener('load', () => resolve(), { once: true })
  })
  frame.srcdoc = html
  document.body.append(frame)
  try {
    await loaded
    const doc = frame.contentDocument
    if (!doc) return html
    await imagesReady(doc)
    await doc.fonts?.ready.catch(() => undefined)
    for (const body of doc.querySelectorAll<HTMLElement>('.hs-body')) fitSlide(body)
    return `<!doctype html>${doc.documentElement.outerHTML}`
  } finally {
    frame.remove()
  }
}
