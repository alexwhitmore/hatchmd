// The search dialog on published sites. Built into SEARCH_JS by
// scripts/build-site-search.mjs: run it after changing this file or @hatch/search.
import { SearchIndex, snippet } from '@hatch/search'

/** One entry in search.json: title, URL, description, text, and the page a docs section is on */
interface Page {
  t: string
  u: string
  d: string
  b: string
  p?: string
  /** Unlisted or a changelog entry: found, but after the rest */
  x?: 1
}

const btn = document.querySelector<HTMLButtonElement>('.search-open')
if (btn) {
  const root = btn.dataset.root ?? ''
  let pages: Page[] | null = null
  let index = new SearchIndex()
  let loading: Promise<void> | null = null
  // Fetched once, then indexed in slices so typing never waits on a long task. A failed fetch tries again next time
  const load = () =>
    (loading ??= fetch(`${root}search.json`)
      .then((r) => (r.ok ? (r.json() as Promise<Page[]>) : Promise.reject(new Error(String(r.status)))))
      .then(async (all) => {
        const next = new SearchIndex()
        for (let i = 0; i < all.length; i++) {
          const p = all[i]!
          next.set({ id: String(i), title: p.t, body: `${p.d} ${p.b}`, path: p.u })
          if (i % 400 === 399)
            await new Promise<void>((r) => {
              setTimeout(r)
            })
        }
        index = next
        pages = all
        if (d.open) draw()
      })
      .catch(() => {
        loading = null
      }))
  const d = document.createElement('dialog')
  d.className = 'search'
  d.setAttribute('aria-label', 'Search')
  const ic = (p: string) => `<svg class="i" viewBox="0 0 16 16" aria-hidden="true">${p}</svg>`
  const PAGE = ic('<path d="M9 2.5H4.75a.75.75 0 0 0-.75.75v9.5c0 .41.34.75.75.75h6.5a.75.75 0 0 0 .75-.75V5.5z"/><path d="M9 2.5v3h3"/>')
  const HASH = ic('<path d="M6 2.5 4.5 13.5M11.5 2.5 10 13.5M2.5 6h11M2 10.5h11"/>')
  d.innerHTML = `<div class="search-box"><label class="search-input">${ic('<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/>')}<input type="text" enterkeyhint="search" autocomplete="off" spellcheck="false" placeholder="Search" aria-label="Search" role="combobox" aria-expanded="true" aria-controls="sr" aria-autocomplete="list"><button type="button" class="search-close" aria-label="Close search">Cancel</button></label><p class="search-group" id="sr-h"></p><ul id="sr" role="listbox" aria-labelledby="sr-h"></ul></div><div class="search-foot" aria-hidden="true"><span><kbd>↵</kbd>Go to page</span><span><kbd>↑</kbd><kbd>↓</kbd>Move</span><span><kbd>esc</kbd>Close</span></div>`
  document.body.append(d)
  const input = d.querySelector('input')!
  const list = d.querySelector('ul')!
  const head = d.querySelector('.search-group')!
  let sel = 0
  let items: { p: Page; snip: string }[] = []
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
  // One highlighted row: keys move it and scroll it into view, the pointer moves it without scrolling
  const mark = (scroll: boolean) => {
    list.querySelectorAll('[role=option]').forEach((a, i) => a.setAttribute('aria-selected', String(i === sel)))
    input.setAttribute('aria-activedescendant', items.length ? `sr${sel}` : '')
    if (scroll) list.querySelector(`#sr${sel}`)?.scrollIntoView({ block: 'nearest' })
  }
  const draw = () => {
    const q = input.value.trim()
    if (!pages) items = []
    else if (!q)
      items = pages
        .filter((p) => !p.p)
        .slice(0, 8)
        .map((p) => ({ p, snip: p.d }))
    else {
      // A page whose title is the query comes before sections named the same, and unlisted pages come last
      const want = q.toLowerCase()
      const rank = (p: Page) => (p.x ? 2 : p.t.toLowerCase() === want ? (p.p ? 1 : 0) : 1)
      items = index
        .search(q, { limit: 24 })
        .map((h, i) => ({ h, i, p: pages![Number(h.id)]! }))
        .sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i)
        .slice(0, 12)
        .map(({ h, p }) => ({ p, snip: snippet(p.b, h.words, 120) || p.d }))
    }
    sel = Math.min(sel, Math.max(0, items.length - 1))
    head.textContent = items.length ? (q ? 'Results' : 'Pages') : ''
    // Still arriving: the list stays empty rather than saying there's nothing
    list.innerHTML = !pages
      ? ''
      : items.length
        ? items
            .map(
              (r, i) =>
                `<li><a role="option" id="sr${i}" href="${root}${r.p.u}" aria-selected="false">${r.p.p ? HASH : PAGE}<span><span class="search-t">${esc(r.p.t)}</span>${r.p.p || r.snip ? `<small>${r.p.p ? `<b>${esc(r.p.p)}</b>${r.snip ? ' · ' : ''}` : ''}${esc(r.snip)}</small>` : ''}</span></a></li>`,
            )
            .join('')
        : '<li class="search-none">No results</li>'
    mark(false)
  }
  // The dialog opens at once. The index is usually there already: it loads when the browser is idle or the button is near
  const open = () => {
    void load()
    d.showModal()
    input.value = ''
    sel = 0
    draw()
    input.focus()
  }
  // The header's button, and the docs home's search field when it has one
  for (const b of document.querySelectorAll<HTMLButtonElement>('.search-open')) {
    b.addEventListener('click', open)
    for (const ev of ['pointerenter', 'focus', 'touchstart']) b.addEventListener(ev, () => void load(), { once: true, passive: true })
  }
  const idle = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 1500))
  idle(() => void load())
  // A result on this page only changes the hash: close, so the page shows
  addEventListener('hashchange', () => {
    if (d.open) d.close()
  })
  list.addEventListener('click', (e) => {
    if ((e.target as Element).closest?.('a, .search-close')) d.close()
  })
  addEventListener('keydown', (e) => {
    const el = document.activeElement as HTMLElement | null
    const typing = !!el && (/input|textarea|select/i.test(el.tagName) || el.isContentEditable)
    if (!d.open && ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing))) {
      e.preventDefault()
      open()
    }
  })
  input.addEventListener('input', () => {
    sel = 0
    draw()
  })
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      // Wraps at either end
      if (items.length) {
        sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
        mark(true)
      }
      e.preventDefault()
    }
    const pick = items[sel]
    // Not the Enter that confirms a word in an input method. Safari sends that one after the composition ends, with key code 229
    const ime: { isComposing?: boolean; keyCode?: number } = e
    if (e.key === 'Enter' && pick && !ime.isComposing && ime.keyCode !== 229) {
      e.preventDefault()
      location.href = root + pick.p.u
    }
  })
  list.addEventListener('pointermove', (e) => {
    const a = (e.target as Element).closest?.('[role=option]')
    if (!a) return
    const i = Number(a.id.slice(2))
    if (i !== sel) {
      sel = i
      mark(false)
    }
  })
  d.addEventListener('click', (e) => {
    if (e.target === d) d.close()
  })
}
