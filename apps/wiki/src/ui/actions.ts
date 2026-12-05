import { importFiles, type InputFile, writeImport, writeZip } from '@hatch/import'
import { isHiddenPath, pagesOf } from '@hatch/vault'
import { go, routeHref, type Session } from './state.ts'

/** Run a change; if it fails, the page says so instead of nothing happening */
export function attempt(s: Session, p: Promise<unknown>, what: string): void {
  p.catch((e: unknown) => s.fail(e, what))
}

/** A new page as a draft under a collection or page, opened at once with its title ready to type */
export async function newPage(s: Session, parent: string, template?: string) {
  const path = await s.wiki.createPage(parent, { by: s.me || 'Someone', draft: true, template })
  go({ kind: 'page', path })
  // What you write, you follow: comments on it and changes to it reach your inbox
  if (s.cloud.canWrite('.hatch/wiki/inbox/')) void s.wiki.inbox.followAlong(s.me, path).catch(() => {})
}

function save(data: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** The page's text as a Markdown file, saved by the browser */
export async function download(s: Session, path: string) {
  save(await s.wiki.vault.read(path), path.slice(path.lastIndexOf('/') + 1), 'text/markdown')
}

/**
 * A collection, or a page with its sub-pages, as a .zip of Markdown files and
 * pictures, laid out as in the vault: any Markdown app (or another wiki) opens it
 */
export async function downloadZip(s: Session, place: string) {
  const v = s.wiki.vault
  const folder = place.endsWith('.md') ? pagesOf(place) : place
  const top = place.endsWith('.md') ? place : `${place}.md`
  const base = folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/') + 1) : ''
  const paths = [...(v.has(top) ? [top] : []), ...v.allFiles().filter((p) => p.startsWith(`${folder}/`) && !isHiddenPath(p))]
  const files: Record<string, Uint8Array> = {}
  for (const p of paths) files[p.slice(base.length)] = await v.readBinary(p)
  save(writeZip(files) as Uint8Array<ArrayBuffer>, `${folder.slice(base.length)}.zip`, 'application/zip')
}

/** Ask for files (a Notion or Outline export, a .zip, Markdown or HTML files, or a folder) */
export function pickFiles(folder = false): Promise<InputFile[] | null> {
  return new Promise((done) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    if (folder) input.webkitdirectory = true
    else input.accept = '.zip,.md,.markdown,.txt,.html,.htm,.enex'
    const read = async () => {
      const picked = [...(input.files ?? [])]
      const files = await Promise.all(picked.map(async (f) => ({ path: (f.webkitRelativePath || f.name).replace(/\\/g, '/'), data: new Uint8Array(await f.arrayBuffer()) })))
      done(files.length ? files : null)
    }
    input.addEventListener('change', () => void read())
    input.addEventListener('cancel', () => done(null))
    input.click()
  })
}

/** What an import is called: the zip's or folder's name, else the one file's */
function importName(files: InputFile[]): string {
  const first = files[0]!.path
  const top = first.includes('/') ? first.split('/')[0]! : files.length === 1 ? first : 'Imported'
  // Notion and Outline add an id or "Export-" to their export names
  return (
    top
      .replace(/\.(zip|md|markdown|txt|html?|enex)$/i, '')
      .replace(/^Export-[0-9a-f-]+$/i, 'Imported')
      .replace(/\s+[0-9a-f]{32}$/i, '')
      .trim() || 'Imported'
  )
}

/**
 * Pages from elsewhere (Notion, Outline, Confluence HTML, Evernote, any
 * Markdown) become a new collection, with their nesting, links and pictures.
 */
export async function importCollection(s: Session, files: InputFile[]) {
  const result = await importFiles(files)
  if (!result.notes) throw new Error('There were no pages in what you picked. Pick a .zip export, Markdown or HTML files, or a folder of them')
  const folder = await writeImport(s.wiki.vault, importName(files), result)
  // The collection's overview note, as a new collection has
  if (!s.wiki.vault.has(`${folder}.md`)) await s.wiki.vault.write(`${folder}.md`, '')
  go({ kind: 'collection', folder })
}

/**
 * The pages on the web as a static site (Hatch's docs layout), ready for any
 * host: Cloudflare Pages, Vercel, Netlify, or Hatch's own. Only `publish: true`
 * pages are in it, never drafts or the rest of the wiki
 */
export async function downloadSite(s: Session) {
  const site = await s.site.build()
  if (!site.pages.length) throw new Error('No pages are on the web yet. Choose Share, then Public on the web, on a page first')
  save(writeZip(Object.fromEntries(site.files)) as Uint8Array<ArrayBuffer>, `${s.wiki.info().name} site.zip`, 'application/zip')
}

/** The page's clean address, for teammates who open the same wiki */
export function copyLink(path: string): Promise<void> {
  return navigator.clipboard.writeText(new URL(routeHref({ kind: 'page', path }), location.origin).href)
}
