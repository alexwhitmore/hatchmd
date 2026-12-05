import { type PageNode, pageTree, type RenderContext, type TreeNote, treeFolder } from '@hatch/blocks'
import { parseFrontmatter } from '@hatch/markdown'

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')

/**
 * What a ```pages block lists on a published site: the published notes, by
 * their sidebar name or title, with descriptions, read once when the first
 * block asks. Unlisted notes stay out. Links are from the page's root.
 */
export function sitePageTree(
  notes: readonly { path: string; title: string }[],
  urls: ReadonlyMap<string, string>,
  frontmatter: (path: string) => string,
): (from: string, root: string) => NonNullable<RenderContext['pages']> {
  let list: TreeNote[] | null = null
  let folders: string[] | null = null
  const all = () =>
    (list ??= notes.flatMap((x) => {
      if (!urls.has(x.path)) return []
      const fm = parseFrontmatter(frontmatter(x.path))
      if (fm.unlisted === true) return []
      const order = typeof fm.order === 'number' ? fm.order : Number(str(fm.order) || NaN)
      return [
        { path: x.path, title: str(fm.sidebar_title) || str(fm.title) || x.title, link: urls.get(x.path) || './', description: str(fm.description), ...(Number.isFinite(order) ? { order } : {}) },
      ]
    }))
  const dirs = () =>
    (folders ??= [
      ...new Set(
        all().flatMap((x) =>
          x.path
            .split('/')
            .slice(0, -1)
            .map((_, i, a) => a.slice(0, i + 1).join('/')),
        ),
      ),
    ])
  return (from, root) => (folder, depth) => {
    const dir = treeFolder(folder, from, dirs())
    if (dir === null) return `No published folder called ${folder.replace(/^\[\[|\]\]$/g, '').trim()}`
    const at = (x: PageNode): PageNode => ({ ...x, link: x.link === null ? null : root + x.link, children: x.children.map(at) })
    return pageTree(all(), dir, depth, from).map(at)
  }
}
