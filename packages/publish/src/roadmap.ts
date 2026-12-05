import { esc } from '@hatch/text'
import type { Page } from './templates.ts'

/**
 * Roadmap sites: every published note with a `status` property is an item,
 * shown on a board by status. Visitors upvote items (one vote per browser,
 * counted by the Hatch server), and the owner's app copies the counts into
 * each note's `votes` property. Dated notes make up the changelog.
 *
 * Two ideas that are really one: give the duplicate `merged: "[[Other idea]]"`.
 * It leaves the board, its page points to the other one, and its votes count
 * toward the other one (a person who voted for both counts once).
 */

const ROADMAP_COLUMNS = ['Under review', 'Planned', 'In progress', 'Done']

export interface RoadmapItem {
  /** Public id for votes: a hash of the note's path, so the path itself isn't published */
  key: string
  page: Page
  status: string
  votes: number
  /** The item this one was merged into */
  mergedInto?: RoadmapItem
  /** Keys of the items merged into this one */
  merged?: string[]
}

/** Most items one item can take in, so a vote count stays one cheap query */
const MAX_MERGED = 50

/**
 * Merge duplicates: `target` names the note an item was merged into. Chains
 * (A into B, B into C) end at the last item, and a loop merges nothing.
 */
export function mergeItems(items: RoadmapItem[], target: (item: RoadmapItem) => string | null): void {
  const byPath = new Map(items.map((i) => [i.page.path, i]))
  const direct = new Map<RoadmapItem, RoadmapItem>()
  for (const it of items) {
    const t = byPath.get(target(it) ?? '')
    if (t && t !== it) direct.set(it, t)
  }
  for (const it of items) {
    let to = direct.get(it)
    const seen = new Set([it])
    while (to && direct.has(to) && !seen.has(to)) {
      seen.add(to)
      to = direct.get(to)
    }
    if (!to || seen.has(to) || direct.has(to)) continue
    if ((to.merged ??= []).length >= MAX_MERGED) continue
    it.mergedInto = to
    to.merged.push(it.key)
  }
}

/** An item's public key. Give a note an `id` property to keep its votes when it's renamed or moved. */
export async function itemKey(path: string, id?: unknown): Promise<string> {
  const basis = typeof id === 'string' && id.trim() ? `id:${id.trim()}` : path
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`hatch-roadmap:${basis}`)))
  return Array.from(h.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('')
}

function roadmapColumns(items: RoadmapItem[], configured?: string[]): string[] {
  const base = configured?.length ? configured : ROADMAP_COLUMNS
  const extra = [...new Set(items.map((i) => i.status))].filter((s) => !base.some((b) => b.toLowerCase() === s.toLowerCase()))
  return [...base, ...extra].filter((c) => items.some((i) => i.status.toLowerCase() === c.toLowerCase()) || base.includes(c))
}

const voteButton = (item: RoadmapItem, root: string, hosted: boolean) =>
  hosted
    ? `<form class="vote" method="post" action="${root}__vote"><input type="hidden" name="item" value="${item.key}"><button type="submit" data-item="${item.key}"${item.merged?.length ? ` data-merged="${item.merged.join(' ')}"` : ''} aria-label="Upvote ${esc(item.page.title)}, ${item.votes} ${item.votes === 1 ? 'vote' : 'votes'}" aria-pressed="false"><span aria-hidden="true">▲</span><span class="count">${item.votes}</span></button></form>`
    : `<span class="vote-count" aria-label="${item.votes} votes"><span aria-hidden="true">▲</span> ${item.votes}</span>`

export function roadmapBoard(items: RoadmapItem[], root: string, hosted: boolean, columns?: string[]): string {
  if (!items.length) return '<p class="empty">Nothing on the roadmap yet.</p>'
  const cols = roadmapColumns(items, columns)
  return `<div class="roadmap" role="list">${cols
    .map((c) => {
      const list = items.filter((i) => i.status.toLowerCase() === c.toLowerCase()).sort((a, b) => b.votes - a.votes || a.page.title.localeCompare(b.page.title))
      return `<div class="rm-col" role="listitem" aria-labelledby="rm-${esc(c.replace(/\W+/g, '-'))}"><h2 id="rm-${esc(c.replace(/\W+/g, '-'))}">${esc(c)} <small>${list.length}</small></h2><ul>${list
        .map(
          (i) =>
            `<li class="rm-card">${voteButton(i, root, hosted)}<a href="${root}${i.page.url}"><span class="rm-title">${esc(i.page.title)}</span>${i.page.description ? `<span class="rm-desc">${esc(i.page.description.slice(0, 140))}</span>` : ''}</a></li>`,
        )
        .join('')}</ul>${list.length ? '' : '<p class="rm-empty">Nothing here yet</p>'}</div>`
    })
    .join('')}</div>`
}

/** On an item's page: follow it by email, to hear when its status changes */
export function roadmapFollow(item: RoadmapItem, root: string): string {
  return `<section class="subscribe rm-follow" aria-labelledby="rm-follow-h"><h2 id="rm-follow-h">Follow this idea</h2><p>Get an email when its status changes. You can stop with one click.</p><form method="post" action="${root}__follow"><input type="hidden" name="item" value="${item.key}"><label class="hp" aria-hidden="true">Leave this empty <input name="website" tabindex="-1" autocomplete="off"></label><input type="email" name="email" required autocomplete="email" placeholder="you@example.com" aria-label="Email address"><button type="submit">Follow</button></form></section>`
}

export function roadmapItemHead(item: RoadmapItem, root: string, hosted: boolean): string {
  if (item.mergedInto)
    return `<div class="rm-item-head"><span class="chip">Merged</span><p class="rm-merged">Merged into <a href="${root}${item.mergedInto.page.url}">${esc(item.mergedInto.page.title)}</a>, where its votes now count.</p></div>`
  return `<div class="rm-item-head"><span class="chip">${esc(item.status)}</span>${voteButton(item, root, hosted)}</div>`
}

/** The items people can vote on and follow, for the server (it emails followers when a status changes). A merged item's key rides on the item it went into. */
export function roadmapJson(items: RoadmapItem[], updates = false): string {
  return JSON.stringify({
    ...(updates ? { updates: true } : {}),
    items: items.map((i) => ({ key: i.key, title: i.page.title, status: i.status, url: i.page.url, ...(i.merged?.length ? { merged: i.merged } : {}) })),
  })
}

/** Most items the embed shows: the top of the list, not the whole board */
const EMBED_ITEMS = 8

/**
 * embed.html: the most-voted items that aren't done yet, for another site to
 * show in an iframe. Read only (votes need the site's own cookie, which an
 * iframe on another site doesn't get), so each item links out to its page.
 */
export function roadmapEmbed(items: RoadmapItem[], title: string, columns?: string[]): string {
  const done = (s: string) => /^(done|shipped|released|complete[d]?)$/i.test(s)
  const cols = roadmapColumns(items, columns).map((c) => c.toLowerCase())
  const rank = (i: RoadmapItem) => cols.indexOf(i.status.toLowerCase())
  // Most votes first; on a tie, the one further along
  const open = items.filter((i) => !i.mergedInto && !done(i.status)).sort((a, b) => b.votes - a.votes || rank(b) - rank(a) || a.page.title.localeCompare(b.page.title))
  const list = open.slice(0, EMBED_ITEMS)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<meta name="hatch-root" content="">
<title>${esc(title)}</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="site.css">
</head>
<body class="rm-embed">
<main>
${list.length ? `<ul class="rm-embed-list">${list.map((i) => `<li><span class="vote-count"><span aria-hidden="true">▲</span> <span data-count="${i.key}" aria-label="${i.votes} ${i.votes === 1 ? 'vote' : 'votes'}">${i.votes}</span></span><a href="${i.page.url}" target="_blank" rel="noopener"><span class="rm-title">${esc(i.page.title)}</span><span class="rm-desc">${esc(i.status)}</span></a></li>`).join('')}</ul>` : '<p class="rm-empty">Nothing on the roadmap yet.</p>'}
<p class="rm-embed-foot"><a href="./" target="_blank" rel="noopener">${open.length > list.length ? `See all ${open.length} on the roadmap` : 'See the roadmap'}</a></p>
</main>
<script src="roadmap.js" defer></script>
</body>
</html>
`
}

/** Live counts and voting without a page reload. Without it, the buttons are plain forms. */
export const ROADMAP_JS = `(()=>{const root=document.querySelector('meta[name=hatch-root]')?.content||'';let mine=[];try{const m=JSON.parse(localStorage.getItem('hatch-votes')||'[]');if(Array.isArray(m))mine=m.filter(x=>typeof x==='string')}catch{}const btns=[...document.querySelectorAll('.vote button[data-item]')];const keys=b=>[b.dataset.item,...(b.dataset.merged||'').split(' ').filter(Boolean)];const paint=(b,n)=>{const on=keys(b).some(k=>mine.includes(k));b.setAttribute('aria-pressed',on);if(n!=null){b.querySelector('.count').textContent=n;b.setAttribute('aria-label',b.getAttribute('aria-label').replace(/, \\d+ votes?$/,', '+n+(n===1?' vote':' votes')))}};btns.forEach(b=>paint(b));fetch(root+'__votes').then(r=>r.ok?r.json():null).then(c=>{if(!c)return;btns.forEach(b=>paint(b,c[b.dataset.item]||0));document.querySelectorAll('[data-count]').forEach(e=>{const n=c[e.dataset.count]||0;e.textContent=n;e.setAttribute('aria-label',n+(n===1?' vote':' votes'))})}).catch(()=>{});btns.forEach(b=>b.closest('form').addEventListener('submit',async e=>{e.preventDefault();const id=b.dataset.item,on=keys(b).some(k=>mine.includes(k));try{const r=await fetch(root+'__vote',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded','accept':'application/json'},body:'item='+id+(on?'&undo=1':''),credentials:'same-origin'});if(!r.ok){if(r.status===404||r.status===403){b.disabled=true;b.title='Voting is off on this site'}return}const j=await r.json();mine=on?mine.filter(x=>!keys(b).includes(x)):[...mine,id];try{localStorage.setItem('hatch-votes',JSON.stringify(mine))}catch{}document.querySelectorAll('.vote button[data-item="'+id+'"]').forEach(x=>paint(x,j.count))}catch{}}))})();`

export const ROADMAP_CSS = `
.roadmap{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin:0 0 24px;align-items:start}
.rm-col{background:var(--h-bg-subtle);border:1px solid var(--h-border);border-radius:var(--h-radius-xl);padding:8px}
.rm-col h2{display:flex;align-items:center;gap:6px;margin:4px 6px 10px;font-size:var(--h-text-base);font-weight:var(--h-weight-medium)}
.rm-col h2 small{color:var(--h-text-faint);font-size:var(--h-text-ui);font-weight:var(--h-weight-medium);font-variant-numeric:tabular-nums}
.rm-col ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.rm-card{display:flex;gap:10px;align-items:flex-start;padding:10px;border-radius:var(--h-radius);background:var(--h-surface-elevated);border:1px solid var(--h-border)}
.rm-card a{display:flex;flex-direction:column;gap:2px;min-width:0;text-decoration:none;color:var(--h-text)}
.rm-title{font-weight:var(--h-weight-medium);font-size:var(--h-text-base);line-height:1.35}
.rm-card a:hover .rm-title{color:var(--h-link)}
.rm-desc{font-size:var(--h-text-ui);color:var(--h-text-muted);line-height:1.45}
.rm-empty{margin:4px 6px 6px;font-size:var(--h-text-ui);color:var(--h-text-faint)}
.vote{margin:0;flex:none}
.vote button{flex-direction:column;gap:1px;width:36px;height:auto;min-height:40px;padding:4px 0;color:var(--h-text-muted);font-size:var(--h-text-sm);font-variant-numeric:tabular-nums}
.vote button[aria-pressed=true]{background:var(--h-accent-soft);color:var(--h-accent-text);box-shadow:inset 0 0 0 1px var(--h-accent-border)}
.vote button[aria-pressed=true]:focus-visible{box-shadow:inset 0 0 0 1px var(--h-accent-border),var(--site-focus-ring)}
.vote-count{flex:none;width:36px;text-align:center;font-size:var(--h-text-sm);font-weight:var(--h-weight-medium);color:var(--h-text-muted)}
.rm-item-head{display:flex;align-items:center;gap:12px;margin:12px 0 0}
.rm-embed{min-height:0}
.rm-embed main{padding:4px}
.rm-embed-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.rm-embed-list li{display:flex;gap:10px;align-items:center;padding:8px 10px;border-radius:var(--h-radius);background:var(--h-surface-elevated);border:1px solid var(--h-border)}
.rm-embed-list a{display:flex;flex-direction:column;gap:2px;min-width:0;text-decoration:none;color:var(--h-text)}
.rm-embed-list a:hover .rm-title{color:var(--h-link)}
.rm-embed-foot{margin:10px 2px 0;font-size:var(--h-text-ui)}
.rm-follow{max-width:none;margin:32px 0 0;padding:20px 0 0;border-top:1px solid var(--h-border);text-align:left}
.rm-follow form{margin:0}
.rm-merged{margin:0;font-size:var(--h-text-ui);color:var(--h-text-muted)}
@media(max-width:760px){.roadmap{grid-template-columns:minmax(0,1fr)}}
@media(pointer:coarse){.vote button{width:44px;min-height:44px}.vote-count{width:44px}.rm-card a,.rm-embed-list a{min-height:44px;justify-content:center}}
`
