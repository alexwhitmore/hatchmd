import { basename, dirname, extname, joinPath, mapOutsideCode, normalizePath, sanitizeName, stripExt, type Vault } from '@hatch/vault'
import { find, htmlToMarkdown, parseHtml, textContent } from './html.ts'
import { importDocsSite, looksLikeDocsSite, type DocsSiteSettings } from './docs.ts'
import { md5 } from './md5.ts'
import { isZip, readZip } from './zip.ts'
import { defaultLayout, OTHER_SHEET_EXT, readCsvFile, readXlsx, SHEET_EXT, sheetFiles, parseCsv, type Sheet, type SheetLayout } from './sheets.ts'

export { htmlToMarkdown, parseHtml, type HNode } from './html.ts'
export { readZip, writeZip, isZip } from './zip.ts'
export { importDocsSite, mdxToMarkdown, type DocsSiteSettings } from './docs.ts'
export { csvField, csvLine, type CsvRows, editRow, replaceRows, rowCells, rowText } from './csvBytes.ts'
export { findCsv, foldedText, matchCsv, sortCsv, sortCsvBy } from './csvView.ts'
export { type CsvShape, reshapeCsv } from './csvShape.ts'
/** Whether these files are spreadsheets only, so the app can read them off the page's thread */
export const isSheetImport = (paths: string[]) => paths.length > 0 && paths.every((p) => SHEET_EXT.has(extname(p)) || OTHER_SHEET_EXT.has(extname(p)))
export {
  csvRowStarts,
  csvSeparator,
  fetchGoogleSheet,
  googleSheetDownload,
  LAYOUT_ROWS,
  parseCsv,
  readCsv,
  readCsvFile,
  readXlsx,
  sheetFiles,
  sheetRows,
  SheetError,
  type Cell,
  type Sheet,
  type SheetLayout,
} from './sheets.ts'

export type ImportSource = 'notion' | 'evernote' | 'html' | 'markdown' | 'docs' | 'sheet'

export interface InputFile {
  /** Path as picked or as inside a zip, forward slashes */
  path: string
  data: Uint8Array
}

export interface ImportResult {
  source: ImportSource
  /** Vault-relative paths inside the destination folder */
  files: Map<string, Uint8Array>
  notes: number
  attachments: number
  warnings: string[]
  /** A docs site's settings (logo, color, header links), with paths inside the import */
  site?: DocsSiteSettings
  /** Spreadsheets: what was read, so the layout can change before writing (see `sheetImport`) */
  sheets?: { sheets: Sheet[]; name: string; layout: SheetLayout; warnings: string[] }
  /** The files once the destination folder is known, when they name it (collections filter by folder) */
  place?(folder: string): Map<string, Uint8Array> | Promise<Map<string, Uint8Array>>
}

const enc = new TextEncoder()
const dec = new TextDecoder()
const NOTE_EXT = new Set(['md', 'markdown', 'txt'])
const HTML_EXT = new Set(['html', 'htm'])
const SKIP_FILE = /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db)(\/|$)/

/** Unpack zips (Notion nests them) and drop OS litter. */
export async function expand(files: InputFile[]): Promise<InputFile[]> {
  const out: InputFile[] = []
  for (const f of files) {
    if (SKIP_FILE.test(f.path)) continue
    // An .xlsx is a zip too, but it's one file
    if (SHEET_EXT.has(extname(f.path))) out.push(f)
    else if (extname(f.path) === 'zip' || isZip(f.data)) {
      const inner = await Promise.all(readZip(f.data).map(async (e) => ({ path: e.name, data: await e.read() })))
      out.push(...(await expand(inner)))
    } else out.push(f)
  }
  return out
}

/** Guess what kind of export this is. */
export function detect(files: InputFile[]): ImportSource {
  if (files.some((f) => extname(f.path) === 'enex')) return 'evernote'
  if (looksLikeDocsSite(files.map((f) => f.path))) return 'docs'
  if (files.some((f) => / [0-9a-f]{32}(\.\w+)?$/.test(stripExt(basename(f.path)) + '.' + extname(f.path)) || / [0-9a-f]{32}$/.test(stripExt(basename(f.path))))) return 'notion'
  if (isSheetImport(files.map((f) => f.path))) return 'sheet'
  if (files.some((f) => HTML_EXT.has(extname(f.path))) && !files.some((f) => NOTE_EXT.has(extname(f.path)))) return 'html'
  return 'markdown'
}

export async function importFiles(input: InputFile[], source?: ImportSource): Promise<ImportResult> {
  const files = await expand(input)
  const kind = source ?? detect(files)
  if (kind === 'evernote') return importEvernote(files)
  if (kind === 'sheet') return importSheets(files)
  if (kind === 'docs') {
    const docs = importDocsSite(files)
    if (docs) return { source: 'docs', ...docs }
    return importTree(files, 'markdown')
  }
  return importTree(files, kind)
}

/** Write an import into a new folder in the vault. Returns the folder. */
export async function writeImport(vault: Vault, folderName: string, result: ImportResult): Promise<string> {
  const folder = vault.freePath(sanitizeName(folderName).replace(/^\.+/, '').trim() || 'Imported')
  const out = new Map<string, string | Uint8Array>()
  for (const [p, data] of result.place ? await result.place(folder) : result.files) {
    const path = joinPath(folder, p)
    // Only new files inside the new folder: a crafted name ("..") never reaches a note that's already there
    if (!path.startsWith(`${folder}/`)) throw new Error(`"${p}" is outside the import`)
    out.set(path, extname(path) === 'md' ? dec.decode(data) : data)
  }
  // All at once: one index update, not one per file
  await vault.writeNew(out)
  return folder
}

// ---------------------------------------------------------------------------
// Folder-shaped exports: Notion (Markdown or HTML), saved HTML, Markdown folders

const NOTION_ID = / ?[0-9a-f]{32}$/
const cleanSegment = (seg: string) => {
  const ext = extname(seg)
  const stem = ext ? seg.slice(0, -(ext.length + 1)) : seg
  const clean = stem.replace(NOTION_ID, '').trim() || 'Untitled'
  return ext ? `${clean}.${ext}` : clean
}

function commonRoot(paths: string[]): string {
  if (!paths.length) return ''
  const first = paths[0]!.split('/')
  let n = first.length - 1
  for (const p of paths) {
    const parts = p.split('/')
    let i = 0
    while (i < n && parts[i] === first[i]) i++
    n = i
  }
  return first.slice(0, n).join('/')
}

function safeDecode(s: string) {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

async function importTree(all: InputFile[], source: ImportSource): Promise<ImportResult> {
  const warnings: string[] = []
  const root = commonRoot(all.map((f) => normalizePath(f.path)))
  const rel = (p: string) => normalizePath(p).slice(root ? root.length + 1 : 0)
  const files = all.map((f) => ({ ...f, path: rel(f.path) }))
  const isNote = (p: string) => NOTE_EXT.has(extname(p)) || HTML_EXT.has(extname(p)) || (source === 'notion' && extname(p) === 'csv')
  const notion = source === 'notion'

  // 1. New paths. Notes become .md; attachments that sit in a page's folder
  //    move to "<Page>.assets/", Hatch's place for a note's files.
  const original = new Set(files.map((f) => f.path))
  const pageFolders = new Set(files.filter((f) => isNote(f.path)).map((f) => stripExt(f.path)))
  const taken = new Set<string>()
  const map = new Map<string, string>()
  const claim = (p: string) => {
    let out = p
    const ext = extname(p)
    for (let i = 1; taken.has(out.toLowerCase()); i++) out = `${ext ? p.slice(0, -(ext.length + 1)) : p} ${i}${ext ? '.' + ext : ''}`
    taken.add(out.toLowerCase())
    return out
  }
  // notes first so they get the clean names
  for (const f of [...files].sort((a, b) => Number(isNote(b.path)) - Number(isNote(a.path)) || a.path.localeCompare(b.path))) {
    const segs = f.path.split('/')
    const clean = notion ? segs.map(cleanSegment) : segs
    let next: string
    if (isNote(f.path)) {
      next = clean.join('/').replace(/\.(markdown|txt|html?|csv)$/i, '.md')
    } else {
      const dir = dirname(f.path)
      // the attachment's folder is a page's folder: use that page's .assets
      if ((dir && pageFolders.has(dir) && original.has(dir + '.md')) || (dir && pageFolders.has(dir) && original.has(dir + '.html'))) {
        const cleanDir = notion ? dir.split('/').map(cleanSegment).join('/') : dir
        next = `${cleanDir}.assets/${basename(clean.join('/'))}`
      } else next = clean.join('/')
    }
    map.set(f.path, claim(next))
  }

  // Unique note names can be linked by name, like Obsidian; others by path
  const nameCount = new Map<string, number>()
  for (const [o, n] of map) if (isNote(o)) nameCount.set(basename(stripExt(n)).toLowerCase(), (nameCount.get(basename(stripExt(n)).toLowerCase()) ?? 0) + 1)
  const wikiName = (notePath: string) => {
    const name = basename(stripExt(notePath))
    return (nameCount.get(name.toLowerCase()) ?? 0) > 1 ? stripExt(notePath) : name
  }
  const relTo = (fromNote: string, target: string) => {
    const a = dirname(fromNote).split('/').filter(Boolean)
    const b = target.split('/')
    let i = 0
    while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++
    return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/')
  }
  const resolve = (from: string, href: string): string | null => {
    if (/^[a-z][\w+.-]*:/i.test(href) || href.startsWith('#')) return null
    const clean = safeDecode(href.split('#')[0]!.split('?')[0]!)
    try {
      const p = joinPath(dirname(from), clean)
      return map.has(p) ? p : null
    } catch {
      return null
    }
  }

  const out = new Map<string, Uint8Array>()
  let notes = 0
  let attachments = 0
  const dataUris = new Map<string, number>()

  for (const f of files) {
    const to = map.get(f.path)!
    if (!isNote(f.path)) {
      out.set(to, f.data)
      attachments++
      continue
    }
    notes++
    const linkFix = {
      link: (href: string, _text: string) => {
        const hit = resolve(f.path, href)
        if (!hit) return { href }
        const target = map.get(hit)!
        return isNote(hit) ? { wiki: wikiName(target) } : { href: relTo(to, target) }
      },
      image: (src: string, _alt: string) => {
        if (src.startsWith('data:')) {
          // Inline images (Apple Notes, OneNote) become real files
          const m = /^data:image\/(\w+)[^,]*?(;base64)?,(.*)$/s.exec(src)
          if (!m) return null
          const bytes = m[2] ? Uint8Array.from(atob(m[3]!), (c) => c.charCodeAt(0)) : enc.encode(safeDecode(m[3]!))
          const n = (dataUris.get(to) ?? 0) + 1
          dataUris.set(to, n)
          const ext = m[1] === 'jpeg' ? 'jpg' : m[1] === 'svg+xml' ? 'svg' : m[1]
          const file = `${stripExt(to)}.assets/image-${n}.${ext}`
          out.set(file, bytes)
          attachments++
          return relTo(to, file)
        }
        const hit = resolve(f.path, src)
        if (hit) return relTo(to, map.get(hit)!)
        return src
      },
    }

    let md: string
    const text = dec.decode(f.data)
    if (HTML_EXT.has(extname(f.path))) {
      const doc = parseHtml(text)
      const title = textContent(find(doc, (n) => n.tag === 'title') ?? { tag: '#text', attrs: {}, children: [], text: '' }).trim()
      // Notion's HTML puts page properties in a table we can't map cleanly; keep it as a table
      md = htmlToMarkdown(doc, linkFix)
      if (title && !/^#\s/.test(md)) md = `# ${title}\n\n${md}`
    } else if (extname(f.path) === 'csv') {
      const rows = parseCsv(text.replace(/^\uFEFF/, ''))
      const head = rows.shift() ?? []
      const rowPages = new Map<string, string>()
      // Notion: each row is also a page in "<Database>/"
      const dbDir = stripExt(f.path)
      for (const [o, n] of map) if (dirname(o) === dbDir && isNote(o)) rowPages.set(basename(stripExt(n)).toLowerCase(), n)
      const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')
      const lines = [`# ${basename(stripExt(to))}`, '', `| ${head.map(cell).join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`]
      for (const r of rows) {
        const first = r[0] ?? ''
        const page = rowPages.get(first.trim().toLowerCase())
        lines.push(`| ${[page ? `[[${wikiName(page)}\\|${cell(first)}]]` : cell(first), ...r.slice(1).map(cell)].join(' | ')} |`)
      }
      md = lines.join('\n') + '\n'
    } else {
      md = mapOutsideCode(text, (s) =>
        s.replace(/(!?)\[([^\]\n]*)\]\(([^)\s]+)(\s+"[^"]*")?\)/g, (m, bang: string, label: string, href: string) => {
          if (bang) {
            const fixed = linkFix.image(href, label)
            return fixed === href ? m : `![${label}](${fixed!.replace(/ /g, '%20')})`
          }
          const r = linkFix.link(href, label)
          if ('wiki' in r) return label && label !== r.wiki ? `[[${r.wiki}|${label}]]` : `[[${r.wiki}]]`
          return r.href === href ? m : `[${label}](${r.href.replace(/ /g, '%20')})`
        }),
      )
    }
    out.set(to, enc.encode(md))
  }
  if (!notes) warnings.push('No notes found. Hatch imports Markdown, HTML, Notion exports and Evernote .enex files.')
  return { source, files: out, notes, attachments, warnings }
}

// ---------------------------------------------------------------------------
// Evernote .enex

const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'application/pdf': 'pdf',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'text/plain': 'txt',
}

const tagText = (xml: string, tag: string) => {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(xml)
  return m ? m[1]!.replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1') : null
}
const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
const enDate = (s: string | null) => {
  const m = s && /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(s.trim())
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null
}

async function importEvernote(files: InputFile[]): Promise<ImportResult> {
  const out = new Map<string, Uint8Array>()
  const warnings: string[] = []
  let notes = 0
  let attachments = 0
  const taken = new Set<string>()
  const claim = (p: string) => {
    let o = p
    for (let i = 1; taken.has(o.toLowerCase()); i++) o = `${stripExt(p)} ${i}.${extname(p)}`
    taken.add(o.toLowerCase())
    return o
  }
  for (const f of files) {
    if (extname(f.path) !== 'enex') continue
    // One folder per notebook when several .enex files are imported
    const notebook = files.filter((x) => extname(x.path) === 'enex').length > 1 ? stripExt(basename(f.path)) + '/' : ''
    const xml = dec.decode(f.data)
    for (const nm of xml.matchAll(/<note>([\s\S]*?)<\/note>/g)) {
      const note = nm[1]!
      const title = decodeXml(tagText(note, 'title') ?? 'Untitled').trim() || 'Untitled'
      const path = claim(`${notebook}${sanitizeName(title) || 'Untitled'}.md`)
      const assets = `${stripExt(path)}.assets`
      // Resources are matched to <en-media hash="..."> by the MD5 of their bytes
      const byHash = new Map<string, { file: string; mime: string }>()
      for (const rm of note.matchAll(/<resource>([\s\S]*?)<\/resource>/g)) {
        const r = rm[1]!
        const b64 = (tagText(r, 'data') ?? '').replace(/\s+/g, '')
        if (!b64) continue
        let bytes: Uint8Array
        try {
          bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
        } catch {
          warnings.push(`${title}: an attachment could not be read`)
          continue
        }
        const mime = (tagText(r, 'mime') ?? '').trim()
        const given = decodeXml(tagText(r, 'file-name') ?? '').trim()
        const name = sanitizeName(given) || `attachment-${byHash.size + 1}.${MIME_EXT[mime] ?? 'bin'}`
        const file = claim(`${assets}/${extname(name) ? name : `${name}.${MIME_EXT[mime] ?? 'bin'}`}`)
        out.set(file, bytes)
        attachments++
        byHash.set(md5(bytes), { file, mime })
      }
      const content = tagText(note, 'content') ?? ''
      const html = content.includes('<en-note') ? content : decodeXml(content)
      // <en-media> becomes an <img> (or a link for other files) before conversion
      const withMedia = html.replace(/<en-media\b([^>]*?)\/?>(?:<\/en-media>)?/g, (_m, attrs: string) => {
        const hash = /hash="([0-9a-f]+)"/i.exec(attrs)?.[1]?.toLowerCase()
        const res = hash ? byHash.get(hash) : undefined
        if (!res) return ''
        const rel = res.file.slice(dirname(path) ? dirname(path).length + 1 : 0)
        return res.mime.startsWith('image/') ? `<img src="${rel}" alt="">` : `<a href="${rel}">${basename(res.file)}</a>`
      })
      // Evernote checklists
      const checks = withMedia.replace(/<en-todo\s+checked="true"\s*\/?>(<\/en-todo>)?/g, '[x] ').replace(/<en-todo[^>]*\/?>(<\/en-todo>)?/g, '[ ] ')
      let body = htmlToMarkdown(checks).trim()
      body = body.replace(/^(\s*)\\?\[([ x])\\?\] /gm, '$1- [$2] ')
      const tags = [...note.matchAll(/<tag>([\s\S]*?)<\/tag>/g)].map((t) => decodeXml(t[1]!).trim().replace(/\s+/g, '-'))
      const created = enDate(tagText(note, 'created'))
      const sourceUrl = tagText(note, 'source-url')
      const fm = [created && `created: ${created}`, tags.length && `tags: [${tags.join(', ')}]`, sourceUrl && `source: ${decodeXml(sourceUrl).trim()}`].filter(Boolean)
      const md = `${fm.length ? `---\n${fm.join('\n')}\n---\n\n` : ''}# ${title}\n\n${body}\n`
      out.set(path, enc.encode(md))
      notes++
    }
  }
  if (!notes) warnings.push('No notes found in the .enex file.')
  return { source: 'evernote', files: out, notes, attachments, warnings }
}

// ---------------------------------------------------------------------------
// Spreadsheets: Excel, CSV, TSV (Google Sheets arrive as .xlsx, see sheets.ts)

/** Name for an import of these files: the workbook's, or "Spreadsheets" for several */
const bookName = (files: InputFile[]) => (files.length === 1 ? stripExt(basename(files[0]!.path)) : 'Spreadsheets')

/** Spreadsheet files as an import. Exported for the app's worker, which runs it off the page's thread */
export async function importSheets(files: InputFile[], name = bookName(files)): Promise<ImportResult> {
  const sheets: Sheet[] = []
  const warnings: string[] = []
  for (const f of files) {
    const ext = extname(f.path)
    const stem = stripExt(basename(f.path))
    if (OTHER_SHEET_EXT.has(ext)) {
      warnings.push(`${basename(f.path)}: open it and save it as .xlsx (Excel workbook), then import that.`)
      continue
    }
    if (ext === 'csv' || ext === 'tsv') {
      sheets.push(readCsvFile(f.data, stem, ext))
      continue
    }
    try {
      const book = await readXlsx(f.data)
      // Several workbooks: each tab is named after its workbook too
      sheets.push(...(files.length > 1 ? book.map((s) => ({ ...s, name: book.length > 1 ? `${stem} ${s.name}` : stem })) : book))
    } catch (e) {
      warnings.push(`${basename(f.path)}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return sheetImport({ sheets, name, layout: defaultLayout(sheets), warnings })
}

/** Spreadsheets as an import, in a layout. Call again with another layout to switch */
export function sheetImport(read: { sheets: Sheet[]; name: string; layout: SheetLayout; warnings?: string[] }): ImportResult {
  const out = sheetFiles(read.sheets, read.layout, read.name)
  const all = [...(read.warnings ?? []), ...out.warnings]
  if (!out.notes && !all.length) all.push('No rows found. The first row with anything in it is read as the column names.')
  const csv = read.layout === 'csv'
  return { source: 'sheet', files: out.files, notes: csv ? 0 : out.notes, attachments: csv ? out.notes : 0, warnings: all, sheets: { ...read, warnings: read.warnings ?? [] }, place: out.place }
}

/** A downloaded workbook (a Google Sheet, say) as an import */
export function importWorkbook(data: Uint8Array, name: string): Promise<ImportResult> {
  return importSheets([{ path: `${name}.xlsx`, data }], name)
}
