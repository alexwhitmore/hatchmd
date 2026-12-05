import type { KeySpec } from './defs.ts'

/**
 * Parts of a published site a component can stand in for, and the values the
 * site gives it. A component that says `part: toc` may only use these keys, so
 * every key it has gets filled. Picked in site.json's `parts` (docs/site-templates.md)
 */
export const SITE_PARTS = {
  toc: {
    label: 'On this page',
    help: 'The list of a page’s headings',
    keys: { title: 'The words "On this page"', items: 'One per heading' },
    items: { title: 'The heading’s words', link: 'Its address, like #setup', level: '2 or 3' },
  },
  posts: {
    label: 'Post lists',
    help: 'The list of posts on the home page, the Posts page and tag pages',
    keys: { items: 'One per post, newest first' },
    items: { title: 'The post’s title', link: 'Its address', date: 'Its date, like 2026-06-14 (may be empty)', description: 'Its description (may be empty)', tags: 'Its tags, a list' },
  },
  pager: {
    label: 'Older and Newer',
    help: 'The links under a post to the posts before and after it',
    keys: {
      prevTitle: 'The older post’s title (empty on the oldest)',
      prevLink: 'Its address',
      nextTitle: 'The newer post’s title (empty on the newest)',
      nextLink: 'Its address',
      title: 'This page’s title',
      markdown: 'This page as Markdown (docs sites only)',
    },
    items: {},
  },
  landing: {
    label: 'Home page part',
    help: 'A part of a docs home page, named in landing.parts',
    keys: {
      title: 'The site’s or home note’s title',
      description: 'The home note’s description',
      actions: 'The home note’s buttons',
      sections: 'One per section of the docs',
      llms: 'The address of llms.txt',
    },
    items: { label: 'A button’s or section’s name', url: 'Its address', text: 'A section’s description', count: 'How many pages a section holds' },
  },
} as const satisfies Record<string, { label: string; help: string; keys: Record<string, string>; items: Record<string, string> }>
/** A part of a site page a component can stand in for (a key of SITE_PARTS) */
export type SitePart = keyof typeof SITE_PARTS
/** True when the value names one of SITE_PARTS */
export const isSitePart = (v: unknown): v is SitePart => typeof v === 'string' && Object.hasOwn(SITE_PARTS, v)

/** What's wrong with a component's `part:`, or null: one of SITE_PARTS, with only the keys that part gives */
export function partProblem(raw: unknown, keys: readonly KeySpec[]): string | null {
  if (!isSitePart(raw)) return `"part" should be one of ${Object.keys(SITE_PARTS).join(', ')}`
  const spec = SITE_PARTS[raw]
  const gives = (m: Record<string, string>) => Object.keys(m).join(', ') || 'nothing'
  for (const k of keys) {
    if (!Object.hasOwn(spec.keys, k.name)) return `"${k.name}" isn't something the ${raw} part gives. It gives ${gives(spec.keys)}`
    for (const i of k.itemKeys ?? []) if (!Object.hasOwn(spec.items, i.name)) return `"${k.name}.${i.name}" isn't something the ${raw} part gives. Each item has ${gives(spec.items)}`
  }
  return null
}
