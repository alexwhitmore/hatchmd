/**
 * The `pages` block: a folder's notes as a tree of links, like a docs
 * section's own table of contents. Hosts hand `renderBlock` the notes they
 * can link (the vault in the editor, the published pages on a site) and this
 * builds the tree, so both order and label it the same way. The idea is
 * from Fumadocs' DocsCategory and Docusaurus' DocCardList.
 */

/** One note a host can link */
export interface TreeNote {
  /** Its vault path, like Docs/2 Guides/Writing.md */
  path: string
  title: string
  /** Its address, or null when it can't be linked */
  link: string | null
  description?: string
  /** Its `order` property, when it has one */
  order?: number
}

/** One row of the tree: a note, or a folder with its own note's link when it has one */
export interface PageNode {
  title: string
  link: string | null
  description?: string
  children: PageNode[]
}

/** A number in front of a name orders it and is left out of its label: "2 Guides" reads Guides */
const NUMBERED = /^(\d+)[\s._-]+(?=\S)/
const label = (name: string) => name.replace(NUMBERED, '') || name
const rank = (name: string) => (NUMBERED.test(name) ? Number(NUMBERED.exec(name)![1]) : Infinity)
const stem = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '')

/** A folder's own note: index, README, or one named like the folder */
const isFolderNote = (path: string, folder: string) => {
  const s = stem(path).toLowerCase()
  return s === 'index' || s === 'readme' || s === label(folder.slice(folder.lastIndexOf('/') + 1)).toLowerCase() || s === folder.slice(folder.lastIndexOf('/') + 1).toLowerCase()
}

/**
 * The tree under `folder` (a vault folder path, '' for the top), `depth`
 * levels deep. The note showing the block (`self`) and the folder's own note
 * are left out. Folders come in among the notes by their number, then
 * `order`, then name, as a docs sidebar orders them.
 */
export function pageTree(notes: TreeNote[], folder: string, depth: number, self?: string): PageNode[] {
  const base = folder.replace(/\/+$/, '')
  const prefix = base ? `${base}/` : ''
  const build = (dir: string, prefix: string, level: number): PageNode[] => {
    const here = notes.filter((n) => n.path.startsWith(prefix))
    type Row = { sort: [number, number, string]; node: PageNode }
    const rows: Row[] = []
    const folders = new Set<string>()
    for (const n of here) {
      const rest = n.path.slice(prefix.length)
      const slash = rest.indexOf('/')
      if (slash >= 0) {
        folders.add(rest.slice(0, slash))
        continue
      }
      if (n.path === self || (dir && isFolderNote(n.path, dir))) continue
      rows.push({
        sort: [rank(stem(n.path)), n.order ?? Infinity, n.title.toLowerCase()],
        node: { title: n.title, link: n.link, ...(n.description ? { description: n.description } : {}), children: [] },
      })
    }
    for (const name of folders) {
      const sub = `${prefix}${name}/`
      const own = notes.find((n) => n.path.startsWith(sub) && !n.path.slice(sub.length).includes('/') && isFolderNote(n.path, sub.slice(0, -1)))
      const children = level < depth ? build(sub.slice(0, -1), sub, level + 1) : []
      // A folder with nothing to link is left out
      if (!own?.link && !children.length) continue
      rows.push({
        sort: [rank(name), own?.order ?? Infinity, label(name).toLowerCase()],
        node: { title: label(name), link: own && own.path !== self ? own.link : null, ...(own?.description ? { description: own.description } : {}), children },
      })
    }
    return rows.sort((a, b) => a.sort[0] - b.sort[0] || a.sort[1] - b.sort[1] || a.sort[2].localeCompare(b.sort[2])).map((r) => r.node)
  }
  return build(base, prefix, 1)
}

/** The folder a `pages` block names (`[[Guides]]`, Guides/, Docs/Guides), as a vault folder path, or null when none matches */
export function treeFolder(target: string, from: string, folders: readonly string[]): string | null {
  const t = target
    .trim()
    .replace(/^\[\[|\]\]$/g, '')
    .split('|')[0]!
    .replace(/^\.?\/+|\/+$/g, '')
  const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : ''
  if (!t) return dir
  const near = dir ? `${dir}/${t}` : t
  if (folders.includes(near)) return near
  if (folders.includes(t)) return t
  // A folder of that name, under the note's own folder first, then anywhere, the shortest path first
  const lower = t.toLowerCase()
  return (
    folders
      .filter((f) => f.toLowerCase() === lower || f.toLowerCase().endsWith(`/${lower}`) || label(f.slice(f.lastIndexOf('/') + 1)).toLowerCase() === lower)
      .sort((a, b) => Number(!a.startsWith(`${dir}/`)) - Number(!b.startsWith(`${dir}/`)) || a.length - b.length)[0] ?? null
  )
}
