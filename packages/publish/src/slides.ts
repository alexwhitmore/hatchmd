import { isImage } from '@hatch/markdown'
import type { Block, Frontmatter, Inline } from '@hatch/markdown'
import { esc } from '@hatch/text'

/**
 * Slides: a note becomes a deck. Each `---` line (a horizontal rule) starts a
 * new slide, and a line that starts with `Note:` begins the speaker notes for
 * that slide. The app presents a deck full screen, and a published site shows
 * it as a deck you can step through. Speaker notes never leave the app.
 */

export interface Slide {
  /** What the audience sees */
  blocks: Block[]
  /** Speaker notes: everything from a `Note:` line to the end of the slide */
  notes: Block[]
  /** Which part of the note it is: 0 before the first `---`, 1 after it, and so on. Slides left out keep their number */
  part: number
  /**
   * Picked from what the slide holds, so a deck needs no layout names:
   * - `title`: only headings and a line or two. It sits in the middle.
   * - `split`: words and one picture. The picture takes the right half.
   * - `quote`: only a quote, and maybe who said it. Large, in the middle.
   * - `content`: everything else, from the top.
   */
  layout: 'title' | 'split' | 'quote' | 'content'
}

/** A note is a deck when its properties say `slides: true` */
export function isDeck(fm: Frontmatter): boolean {
  const v = fm.slides
  return v === true || (typeof v === 'string' && /^(true|yes)$/i.test(v.trim()))
}

const NOTE = /^notes?:[ \t]*/i

/** The rest of a paragraph after its `Note:` label, or null when it doesn't start with one */
function afterNoteLabel(b: Block): Inline[] | null {
  if (b.type !== 'paragraph') return null
  const first = b.content[0]
  if (first?.type !== 'text' || first.marks.length || !NOTE.test(first.text)) return null
  const text = first.text.replace(NOTE, '')
  const rest = b.content.slice(1)
  // A line break right after the label isn't part of the notes
  if (!text) while (rest[0]?.type === 'softBreak' || rest[0]?.type === 'hardBreak') rest.shift()
  return text ? [{ ...first, text }, ...rest] : rest
}

/**
 * A `Note:` line straight under other text is in the same paragraph. Split
 * the paragraph there, so the notes start on their own and never show.
 */
function splitAtNoteLine(b: Block): Block[] {
  if (b.type !== 'paragraph') return [b]
  const at = b.content.findIndex((x, i) => {
    const prev = b.content[i - 1]
    return i > 0 && (prev?.type === 'softBreak' || prev?.type === 'hardBreak') && x.type === 'text' && !x.marks.length && NOTE.test(x.text)
  })
  if (at < 0) return [b]
  let end = at
  while (end > 0 && (b.content[end - 1]!.type === 'softBreak' || b.content[end - 1]!.type === 'hardBreak')) end--
  const before = b.content.slice(0, end)
  return [...(before.length ? [{ ...b, content: before }] : []), ...splitAtNoteLine({ ...b, content: b.content.slice(at) })]
}

/** A paragraph that is one picture and nothing else */
function isPicture(b: Block): boolean {
  if (b.type !== 'paragraph') return false
  const pics = b.content.filter((i) => i.type === 'image' || (i.type === 'wikilink' && i.embed && isImage(i.target.split('|')[0]!.trim())))
  const rest = b.content.filter((i) => !pics.includes(i) && !(i.type === 'text' && !i.text.trim()) && i.type !== 'softBreak' && i.type !== 'hardBreak')
  return pics.length === 1 && rest.length === 0
}

/**
 * A quote slide whose last quoted line names who said it ("> — Ada") shows that line under the
 * quote, smaller, the same as a name written after the quote
 */
function citeOutside(blocks: Block[]): Block[] {
  const [quote, ...rest] = blocks
  if (quote?.type !== 'quote' || rest.length) return blocks
  const last = quote.children[quote.children.length - 1]
  if (last?.type !== 'paragraph') return blocks
  const breakAt = last.content.findLastIndex((i) => i.type === 'softBreak' || i.type === 'hardBreak')
  const line = last.content.slice(breakAt + 1)
  const first = line[0]
  if (first?.type !== 'text' || !/^\s*(?:—|–|--?\s)/.test(first.text)) return blocks
  const cite: Block = { type: 'paragraph', content: [{ ...first, text: first.text.replace(/^\s*(?:—|–|--?)\s*/, '— ') }, ...line.slice(1)] }
  const kept = breakAt < 0 ? quote.children.slice(0, -1) : [...quote.children.slice(0, -1), { ...last, content: last.content.slice(0, breakAt) }]
  return kept.length ? [{ ...quote, children: kept }, cite] : blocks
}

function layoutOf(blocks: Block[]): Slide['layout'] {
  if (blocks[0]?.type === 'quote' && !blocks[0].callout && blocks.length <= 2 && blocks.slice(1).every((b) => b.type === 'paragraph')) return 'quote'
  const pictures = blocks.filter(isPicture)
  const beside = blocks.filter((b) => !isPicture(b) && b.type !== 'heading')
  if (pictures.length === 1 && beside.length > 0 && beside.every((b) => b.type === 'paragraph' || b.type === 'list' || b.type === 'quote')) return 'split'
  if (blocks[0]?.type !== 'heading') return 'content'
  const words = blocks.filter((b) => b.type === 'paragraph')
  const onlyText = blocks.every((b) => b.type === 'heading' || b.type === 'paragraph')
  // Pictures and long paragraphs read better from the top
  const short = words.every(
    (b) =>
      b.type === 'paragraph' && b.content.every((i) => i.type !== 'image' && !(i.type === 'wikilink' && i.embed)) && b.content.reduce((n, i) => n + (i.type === 'text' ? i.text.length : 8), 0) <= 240,
  )
  return onlyText && words.length <= 2 && short ? 'title' : 'content'
}

/**
 * Split a note into slides at each top-level `---`. A slide with nothing to
 * show (two rules in a row, or only speaker notes) is left out.
 */
export function splitSlides(blocks: Block[]): Slide[] {
  const groups: Block[][] = [[]]
  for (const b of blocks) {
    if (b.type === 'hr') groups.push([])
    else groups[groups.length - 1]!.push(...splitAtNoteLine(b))
  }
  const slides: Slide[] = []
  for (const [part, g] of groups.entries()) {
    const at = g.findIndex((b) => afterNoteLabel(b) !== null)
    const shown = at < 0 ? g : g.slice(0, at)
    let notes: Block[] = []
    if (at >= 0) {
      const rest = afterNoteLabel(g[at]!)!
      notes = [...(rest.length ? [{ type: 'paragraph' as const, content: rest }] : []), ...g.slice(at + 1)]
    }
    if (!shown.length) continue
    const layout = layoutOf(shown)
    slides.push({ blocks: layout === 'quote' ? citeOutside(shown) : shown, notes, part, layout })
  }
  return slides
}

/** The words on a slide, for its label: its first heading, or nothing */
export function slideTitle(s: Slide): string {
  const h = s.blocks.find((b) => b.type === 'heading')
  if (h?.type !== 'heading') return ''
  return h.content
    .map((i) => (i.type === 'text' ? i.text : i.type === 'wikilink' ? (i.alias ?? i.target) : ''))
    .join('')
    .trim()
}

/**
 * How a slide looks, wherever it's shown: the app's presenter and published
 * sites. A slide is a 16:9 box, and everything in it is sized against the
 * box's width (cqi), so it reads the same in a window, on a phone or full
 * screen. `--hs-fit` shrinks the text when a slide holds more than fits.
 * Theme tokens only, so every theme and dark mode draws it.
 */
export const SLIDES_CSS = `
.hs-slide{position:relative;aspect-ratio:16/9;width:100%;container-type:inline-size;overflow:hidden;background:var(--h-bg);color:var(--h-text);font-family:var(--h-font-ui,inherit)}
.hs-body{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:flex-start;padding:5.5cqi 7cqi;font-size:calc(2.6cqi * var(--hs-fit,1));line-height:1.45;overflow:hidden;overflow-wrap:break-word;text-align:left}
.hs-title .hs-body{justify-content:center}
.hs-body>:first-child{margin-top:0}
.hs-body>:last-child{margin-bottom:0}
.hs-body :is(h1,h2,h3,h4,h5,h6){margin:0 0 .45em;line-height:1.15;letter-spacing:-.02em;text-wrap:balance;font-family:inherit}
.hs-body h1{font-size:2.1em;font-weight:700}
.hs-body h2{font-size:1.6em;font-weight:650}
.hs-body h3{font-size:1.25em;font-weight:600}
.hs-body :is(h4,h5,h6){font-size:1em;font-weight:600}
.hs-title .hs-body h1{font-size:2.7em;letter-spacing:-.03em}
.hs-title .hs-body h1+h2,.hs-title .hs-body h1+p,.hs-title .hs-body h2+p{color:var(--h-text-muted);font-weight:400}
.hs-title .hs-body h1+h2{font-size:1.35em;letter-spacing:-.01em}
.hs-body :is(h1,h2,h3,h4) .anchor{display:none}
.hs-split .hs-body{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);grid-auto-rows:min-content;column-gap:5cqi;align-content:center}
.hs-split .hs-body>*{grid-column:1}
.hs-split .hs-body>p:has(>img){grid-column:2;grid-row:1 / span 40;align-self:center;margin:0}
.hs-split .hs-body>p:has(>img) img{max-height:42cqi;width:100%;object-fit:cover}
.hs-quote .hs-body{justify-content:center;padding-inline:11cqi}
.hs-quote .hs-body blockquote{margin:0 0 .8em;padding:0;border:0;color:var(--h-text);font-size:1.75em;line-height:1.25;letter-spacing:-.02em;text-wrap:balance}
.hs-quote .hs-body blockquote p{margin:0}
.hs-quote .hs-body blockquote+p{color:var(--h-text-muted)}
.hs-body p,.hs-body ul,.hs-body ol{margin:0 0 .7em}
.hs-body ul,.hs-body ol{padding-left:1.25em}
.hs-body li{margin:.25em 0}
.hs-body li>:is(ul,ol){margin:.2em 0 0}
.hs-body li::marker{color:var(--h-text-faint)}
.hs-body ul.tasks{list-style:none;padding-left:0}
.hs-body li.task .h-checkbox{margin-right:.4em;vertical-align:-.1em;opacity:1}
.hs-body li.task.done{color:var(--h-text-muted)}
.hs-body a{color:var(--h-link);text-decoration-color:var(--h-accent-border);text-underline-offset:.15em}
.hs-body img{display:block;max-width:100%;max-height:30cqi;height:auto;margin:0 auto;object-fit:contain;border-radius:var(--h-radius)}
.hs-body>p:only-child>img,.hs-body>h1+p:last-child>img,.hs-body>h2+p:last-child>img{max-height:38cqi}
.hs-body blockquote{margin:0 0 .7em;padding:.1em 0 .1em .9em;border-left:.25cqi solid var(--h-border-strong);color:var(--h-text-muted)}
.hs-body code{font-family:var(--h-font-mono,ui-monospace,"SF Mono",Menlo,monospace);font-size:.86em;background:var(--h-code-bg);color:var(--h-code-text);padding:.08em .3em;border-radius:var(--h-radius-xs)}
.hs-body pre{position:relative;margin:0 0 .7em;padding:.8em 1em;font-family:var(--h-font-mono,ui-monospace,"SF Mono",Menlo,monospace);font-size:.68em;line-height:1.55;background:var(--h-code-bg);border:1px solid var(--h-border);border-radius:var(--h-radius-lg);overflow:hidden;tab-size:2;white-space:pre-wrap}
.hs-body pre code{background:none;padding:0;font-size:inherit;color:var(--h-text)}
.hs-body .hb-copy{display:none}
.hs-body hr{border:0;border-top:1px solid var(--h-border);margin:1em 0}
.hs-body mark{background:color-mix(in srgb,var(--h-accent) 22%,transparent);color:inherit;border-radius:.15em;padding:0 .1em}
.hs-body .table{margin:0 0 .7em;overflow:hidden}
.hs-body table{border-collapse:collapse;width:100%;font-size:.8em}
.hs-body :is(th,td){border:1px solid var(--h-border);padding:.35em .6em;text-align:left}
.hs-body th{background:var(--h-surface);font-weight:500}
.hs-body .callout{margin:0 0 .7em;padding:.6em .9em;border-radius:var(--h-radius-lg);background:var(--h-info-bg);border:1px solid var(--h-info-border)}
.hs-body .callout>:last-child{margin-bottom:0}
.hs-body :is(.callout-title,.callout summary){margin:0 0 .3em;font-weight:500;color:var(--h-info)}
.hs-body :is(.callout-warning,.callout-caution){background:var(--h-warning-bg);border-color:var(--h-warning-border)}
.hs-body :is(.callout-warning,.callout-caution) .callout-title{color:var(--h-warning)}
.hs-body :is(.callout-danger,.callout-error){background:var(--h-danger-bg);border-color:var(--h-danger-border)}
.hs-body :is(.callout-danger,.callout-error) .callout-title{color:var(--h-danger)}
.hs-body :is(.callout-tip,.callout-success){background:var(--h-success-bg);border-color:var(--h-success-border)}
.hs-body :is(.callout-tip,.callout-success) .callout-title{color:var(--h-success)}
.hs-body .math{margin:0 0 .7em;text-align:center;overflow:hidden;font-size:1.35em}
.hs-body .hb-chart{margin:0 0 .7em}
.hs-body .hb-svg:not(.hb-pie){max-height:30cqi}
.hs-body .hb-pie{max-width:none;width:auto;height:28cqi}
.hs-body .hb-progress{margin:0 0 1em}
.hs-body .hb-progress-bar{height:.45em}
.hs-body .diagram{margin:0 0 .7em;text-align:center}
.hs-body .diagram svg{width:100%;max-width:100%!important;height:auto;max-height:34cqi;background:#fff;border-radius:var(--h-radius-lg);padding:1cqi}
.hs-body .embed{margin:0 0 .7em;padding-left:.9em;border-left:2px solid var(--h-border)}
.hs-body .embed-title{font-size:.7em;color:var(--h-text-muted)}
`

/**
 * Shrink a slide's text until it fits its box, down to 55%. Runs in the
 * browser: shared by the app and published sites, so both fit the same way.
 * Returns the scale it settled on.
 */
export function fitSlide(body: HTMLElement): number {
  let fit = 1
  body.style.setProperty('--hs-fit', '1')
  while (body.scrollHeight > body.clientHeight + 1 && fit > 0.56) {
    fit = Math.round((fit - 0.05) * 100) / 100
    body.style.setProperty('--hs-fit', String(fit))
  }
  return fit
}

/** The deck on a published page: every slide, then the controls that slides.js brings to life */
export function deckHtml(title: string, slides: string[], layouts: Slide['layout'][], labels: string[]): string {
  const n = slides.length
  const chevron = (d: string) =>
    `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`
  return `<section class="hs-deck" data-hs-deck aria-roledescription="slide deck" aria-label="${esc(title)}">
<div class="hs-stage">
${slides.map((html, i) => `<section class="hs-slide hs-${layouts[i]}" id="slide-${i + 1}" aria-roledescription="slide" aria-label="${esc(`${i + 1} of ${n}${labels[i] ? `: ${labels[i]}` : ''}`)}"><div class="hs-body">${html}</div></section>`).join('\n')}
</div>
<div class="hs-bar" hidden>
<button class="btn hs-prev" type="button" aria-label="Previous slide" aria-keyshortcuts="ArrowLeft">${chevron('M10 3.5 5.5 8l4.5 4.5')}</button>
<span class="hs-count" aria-live="polite"><span class="hs-at">1</span> / ${n}</span>
<button class="btn hs-next" type="button" aria-label="Next slide" aria-keyshortcuts="ArrowRight">${chevron('M6 3.5 10.5 8 6 12.5')}</button>
<button class="btn hs-full" type="button" aria-keyshortcuts="F">Present</button>
</div>
</section>`
}

/** The deck page's own layout on a site: wider than a page of text, slides stacked until slides.js runs */
export const DECK_SITE_CSS = `
.is-deck main{max-width:1080px;margin:0 auto;width:100%;padding-top:32px}
.hs-deck{display:flex;flex-direction:column;gap:16px}
.hs-stage{display:flex;flex-direction:column;gap:24px}
.hs-stage .hs-slide{border:1px solid var(--h-border);border-radius:var(--h-radius-lg);scroll-margin-top:72px}
.hs-live .hs-slide:not(.on){display:none}
.hs-live .hs-slide{cursor:default}
.hs-bar{display:flex;align-items:center;justify-content:center;gap:8px}
.hs-bar[hidden]{display:none}
.hs-bar .btn:not(.hs-full){width:var(--h-field);padding:0}
.hs-bar .btn:disabled{opacity:.5;cursor:default}
.hs-count{min-width:64px;text-align:center;color:var(--h-text-muted);font-size:var(--h-text-base);font-variant-numeric:tabular-nums}
.hs-full{margin-left:8px}
.hs-deck:fullscreen{justify-content:center;align-items:center;gap:0;padding:0;background:var(--h-bg)}
.hs-deck:fullscreen .hs-stage{width:min(100vw,calc(100vh * 16 / 9))}
.hs-deck:fullscreen .hs-slide{border:0;border-radius:0}
.hs-deck:fullscreen .hs-bar{position:fixed;left:50%;bottom:16px;width:max-content;max-width:calc(100vw - 16px);transform:translateX(-50%);padding:4px;border-radius:var(--h-radius-lg);background:var(--h-surface-elevated);box-shadow:var(--h-shadow-md);transition:opacity var(--h-dur-2) var(--h-ease)}
.hs-deck:fullscreen.hs-idle .hs-bar:not(:focus-within){opacity:0}
.hs-deck:fullscreen .hs-full{display:none}
@media (max-width:760px){.is-deck main{padding-top:20px}.hs-stage{gap:16px}}
@media (prefers-reduced-motion:reduce){.hs-bar{transition:none}}
`

/**
 * Steps through a published deck: arrow keys, Page Up and Down, space, Home
 * and End, swipes, and the buttons. The address keeps the slide (#slide-3),
 * so a link opens on it. Present goes full screen. Without it, every slide
 * shows, one under the other.
 */
export const SLIDES_JS = `(()=>{const d=document.querySelector('[data-hs-deck]');if(!d)return;const slides=[...d.querySelectorAll('.hs-slide')],n=slides.length,bar=d.querySelector('.hs-bar'),at=d.querySelector('.hs-at'),prev=d.querySelector('.hs-prev'),next=d.querySelector('.hs-next'),full=d.querySelector('.hs-full');if(!n)return;let i=0,idle=0;
const fit=b=>{let f=1;b.style.setProperty('--hs-fit','1');while(b.scrollHeight>b.clientHeight+1&&f>.56){f=Math.round((f-.05)*100)/100;b.style.setProperty('--hs-fit',String(f))}};
const from=()=>{const m=/^#slide-(\\d+)$/.exec(location.hash);return m?Math.min(n,Math.max(1,+m[1]))-1:0};
const show=(k,push)=>{i=Math.min(n-1,Math.max(0,k));slides.forEach((s,j)=>{s.classList.toggle('on',j===i);if(j===i)s.removeAttribute('aria-hidden');else s.setAttribute('aria-hidden','true')});fit(slides[i].querySelector('.hs-body'));at.textContent=String(i+1);prev.disabled=i===0;next.disabled=i===n-1;if(push!==false){const h='#slide-'+(i+1);if(location.hash!==h)try{history.replaceState(null,'',h)}catch(e){}}};
d.classList.add('hs-live');bar.hidden=false;show(from(),false);
prev.addEventListener('click',()=>show(i-1));next.addEventListener('click',()=>show(i+1));
if(!d.requestFullscreen)full.hidden=true;full.addEventListener('click',()=>{d.requestFullscreen().catch(()=>{})});
addEventListener('hashchange',()=>show(from(),false));addEventListener('resize',()=>fit(slides[i].querySelector('.hs-body')));
addEventListener('keydown',e=>{if(e.defaultPrevented||e.metaKey||e.ctrlKey||e.altKey)return;const t=document.activeElement;if(t&&/^(input|textarea|select)$/i.test(t.tagName)||document.querySelector('dialog[open]'))return;const k=e.key,sp=k===' '&&!(t&&t.closest&&t.closest('a,button,summary,label,[role=tab]'))&&(document.fullscreenElement===d||!t||t===document.body);let go=null;if(k==='ArrowRight'||k==='ArrowDown'||k==='PageDown'||(sp&&!e.shiftKey))go=i+1;else if(k==='ArrowLeft'||k==='ArrowUp'||k==='PageUp'||(sp&&e.shiftKey))go=i-1;else if(k==='Home')go=0;else if(k==='End')go=n-1;else if((k==='f'||k==='F')&&d.requestFullscreen&&document.fullscreenElement!==d){d.requestFullscreen().catch(()=>{});e.preventDefault();return}if(go===null)return;if((k==='ArrowDown'||k==='ArrowUp')&&document.fullscreenElement!==d)return;e.preventDefault();show(go)});
let x0=null,y0=0;d.addEventListener('touchstart',e=>{x0=e.touches.length===1?e.touches[0].clientX:null;y0=e.touches.length===1?e.touches[0].clientY:0},{passive:true});d.addEventListener('touchend',e=>{if(x0===null)return;const dx=e.changedTouches[0].clientX-x0,dy=e.changedTouches[0].clientY-y0;x0=null;if(Math.abs(dx)>48&&Math.abs(dx)>Math.abs(dy)*1.5)show(i+(dx<0?1:-1))},{passive:true});
d.addEventListener('click',e=>{if(document.fullscreenElement===d&&!e.target.closest('a,button,summary,label,input,select,textarea,[role=tab],.hs-bar'))show(i+(e.clientX<innerWidth/3?-1:1))});
const wake=()=>{d.classList.remove('hs-idle');clearTimeout(idle);idle=setTimeout(()=>d.classList.add('hs-idle'),2000)};d.addEventListener('pointermove',e=>{if(e.pointerType!=='touch')wake()});document.addEventListener('fullscreenchange',()=>{wake();fit(slides[i].querySelector('.hs-body'))})})();`
