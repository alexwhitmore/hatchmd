// "On this page" on sites: marks the heading you're reading, with the same rules
// as the app's outline (`trackHeadings` in @hatch/toc). Docs sites have `.toc`;
// blogs and portfolios have `[data-toc]` navs, in any of their versions, or a
// component of the vault's own in their place (siteBlocks.ts).
// Built into TOC_JS by `npx tsx scripts/build-site-toc.ts`.
import { trackHeadings } from '@hatch/toc'

// A malformed address (#100%) must not stop the rest of the page's script
const decode = (s: string) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}
const idOf = (a: HTMLAnchorElement) => decode(a.getAttribute('href')!.slice(1))

for (const list of document.querySelectorAll<HTMLElement>('.toc ul, [data-toc]')) {
  const links = [...list.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')]
  if (!links.length) continue
  // One per link, so a link whose heading is missing keeps the rest in line
  const heads = links.map((a) => document.getElementById(idOf(a)))
  // The floating version names the heading you're reading, and "On this page" above the first
  const now = list.querySelector<HTMLElement>('[data-toc-now]')
  const label = now?.textContent ?? ''
  const pop = list.querySelector('details')
  const box = list.closest<HTMLElement>('.toc')
  // A long page's list scrolls inside the column: soft edges say there's more above or below
  const edges = () => {
    if (!box) return
    box.toggleAttribute('data-more-start', box.scrollTop > 1)
    box.toggleAttribute('data-more-end', box.scrollTop + box.clientHeight < box.scrollHeight - 1)
  }
  // The marked section stays in view in the list
  const reveal = (a: HTMLElement) => {
    if (!box) return
    const r = a.getBoundingClientRect()
    const b = box.getBoundingClientRect()
    if (r.top < b.top + 24) box.scrollTop -= b.top + 24 - r.top
    else if (r.bottom > b.bottom - 24) box.scrollTop += r.bottom - (b.bottom - 24)
  }
  const tracker = trackHeadings({
    scroller: window,
    // Under the sticky header, where a heading jumped to rests
    line: 120,
    headings: () => heads,
    onChange: (i) => {
      links.forEach((a, j) => (j === i ? a.setAttribute('aria-current', 'location') : a.removeAttribute('aria-current')))
      if (now) now.textContent = i < 0 || (i === 0 && (heads[0]?.getBoundingClientRect().top ?? 0) > 120) ? label : (links[i]!.textContent ?? label)
      if (links[i]) reveal(links[i])
      edges()
    },
  })
  box?.addEventListener('scroll', edges, { passive: true })
  addEventListener('resize', edges)
  edges()
  // A heading near the end can't scroll to the top: one you jump to stays marked until the page scrolls again
  const pinHash = () => {
    const i = links.findIndex((a) => idOf(a) === decode(location.hash.slice(1)))
    if (i >= 0) tracker.pin(i)
  }
  links.forEach((a, i) =>
    a.addEventListener('click', () => {
      tracker.pin(i)
      if (pop) pop.open = false
    }),
  )
  addEventListener('hashchange', pinHash)
  if (location.hash) pinHash()
  if (pop) {
    // The open list closes with Escape, back on its button, and on a click anywhere else
    pop.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !pop.open) return
      pop.open = false
      pop.querySelector('summary')?.focus()
    })
    // Tabbing past the list closes it too
    pop.addEventListener('focusout', (e) => {
      if (pop.open && !pop.contains(e.relatedTarget as Node | null)) pop.open = false
    })
    document.addEventListener('click', (e) => {
      if (pop.open && !pop.contains(e.target as Node)) pop.open = false
    })
  }
}
