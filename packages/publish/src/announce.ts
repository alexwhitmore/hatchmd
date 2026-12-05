import { esc } from '@hatch/text'

/*
 * Announcements on a published site: a bar across the top of every page, and a
 * popup that opens once, a moment after the page does. Both are set in
 * .hatch/site.json, typed and checked, and both remember on the reader's device
 * when they were closed. The bar is hidden before the page draws (mode.js reads
 * the list), so a closed bar never flashes back. A new message gets a new id from
 * its words, so changing the text shows it again to people who closed the old one.
 */

export interface Announcement {
  /** The message, plain text */
  text: string
  /** A link shown first, in bold, like "Sign-ups open Monday." */
  link?: { label: string; url: string }
  /** Readers can close it (default true) */
  dismissible?: boolean
  /** The last day it shows, like 2026-12-31 */
  until?: string
  /** Stays closed for readers who closed it while the id is the same. Defaults to one made from the words */
  id?: string
}

export interface Popup {
  /** The heading */
  title: string
  /** A line or two under it, plain text */
  text?: string
  /** The main button: a link */
  button?: { label: string; url: string }
  /** Seconds after the page opens, 0 to 30 (default 3) */
  delay?: number
  /** Where it can open: the home page only (default) or any page */
  pages?: 'home' | 'all'
  /** The last day it shows, like 2026-12-31 */
  until?: string
  /** Stays closed for readers who closed it while the id is the same. Defaults to one made from the words */
  id?: string
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const ID = /^[a-z0-9-]{1,40}$/
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null)
/** A link from the settings: web addresses, mail and paths on the site. Never scripts */
const safeUrl = (u: unknown): string | null =>
  typeof u === 'string' && u.trim() && !/[\u0000-\u001f\u007f]/.test(u) && (!/^\s*[a-z][\w+.-]*:/i.test(u) || /^\s*(https?:|mailto:)/i.test(u)) ? u.trim() : null
const linkOf = (v: unknown) => {
  if (!isObj(v)) return null
  const label = text(v.label, 80)
  const url = safeUrl(v.url)
  return label && url ? { label, url } : null
}

/** A short id from the words, so a changed message shows again */
function idOf(parts: (string | undefined)[]): string {
  let h = 5381
  for (const ch of parts.join('\u0001')) h = ((h << 5) + h + ch.charCodeAt(0)) >>> 0
  return h.toString(36)
}

/** Past its last day: `until` is the last day it shows */
const over = (until: string | undefined, today: string) => !!until && until < today

/** The bar's settings, cleaned, or null when there's nothing valid to show */
export function readAnnouncement(raw: unknown, today: string): (Announcement & { id: string }) | null {
  if (!isObj(raw)) return null
  const t = text(raw.text, 240)
  const link = linkOf(raw.link)
  if (!t && !link) return null
  const until = typeof raw.until === 'string' && DATE.test(raw.until) ? raw.until : undefined
  if (over(until, today)) return null
  const id = typeof raw.id === 'string' && ID.test(raw.id) ? raw.id : idOf([t ?? '', link?.label, link?.url])
  return { text: t ?? '', ...(link ? { link } : {}), dismissible: raw.dismissible !== false, ...(until ? { until } : {}), id }
}

/** The popup's settings, cleaned, or null when there's nothing valid to show */
export function readPopup(raw: unknown, today: string): (Popup & { id: string; delay: number; pages: 'home' | 'all' }) | null {
  if (!isObj(raw)) return null
  const title = text(raw.title, 120)
  if (!title) return null
  const body = text(raw.text, 400) ?? undefined
  const button = linkOf(raw.button) ?? undefined
  const until = typeof raw.until === 'string' && DATE.test(raw.until) ? raw.until : undefined
  if (over(until, today)) return null
  const delay = typeof raw.delay === 'number' && Number.isFinite(raw.delay) ? Math.max(0, Math.min(30, raw.delay)) : 3
  const id = typeof raw.id === 'string' && ID.test(raw.id) ? raw.id : idOf([title, body, button?.label, button?.url])
  return { title, ...(body ? { text: body } : {}), ...(button ? { button } : {}), delay, pages: raw.pages === 'all' ? 'all' : 'home', ...(until ? { until } : {}), id }
}

/** Everything wrong with the two settings, in plain words */
export function checkAnnouncements(bar: unknown, popup: unknown): string[] {
  const out: string[] = []
  const link = (v: unknown, where: string) => {
    if (v === undefined) return
    if (!isObj(v) || !text(v.label, 80)) out.push(`${where}.label should be text of at most 80 characters.`)
    if (!isObj(v) || !safeUrl(v.url)) out.push(`${where}.url should be a web address, mailto: or a path on the site.`)
  }
  const common = (o: Record<string, unknown>, where: string, keys: string[]) => {
    for (const k of Object.keys(o)) if (!keys.includes(k)) out.push(`${where}.${k} isn't a setting (${keys.join(', ')}).`)
    if (o.until !== undefined && !(typeof o.until === 'string' && DATE.test(o.until))) out.push(`${where}.until should be a day like 2026-12-31.`)
    if (o.id !== undefined && !(typeof o.id === 'string' && ID.test(o.id))) out.push(`${where}.id should be lower-case letters, numbers and -.`)
  }
  if (bar !== undefined) {
    if (!isObj(bar)) out.push('announcement should be { text, link }.')
    else {
      common(bar, 'announcement', ['text', 'link', 'dismissible', 'until', 'id'])
      if (bar.text !== undefined && !text(bar.text, 240)) out.push('announcement.text should be text of at most 240 characters.')
      if (bar.text === undefined && bar.link === undefined) out.push('announcement needs text, a link or both.')
      link(bar.link, 'announcement.link')
      if (bar.dismissible !== undefined && typeof bar.dismissible !== 'boolean') out.push('announcement.dismissible should be true or false.')
    }
  }
  if (popup !== undefined) {
    if (!isObj(popup)) out.push('popup should be { title, text, button }.')
    else {
      common(popup, 'popup', ['title', 'text', 'button', 'delay', 'pages', 'until', 'id'])
      if (!text(popup.title, 120)) out.push('popup.title should be text of at most 120 characters.')
      if (popup.text !== undefined && !text(popup.text, 400)) out.push('popup.text should be text of at most 400 characters.')
      link(popup.button, 'popup.button')
      if (popup.delay !== undefined && !(typeof popup.delay === 'number' && popup.delay >= 0 && popup.delay <= 30)) out.push('popup.delay should be seconds from 0 to 30.')
      if (popup.pages !== undefined && popup.pages !== 'home' && popup.pages !== 'all') out.push('popup.pages should be "home" or "all".')
    }
  }
  return out
}

/** A link from the settings as an href from this page: outside ones as written, site paths from the root */
const href = (url: string, root: string) => (/^[a-z][\w+.-]*:/i.test(url) ? esc(url) : root + esc(url.replace(/^\//, '')))
const rel = (url: string) => (/^https?:/i.test(url) ? ' rel="noopener"' : '')
const X = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>'

export function announcementHtml(a: Announcement & { id: string }, root: string): string {
  const link = a.link ? `<a href="${href(a.link.url, root)}"${rel(a.link.url)}>${esc(a.link.label)}</a>${a.text ? ' ' : ''}` : ''
  const close = a.dismissible === false ? '' : `<button type="button" class="announce-close" data-dismiss="a-${a.id}" aria-label="Close announcement">${X}</button>`
  return `<div class="announce" id="hb-a-${a.id}"${a.until ? ` data-until="${a.until}"` : ''} role="region" aria-label="Announcement"><p>${link}${esc(a.text)}</p>${close}</div>`
}

export function popupHtml(p: Popup & { id: string; delay: number }, root: string): string {
  const t = `hb-p-${p.id}-t`
  const button = p.button ? `<a class="btn primary" href="${href(p.button.url, root)}"${rel(p.button.url)} data-dismiss="p-${p.id}">${esc(p.button.label)}</a>` : ''
  return `<dialog class="announce-pop" id="hb-p-${p.id}" aria-labelledby="${t}" tabindex="-1" data-popup="p-${p.id}" data-delay="${p.delay}"${p.until ? ` data-until="${p.until}"` : ''}><button type="button" class="announce-close" data-dismiss="p-${p.id}" aria-label="Close">${X}</button><h2 id="${t}">${esc(p.title)}</h2>${p.text ? `<p>${esc(p.text)}</p>` : ''}${button ? `<div class="announce-actions">${button}</div>` : ''}</dialog>`
}

/** Hides a bar the reader closed before the page draws. Ids are [a-z0-9-] only */
export const announceCss = (barId: string | null) =>
  (barId ? `:root[data-dismissed~="a-${barId}"] #hb-a-${barId}{display:none}\n` : '') +
  `.announce{position:relative;display:flex;align-items:center;justify-content:center;gap:12px;min-height:44px;padding:8px 52px;background:var(--h-bg-subtle);border-bottom:1px solid var(--h-border);color:var(--h-text);font-size:var(--h-text-base);line-height:1.45;text-align:center}
.announce[hidden]{display:none}
.announce p{margin:0;max-width:72ch;overflow-wrap:anywhere}
.announce a{color:inherit;font-weight:var(--h-weight-medium);text-decoration-color:color-mix(in srgb,currentColor 40%,transparent);text-underline-offset:3px}
.announce-close{position:absolute;top:50%;right:12px;display:inline-grid;place-items:center;width:var(--h-control);height:var(--h-control);margin-top:calc(var(--h-control) / -2);padding:0;border:0;border-radius:var(--h-radius-sm);background:none;color:var(--h-text-muted);cursor:pointer}
.announce-close svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round}
@media (hover:hover) and (pointer:fine){.announce-close:hover{background:color-mix(in srgb,var(--h-text) 7%,transparent);color:var(--h-text)}}
.announce-close:focus-visible{outline:none;box-shadow:var(--site-focus-ring)}
dialog.announce-pop{width:min(400px,calc(100vw - 32px));padding:24px;border:0;border-radius:var(--h-radius-xl,14px);background:var(--h-surface-elevated);color:var(--h-text);box-shadow:var(--h-shadow-lg),0 0 0 1px var(--h-border)}
dialog.announce-pop::backdrop{background:var(--h-overlay)}
dialog.announce-pop:focus-visible{outline:none}
.announce-pop .announce-close{top:12px;right:12px;margin-top:0}
.announce-pop h2{margin:0 36px 6px 0;text-wrap:balance;font-size:var(--h-text-lg,18px);font-weight:var(--h-weight-medium);line-height:1.35;letter-spacing:-.01em}
.announce-pop p{margin:0;color:var(--h-text-muted);font-size:var(--h-text-md,15px);line-height:1.5}
.announce-actions{display:flex;justify-content:flex-end;margin-top:20px}
@media (prefers-reduced-motion:no-preference){dialog.announce-pop[open]{transition:opacity var(--h-dur-2) var(--h-ease),transform var(--h-dur-2) var(--h-ease)}@starting-style{dialog.announce-pop[open]{opacity:0;transform:translateY(4px) scale(.98)}}}
@media (max-width:520px){.announce{padding-inline:16px 52px;text-align:left;justify-content:flex-start}dialog.announce-pop{margin-bottom:16px;margin-top:auto}}
@media (pointer:coarse){.announce-close{width:44px;height:44px;margin-top:-22px;right:4px}.announce-pop .announce-close{top:6px;right:6px;margin-top:0}}
`

/**
 * Closing a bar or popup adds its id to the reader's list (mode.js reads it before
 * the page draws). A popup opens once its delay passes, unless it was closed before.
 * Only on pages that have one.
 */
export const ANNOUNCE_JS = `(function(){var r=document.documentElement,k='hatch-dismissed';function list(){return(r.getAttribute('data-dismissed')||'').split(' ').filter(Boolean)}
function done(id){var l=list();if(l.indexOf(id)<0)l.push(id);l=l.slice(-20);r.setAttribute('data-dismissed',l.join(' '));try{localStorage.setItem(k,l.join(' '))}catch(e){}}
var t=new Date(),today=t.getFullYear()+'-'+('0'+(t.getMonth()+1)).slice(-2)+'-'+('0'+t.getDate()).slice(-2);[].forEach.call(document.querySelectorAll('[data-until]'),function(el){if(el.getAttribute('data-until')<today)el.hidden=true});
document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('[data-dismiss]');if(!b)return;if(b.closest('.announce')){var m=document.getElementById('main');if(m)m.focus({preventScroll:true})}done(b.getAttribute('data-dismiss'));var d=b.closest('dialog');if(d&&d.open&&b.tagName==='BUTTON')d.close()});
var d=document.querySelector('dialog[data-popup]');if(!d||!d.showModal||d.hidden)return;var id=d.getAttribute('data-popup');if(list().indexOf(id)>=0)return;
d.addEventListener('close',function(){done(id)});d.addEventListener('click',function(e){if(e.target!==d)return;var b=d.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)d.close()});
setTimeout(function(){if(!document.querySelector('dialog[open]')){d.showModal();d.focus({preventScroll:true})}},(Number(d.getAttribute('data-delay'))||0)*1000)})();
`

/** Read in mode.js, in the head: what the reader closed, so it stays hidden from the first frame */
export const DISMISSED_JS = `try{var hd=localStorage.getItem('hatch-dismissed');if(hd&&/^[a-z0-9 -]*$/.test(hd))r.setAttribute('data-dismissed',hd)}catch(e){}`
