/**
 * Small behaviors for rendered blocks. The editor calls the functions here.
 * Published sites can't: they get the same behaviors as the hand-written
 * scripts at the bottom of this file (CHARTS_JS and COPY_JS). Those are plain
 * text on purpose. Text taken from a compiled function carries the compiler's
 * helpers, which don't exist on a site. Change a function and its script together.
 */

/** Hovering a chart shows a tooltip with the label and each series' value. Returns a cleanup */
export function wireCharts(root: HTMLElement | Document): () => void {
  let tip: HTMLElement | null = null
  const hide = () => {
    tip?.remove()
    tip = null
  }
  const move = (e: Event) => {
    const ev = e as PointerEvent
    const hit = (ev.target as Element).closest?.('[data-hb-i]')
    const fig = hit?.closest<HTMLElement>('[data-hb-chart]')
    if (!hit || !fig) return hide()
    let data: { type: string; labels: string[]; series: { title: string; data: number[] }[] }
    try {
      data = JSON.parse(fig.dataset.hbChart!) as typeof data
    } catch {
      return hide()
    }
    const i = Number(hit.getAttribute('data-hb-i'))
    if (!tip || tip.parentElement !== fig) {
      hide()
      tip = document.createElement('div')
      tip.className = 'hb-tip'
      tip.setAttribute('aria-hidden', 'true')
      fig.append(tip)
    }
    const row = (color: string, name: string, value: number) => {
      const r = document.createElement('div')
      r.className = 'hb-tip-row'
      const sw = document.createElement('span')
      sw.className = 'hb-tip-swatch'
      sw.style.background = color
      const n = document.createElement('span')
      n.className = 'hb-tip-name'
      n.textContent = name
      const v = document.createElement('span')
      v.className = 'hb-tip-value'
      v.textContent = Number.isInteger(value) ? value.toLocaleString() : value.toLocaleString(undefined, { maximumFractionDigits: 2 })
      r.append(sw, n, v)
      return r
    }
    const head = document.createElement('div')
    head.className = 'hb-tip-head'
    head.textContent = data.labels[i] ?? ''
    const color = (k: number) => `var(--hb-c${(k % 8) + 1})`
    tip.replaceChildren(head, ...(data.type === 'pie' ? [row(color(i), data.series[0]?.title ?? '', data.series[0]?.data[i] ?? 0)] : data.series.map((s, k) => row(color(k), s.title, s.data[i] ?? 0))))
    const box = fig.getBoundingClientRect()
    const x = ev.clientX - box.left
    const y = ev.clientY - box.top
    const w = tip.offsetWidth
    const h = tip.offsetHeight
    // Beside the pointer, flipped to the other side near the right edge, kept inside the chart
    const left = x + 14 + w > box.width ? x - 14 - w : x + 14
    tip.style.left = `${Math.max(0, left)}px`
    tip.style.top = `${Math.max(0, Math.min(box.height - h, y - h / 2))}px`
  }
  // pointerleave doesn't bubble: listen while it travels down, and only act on a chart's own
  const leave = (e: Event) => {
    if ((e.target as Element).matches?.('[data-hb-chart]')) hide()
  }
  root.addEventListener('pointermove', move)
  root.addEventListener('pointerleave', leave, true)
  return () => {
    hide()
    root.removeEventListener('pointermove', move)
    root.removeEventListener('pointerleave', leave, true)
  }
}

/**
 * Puts text on the clipboard. `navigator.clipboard` only exists on https and
 * localhost, so plain http falls back to selecting a hidden field and asking
 * the browser to copy it.
 */
function copyText(text: string): Promise<void> {
  const legacy = () =>
    new Promise<void>((resolve, reject) => {
      const field = document.createElement('textarea')
      field.value = text
      field.setAttribute('readonly', '')
      field.setAttribute('aria-hidden', 'true')
      field.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0'
      document.body.appendChild(field)
      field.select()
      let done = false
      try {
        done = document.execCommand('copy')
      } catch {
        done = false
      }
      document.body.removeChild(field)
      if (done) resolve()
      else reject(new Error('Copy is not available'))
    })
  const modern = typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function'
  return modern ? navigator.clipboard.writeText(text).catch(legacy) : legacy()
}

/** A copy button on each code block (published sites; the editor draws its own) */
export function wireCopy(root: Document): void {
  root.querySelectorAll<HTMLElement>('pre > code').forEach((code) => {
    const pre = code.parentElement!
    if (pre.querySelector('.hb-copy') || pre.parentElement?.querySelector(':scope > .hb-copy')) return
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'hb-copy'
    b.setAttribute('aria-label', 'Copy code')
    b.textContent = 'Copy'
    // The button's own text is the feedback
    const say = (label: string) => {
      b.textContent = label
      setTimeout(() => (b.textContent = 'Copy'), 1500)
    }
    b.addEventListener('click', () => {
      void copyText(code.textContent ?? '').then(
        () => say('Copied'),
        () => say('Could not copy'),
      )
      b.focus()
    })
    // Inside a scrolling block the button would scroll away with the code, so a bare block gets a frame to hold it
    if (pre.parentElement?.matches('figure.code, .hb-pre') || pre.closest('.hb-codegroup')) pre.append(b)
    else {
      const frame = document.createElement('div')
      frame.className = 'hb-pre'
      pre.before(frame)
      frame.append(pre, b)
    }
  })
}

/**
 * Scroll buttons in custom components: `data-hb-scroll="prev"` or `"next"`
 * scrolls the component's `[data-hb-track]` by one view. A button turns off
 * at the end it points to. Returns a cleanup
 */
export function wireScrollers(root: HTMLElement | Document): () => void {
  const trackOf = (el: Element) => el.closest('[data-hb-custom]')?.querySelector<HTMLElement>('[data-hb-track]') ?? null
  const sync = (track: HTMLElement) => {
    const box = track.closest('[data-hb-custom]')
    if (!box) return
    const end = track.scrollWidth - track.clientWidth - 1
    // Not laid out yet (still being drawn): leave the buttons on until it is
    const ready = track.clientWidth > 0
    box.querySelectorAll<HTMLButtonElement>('button[data-hb-scroll]').forEach((b) => {
      b.disabled = ready && (b.dataset.hbScroll === 'prev' ? track.scrollLeft <= 0 : track.scrollLeft >= end)
    })
  }
  const click = (e: Event) => {
    const b = (e.target as Element).closest?.<HTMLElement>('button[data-hb-scroll]')
    const track = b && trackOf(b)
    if (!b || !track) return
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    track.scrollBy({ left: (b.dataset.hbScroll === 'prev' ? -1 : 1) * track.clientWidth, behavior: reduce ? 'auto' : 'smooth' })
  }
  // scroll doesn't bubble: listen while it travels down
  const scroll = (e: Event) => {
    const t = e.target as Element
    if (t.matches?.('[data-hb-track]')) sync(t as HTMLElement)
  }
  root.addEventListener('click', click)
  root.addEventListener('scroll', scroll, true)
  const all = () => root.querySelectorAll<HTMLElement>('[data-hb-custom] [data-hb-track]').forEach(sync)
  all()
  return () => {
    root.removeEventListener('click', click)
    root.removeEventListener('scroll', scroll, true)
  }
}

/** Set the scroll buttons of every custom component in `root`, after drawing */
export function syncScrollers(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('[data-hb-custom] [data-hb-track]').forEach((track) => track.dispatchEvent(new Event('scroll')))
}

// -- The same, as scripts for published sites -----------------------------------------
// Plain ES2017 that only touches document, navigator and setTimeout. No optional
// chaining, no helpers from outside, nothing a compiler has rewritten.

/** Chart tooltips for published sites: `wireCharts(document)` by hand */
export const CHARTS_JS = `(function(){
var tip=null;
function hide(){if(tip&&tip.parentNode)tip.parentNode.removeChild(tip);tip=null}
function make(tag,cls,text){var e=document.createElement(tag);e.className=cls;if(text!==undefined)e.textContent=text;return e}
function fmt(v){return typeof v!=='number'?'':Number.isInteger(v)?v.toLocaleString():v.toLocaleString(undefined,{maximumFractionDigits:2})}
function color(k){return 'var(--hb-c'+((k%8)+1)+')'}
function row(c,name,value){var r=make('div','hb-tip-row');var sw=make('span','hb-tip-swatch');sw.style.background=c;r.appendChild(sw);r.appendChild(make('span','hb-tip-name',name==null?'':String(name)));r.appendChild(make('span','hb-tip-value',fmt(value==null?0:value)));return r}
document.addEventListener('pointermove',function(e){
var t=e.target;var hit=t&&t.closest?t.closest('[data-hb-i]'):null;var fig=hit?hit.closest('[data-hb-chart]'):null;
if(!hit||!fig)return hide();
var data;try{data=JSON.parse(fig.getAttribute('data-hb-chart'))}catch(err){return hide()}
if(!data||!Array.isArray(data.labels)||!Array.isArray(data.series))return hide();
var i=Number(hit.getAttribute('data-hb-i'));
if(!tip||tip.parentNode!==fig){hide();tip=make('div','hb-tip');tip.setAttribute('aria-hidden','true');fig.appendChild(tip)}
while(tip.firstChild)tip.removeChild(tip.firstChild);
tip.appendChild(make('div','hb-tip-head',data.labels[i]==null?'':String(data.labels[i])));
if(data.type==='pie'){var s0=data.series[0]||{};tip.appendChild(row(color(i),s0.title,(s0.data||[])[i]))}
else data.series.forEach(function(s,k){tip.appendChild(row(color(k),s.title,(s.data||[])[i]))});
var box=fig.getBoundingClientRect();var x=e.clientX-box.left;var y=e.clientY-box.top;var w=tip.offsetWidth;var h=tip.offsetHeight;
var left=x+14+w>box.width?x-14-w:x+14;
tip.style.left=Math.max(0,left)+'px';
tip.style.top=Math.max(0,Math.min(box.height-h,y-h/2))+'px'});
document.addEventListener('pointerleave',function(e){var t=e.target;if(t&&t.matches&&t.matches('[data-hb-chart]'))hide()},true);
})();`

/** Code copy buttons for published sites: `wireCopy(document)` by hand */
export const COPY_JS = `(function(){
function legacy(text){return new Promise(function(ok,fail){
var f=document.createElement('textarea');f.value=text;f.setAttribute('readonly','');f.setAttribute('aria-hidden','true');
f.style.cssText='position:fixed;top:0;left:-9999px;opacity:0';
document.body.appendChild(f);f.select();
var done=false;try{done=document.execCommand('copy')}catch(err){done=false}
document.body.removeChild(f);
if(done)ok();else fail(new Error('Copy is not available'))})}
function copy(text){
if(typeof navigator!=='undefined'&&navigator.clipboard&&typeof navigator.clipboard.writeText==='function')return navigator.clipboard.writeText(text).catch(function(){return legacy(text)});
return legacy(text)}
var blocks=document.querySelectorAll('pre > code');
for(var n=0;n<blocks.length;n++)(function(code){
var pre=code.parentNode;if(!pre||pre.querySelector('.hb-copy')||(pre.parentNode&&pre.parentNode.querySelector&&pre.parentNode.querySelector(':scope>.hb-copy')))return;
var b=document.createElement('button');b.type='button';b.className='hb-copy';b.setAttribute('aria-label','Copy code');b.textContent='Copy';
function say(label){b.textContent=label;setTimeout(function(){b.textContent='Copy'},1500)}
b.addEventListener('click',function(){copy(code.textContent||'').then(function(){say('Copied')},function(){say('Could not copy')});if(b.focus)b.focus()});
var host=pre.parentNode;if((host&&host.matches&&host.matches('figure.code, .hb-pre'))||(pre.closest&&pre.closest('.hb-codegroup')))pre.appendChild(b);else{var fr=document.createElement('div');fr.className='hb-pre';pre.parentNode.insertBefore(fr,pre);fr.appendChild(pre);fr.appendChild(b)}})(blocks[n]);
})();`

/** Scroll buttons in custom components for published sites: `wireScrollers(document)` by hand */
export const SCROLL_JS = `(function(){
function trackOf(el){var box=el.closest('[data-hb-custom]');return box?box.querySelector('[data-hb-track]'):null}
function sync(track){var box=track.closest('[data-hb-custom]');if(!box)return;var end=track.scrollWidth-track.clientWidth-1;var ready=track.clientWidth>0;
var bs=box.querySelectorAll('button[data-hb-scroll]');for(var i=0;i<bs.length;i++){var b=bs[i];b.disabled=ready&&(b.getAttribute('data-hb-scroll')==='prev'?track.scrollLeft<=0:track.scrollLeft>=end)}}
document.addEventListener('click',function(e){var t=e.target;var b=t&&t.closest?t.closest('button[data-hb-scroll]'):null;var track=b?trackOf(b):null;if(!track)return;
var reduce=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
track.scrollBy({left:(b.getAttribute('data-hb-scroll')==='prev'?-1:1)*track.clientWidth,behavior:reduce?'auto':'smooth'})});
document.addEventListener('scroll',function(e){var t=e.target;if(t&&t.matches&&t.matches('[data-hb-track]'))sync(t)},true);
var all=document.querySelectorAll('[data-hb-custom] [data-hb-track]');for(var n=0;n<all.length;n++)sync(all[n]);
})();`

/** Long code folded under View code (a code block marked `collapse` on a published page) */
export const FOLD_JS = `(function(){document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('.hb-fold-toggle');if(!b)return;var f=b.parentElement,open=f.hasAttribute('data-folded');if(open)f.removeAttribute('data-folded');else f.setAttribute('data-folded','');b.setAttribute('aria-expanded',String(open));b.textContent=open?'Hide code':'View code'})})();`
