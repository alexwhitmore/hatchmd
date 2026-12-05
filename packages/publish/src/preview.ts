/**
 * Preview a built site before it goes live: one page of it as a single HTML
 * document, which the app's sandboxed preview page (site-preview.html, with
 * its own policy) writes in place. Nothing is uploaded.
 *
 * The page's own stylesheets and scripts are written into it, pictures become
 * `data:` addresses, and a small script in front catches what would leave the
 * page: a link to another page asks the app to show that page, a link off the
 * site asks the app to open it in the browser, and forms don't send. The site's
 * JSON files (the search index) and Markdown copies answer `fetch` from memory.
 *
 * String work only, so it runs anywhere the site builds (no DOM).
 */
import { fillViews, sampleViews } from './viewCounts.ts'

/** Where relative addresses resolve while previewing. `.invalid` never resolves, so nothing reaches a network */
export const PREVIEW_ORIGIN = 'https://preview.invalid'

/** What the preview frame posts to the app */
export type PreviewMessage =
  | { hatchPreview: 'open'; path: string; hash: string }
  | { hatchPreview: 'external'; href: string }
  | { hatchPreview: 'form' }
  | { hatchPreview: 'scroll'; y: number }
  | { hatchPreview: 'pick'; part: PreviewPart }

/** The parts of a page the Look panel has settings for, as a click in a `pick` preview names them */
export type PreviewPart = 'header' | 'posts' | 'footer' | 'text'

/*
 * A click that isn't on a link or control names the part of the page it landed in,
 * so the Look panel can show that part's settings. Most specific first: a post list
 * inside the page text is Posts, not Text.
 */
const PICK =
  "document.addEventListener('click',e=>{const t=e.target;if(e.defaultPrevented||!t.closest||t.closest('a[href],button,input,select,textarea,summary,label,dialog,.announce'))return;" +
  "const part=t.closest('header.top')?'header':t.closest('footer.foot')?'footer':t.closest('.posts,.section-title,.pager,.series,.related,.backlinks')?'posts':'text';post({hatchPreview:'pick',part})});"

const TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  woff2: 'font/woff2',
  woff: 'font/woff',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  pdf: 'application/pdf',
  json: 'application/json',
  css: 'text/css',
  js: 'text/javascript',
}

const ext = (path: string) => path.slice(path.lastIndexOf('.') + 1).toLowerCase()
const decoder = new TextDecoder()
const text = (b: Uint8Array) => decoder.decode(b)

function base64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** The site file an address points at, or null when it leaves the site */
function resolve(ref: string, from: string): string | null {
  const r = ref.trim()
  if (!r || r.startsWith('#') || /^(data|blob|mailto|tel|javascript):/i.test(r)) return null
  let u: URL
  try {
    u = new URL(r, `${PREVIEW_ORIGIN}/${from}`)
  } catch {
    return null
  }
  if (u.origin !== PREVIEW_ORIGIN) return null
  try {
    return decodeURIComponent(u.pathname.slice(1))
  } catch {
    return u.pathname.slice(1)
  }
}

/** The page a site address opens: `docs/` is `docs/index.html` */
export function previewPagePath(files: ReadonlyMap<string, Uint8Array>, path: string): string | null {
  const p = path.replace(/^\/+/, '')
  for (const c of [p, `${p}${p && !p.endsWith('/') ? '/' : ''}index.html`, `${p}.html`]) if (files.has(c) && c.endsWith('.html')) return c
  return null
}

const dataUrl = (files: ReadonlyMap<string, Uint8Array>, path: string): string | null => {
  const b = files.get(path)
  return b ? `data:${TYPES[ext(path)] ?? 'application/octet-stream'};base64,${base64(b)}` : null
}

/** A stylesheet with its pictures and fonts in place */
function inlineCss(files: ReadonlyMap<string, Uint8Array>, css: string, from: string): string {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (all, _q: string, ref: string) => {
    const p = resolve(ref, from)
    const d = p && dataUrl(files, p)
    return d ? `url("${d}")` : all
  })
}

/** A script's text, safe inside a <script> element */
const scriptText = (s: string) => s.replace(/<\/script/gi, '<\\/script')
const styleText = (s: string) => s.replace(/<\/style/gi, '<\\/style')

/** Runs first in the frame: keeps the visitor inside the preview */
function guard(json: Record<string, string>, dir: string, pick: boolean): string {
  const files = JSON.stringify(json).replace(/</g, '\\u003c')
  return [
    '(()=>{',
    `const O=${JSON.stringify(PREVIEW_ORIGIN)},B=${JSON.stringify(`${PREVIEW_ORIGIN}/${encodeURI(dir)}`)},F=${files};`,
    "const post=m=>parent.postMessage(m,'*');",
    pick ? PICK : '',
    'const path=u=>{try{return decodeURIComponent(u.pathname.slice(1))}catch(e){return u.pathname.slice(1)}};',
    // The site's own files answer from memory. Nothing else is fetched: the page's policy blocks it anyway
    'const f=window.fetch;window.fetch=(i,o)=>{let u;try{u=new URL(i instanceof URL?i.href:typeof i==="string"?i:i.url,B)}catch(e){return f(i,o)}',
    'if(u.origin!==O)return f(i,o);const p=path(u),m=((o&&o.method)||(i instanceof Request?i.method:"GET")).toUpperCase();',
    'return Promise.resolve(m==="GET"&&p in F?new Response(F[p],{headers:{"content-type":p.endsWith(".md")?"text/markdown":"application/json"}}):new Response("",{status:404}))};',
    // Links to the site's pages open here, links off it in the browser. A link within the page scrolls as usual
    "document.addEventListener('click',e=>{const a=e.target.closest&&e.target.closest('a[href]');if(!a||e.defaultPrevented)return;const h=a.getAttribute('href');if(!h||h.startsWith('#'))return;",
    "e.preventDefault();let u;try{u=new URL(h,B)}catch(x){return}if(u.origin===O)post({hatchPreview:'open',path:path(u),hash:u.hash});else if(/^https?:$/.test(u.protocol))post({hatchPreview:'external',href:u.href})});",
    // Forms (sign-up, apply, votes) never send from a preview, and the site's own handlers don't run either
    "document.addEventListener('submit',e=>{e.preventDefault();e.stopImmediatePropagation();post({hatchPreview:'form'})},true);",
    "addEventListener('message',e=>{const h=e.source===parent&&e.data&&e.data.hatchScroll;if(typeof h==='string'&&h.startsWith('#'))location.hash=h});",
    // Where the reader is, so a live preview can put the next version at the same place
    "let st=0;addEventListener('scroll',()=>{if(st)return;st=requestAnimationFrame(()=>{st=0;post({hatchPreview:'scroll',y:scrollY})})},{passive:true});",
    // A script that sets location (search picks a result) asks for the page instead
    "if(window.navigation)navigation.addEventListener('navigate',e=>{let u;try{u=new URL(e.destination.url)}catch(x){return}if(u.origin!==O||!e.cancelable)return;e.preventDefault();post({hatchPreview:'open',path:path(u),hash:u.hash})})",
    '})();',
  ].join('')
}

/**
 * One page of a built site as a self-contained document for a sandboxed frame.
 * `path` is a file from `files` (`index.html`, `blog/post/index.html`).
 * With `pick`, a click outside links names the part of the page (PreviewPart).
 */
export function previewPage(files: ReadonlyMap<string, Uint8Array>, path: string, o: { pick?: boolean } = {}): string {
  const page = files.get(path)
  if (!page) throw new Error(`No page at ${path}`)
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : ''
  let html = text(page)
  // View counts: made-up ones, so the Look panel shows where they go and how they read
  html = fillViews(html, sampleViews)
  // Speculation rules would prefetch addresses that don't exist here
  html = html.replace(/<script type="speculationrules">[\s\S]*?<\/script>/g, '')
  // Stylesheets, written in
  html = html.replace(/<link\b[^>]*\brel="stylesheet"[^>]*>/g, (tag) => {
    const href = /\bhref="([^"]*)"/.exec(tag)?.[1]
    const p = href && resolve(href, path)
    const css = p && files.get(p)
    return css ? `<style>${styleText(inlineCss(files, text(css), p))}</style>` : tag
  })
  // Scripts, written in. A deferred one becomes a module, which waits for the page the same way
  html = html.replace(/<script\b([^>]*)\bsrc="([^"]*)"([^>]*)><\/script>/g, (tag, before: string, src: string, after: string) => {
    const p = resolve(src, path)
    const js = p && files.get(p)
    if (!js) return tag
    const attrs = `${before}${after}`
    const deferred = /\b(defer|async)\b/.test(attrs) || /type="module"/.test(attrs)
    // Its other attributes (an id, data-*) stay
    const rest = attrs
      .replace(/\s(defer|async)(?=\s|$)/g, '')
      .replace(/\stype="[^"]*"/g, '')
      .trimEnd()
    return `<script${rest}${deferred ? ' type="module"' : ''}>${scriptText(text(js))}</script>`
  })
  // Pictures, video and other files the page shows
  html = html.replace(/\b(src|poster)="([^"]*)"/g, (all, attr: string, ref: string) => {
    const p = resolve(ref, path)
    const d = p && !p.endsWith('.html') && dataUrl(files, p)
    return d ? `${attr}="${d}"` : all
  })
  html = html.replace(/\bsrcset="([^"]*)"/g, (_all, set: string) => {
    const out = set.split(',').map((part) => {
      const [ref, ...size] = part.trim().split(/\s+/)
      const p = ref && resolve(ref, path)
      const d = p && dataUrl(files, p)
      return [d || ref, ...size].join(' ')
    })
    return `srcset="${out.join(', ')}"`
  })
  html = html.replace(/<style>([\s\S]*?)<\/style>/g, (_all, css: string) => `<style>${inlineCss(files, css, path)}</style>`)
  // A page's own <base> is refused by the preview page's policy, and addresses here are absolute anyway
  html = html.replace(/<base\b[^>]*>/gi, '')
  // Scripts that build addresses from these (search's root, Copy page's Markdown) get absolute ones the guard knows,
  // since a frame written in place has no address of its own to resolve against
  html = html.replace(/\b(data-root|data-md)="([^"]*)"/g, (all, attr: string, ref: string) => {
    try {
      return `${attr}="${new URL(ref || './', `${PREVIEW_ORIGIN}/${path}`).href}"`
    } catch {
      return all
    }
  })
  // The site's JSON (the search index) and this page's Markdown copy (Copy page) answer fetch from memory
  const json: Record<string, string> = {}
  for (const [p, b] of files) if (p.endsWith('.json')) json[p] = text(b)
  for (const m of html.matchAll(/\bdata-md="([^"]*)"/g)) {
    const p = resolve(m[1]!, path)
    const b = p && files.get(p)
    if (p && b) json[p] = text(b)
  }
  // No <base>: the preview page allows none (base-uri 'none'). The guard resolves addresses itself
  const head = `<script>${scriptText(guard(json, dir, !!o.pick))}</script>`
  return /<head(\s[^>]*)?>/i.test(html) ? html.replace(/<head(\s[^>]*)?>/i, (h) => h + head) : head + html
}
