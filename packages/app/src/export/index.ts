import { collectionChart, findCollection, parseBase } from '@hatch/bases'
import { loadSketch, parseBlock } from '@hatch/blocks'
import { renderMermaidSvg } from '@hatch/editor'
import { type Block, parseDocument, parseFrontmatter } from '@hatch/markdown'
import { collectionTable, isDeck, mathToMathml, slideTitle, splitSlides, stripComments } from '@hatch/publish'
import { esc, type RenderHooks, renderBlocks, safeUrl, sectionOf } from '@hatch/text'
import { isImagePath } from '@hatch/vault'
import { saveFile } from '../saveFile.ts'
import type { PresentDeck } from '../present.ts'
import type { Store } from '../store.ts'
import { vaultFiles } from '../vaultFiles.ts'
import { docxBytes, type DocxImage, imageInfo } from './docx.ts'

/**
 * Export the open note as a Word document or a PDF. The heavy parts (the
 * `docx` library, the print page) load only when someone asks for them.
 */

export type ExportKind = 'docx' | 'pdf'

const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

/** A note's name as a file name every system accepts */
export const exportFileName = (title: string, ext: string) =>
  `${
    title
      .replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\.+$/, '')
      .slice(0, 120) || 'Note'
  }.${ext}`

/** Every block in a note, including those inside quotes, lists and tabs */
function walk(blocks: Block[], visit: (b: Block) => void) {
  for (const b of blocks) {
    visit(b)
    if (b.type === 'quote') walk(b.children, visit)
    else if (b.type === 'list') for (const it of b.items) walk(it.children, visit)
    else if (b.type === 'code' && ['tabs', 'steps', 'columns'].includes(b.lang.toLowerCase()))
      for (const t of parseBlock(b.lang.toLowerCase(), b.text).tabs)
        walk(
          parseDocument(t.body).blocks.map((x) => x.block),
          visit,
        )
  }
}

/** The note being exported: its text as it is on screen right now */
async function openNote(store: Store): Promise<{ path: string; title: string; markdown: string } | null> {
  const vault = store.state.vault
  const path = store.state.activePath
  if (!vault || !path || !path.endsWith('.md')) return null
  const title = vault.get(path)?.name ?? path.split('/').pop()!.replace(/\.md$/, '')
  // The editor has edits that may not be saved yet
  const markdown = store.editor ? store.editor.getMarkdown() : await vault.fs.readText(path)
  return { path, title, markdown }
}

/** Read the collections a note's charts draw from, so charts can be built without waiting */
async function loadCollections(store: Store, path: string, blocks: Block[]): Promise<NonNullable<RenderHooks['collection']>> {
  const vault = store.state.vault!
  const texts = new Map<string, string>()
  const wanted = new Set<string>()
  walk(blocks, (b) => {
    if (b.type !== 'code' || b.lang.toLowerCase() !== 'chart') return
    const target = parseBlock('chart', b.text).data.collection
    const file = typeof target === 'string' ? findCollection(vault, target, path) : null
    if (file) wanted.add(file)
  })
  await Promise.all(
    [...wanted].map(async (file) =>
      vault.fs.readText(file).then(
        (t) => texts.set(file, t),
        () => undefined,
      ),
    ),
  )
  return (target, o) => {
    const file = findCollection(vault, target, path)
    const text = file ? texts.get(file) : undefined
    if (text === undefined) return `No collection called ${target}`
    try {
      const files = vaultFiles(vault, store.state.indexVersion)
      return collectionChart(
        parseBase(text),
        { files, self: files.find((f) => f.path === path) ?? null, resolve: (t, from) => vault.resolveLink(t, from), backlinks: (p) => vault.backlinks(p).map((b) => b.note.path) },
        o,
      )
    } catch (e) {
      return `The collection can't be read: ${(e as Error).message}`
    }
  }
}

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif' }

/** An image's bytes from the vault, by the path or name a note uses for it */
async function readImage(store: Store, notePath: string, src: string): Promise<{ data: Uint8Array; type: string } | null> {
  const vault = store.state.vault!
  let clean = src.replace(/^\.\//, '')
  try {
    clean = decodeURIComponent(clean)
  } catch {}
  const resolved = vault.resolveLink(clean, notePath) ?? vault.resolveLink(src, notePath)
  if (!resolved || !isImagePath(resolved)) return null
  try {
    return { data: await vault.readBinary(resolved), type: MIME[resolved.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream' }
  } catch {
    return null
  }
}

/** Word can't show WebP, SVG or AVIF: the browser redraws those as PNG */
async function toPng(data: Uint8Array, type: string): Promise<DocxImage | null> {
  if (typeof document === 'undefined') return null
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type }))
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('unreadable image'))
      img.src = url
    })
    // An SVG without a size of its own gets a sensible one
    const width = img.naturalWidth || 800
    const height = img.naturalHeight || 600
    const scale = Math.min(1, 2400 / width)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/png')
    })
    if (!blob) return null
    return { data: new Uint8Array(await blob.arrayBuffer()), type: 'png', width, height }
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function docxImage(store: Store, notePath: string, src: string): Promise<DocxImage | null> {
  const file = await readImage(store, notePath, src)
  if (!file) return null
  const info = imageInfo(file.data)
  return info ? { data: file.data, ...info } : toPng(file.data, file.type)
}

function dataUrl(data: Uint8Array, type: string): string {
  let bin = ''
  for (let i = 0; i < data.length; i += 0x8000) bin += String.fromCharCode(...data.subarray(i, i + 0x8000))
  return `data:${type};base64,${btoa(bin)}`
}

async function mermaidSvgs(blocks: Block[]): Promise<Map<string, string>> {
  const svgs = new Map<string, string>()
  walk(blocks, (b) => {
    if (b.type === 'code' && b.lang === 'mermaid') svgs.set(b.text, '')
  })
  for (const src of svgs.keys()) {
    try {
      svgs.set(src, await renderMermaidSvg(src))
    } catch {
      // A diagram that can't be drawn prints as its source
    }
  }
  return svgs
}

/** Export the open note. Says what happened in a toast */
export async function exportNote(store: Store, kind: ExportKind): Promise<void> {
  const note = await openNote(store)
  if (!note) {
    store.notify('Open a note to export it.')
    return
  }
  try {
    const blocks = parseDocument(note.markdown).blocks.map((b) => b.block)
    const collection = await loadCollections(store, note.path, blocks)
    await loadSketch()
    if (kind === 'docx') {
      const bytes = await docxBytes(note.markdown, { title: note.title, image: (src) => docxImage(store, note.path, src), collection })
      const name = exportFileName(note.title, 'docx')
      if (await saveFile(store, name, bytes, DOCX_TYPE)) store.notify(`Saved ${name}`)
      return
    }
    const { notePage, printPage } = await import('./pdf.ts')
    const svgs = await mermaidSvgs(blocks)
    const first = blocks[0]
    const html = await notePage(blocks, {
      title: note.title,
      showTitle: !(first?.type === 'heading' && first.level === 1),
      image: async (src) => {
        const file = await readImage(store, note.path, src)
        return file ? dataUrl(file.data, file.type) : null
      },
      math: mathToMathml,
      mermaid: (src) => svgs.get(src) || null,
      collection,
    })
    const name = exportFileName(note.title, 'pdf')
    if (store.platform.savePdf) {
      try {
        if (await store.platform.savePdf(name, html)) store.notify(`Saved ${name}`)
        return
      } catch {
        // Fall back to the print dialog, which can also save a PDF
      }
    }
    await printPage(html)
  } catch (e) {
    store.notify(`Couldn't export this note: ${(e as Error).message}`, 'error')
  }
}

/**
 * Present the open note as slides: each `---` starts a slide and `Note:`
 * starts its speaker notes. Everything is drawn before the presenter opens,
 * pictures included, so it never shows a slide half done.
 */
export async function presentNote(store: Store, start = 0): Promise<void> {
  const note = await openNote(store)
  if (!note) {
    store.notify('Open a note to present it.')
    return
  }
  try {
    const deck = await buildDeck(store, note)
    if (!deck.slides.length) {
      store.notify('This note has nothing to show yet. Write something, and start each slide with a --- line.')
      return
    }
    store.set({ presenting: { ...deck, start: Math.min(start, deck.slides.length - 1) } })
  } catch (e) {
    store.notify(`Couldn't present this note: ${(e as Error).message}`, 'error')
  }
}

/** The ![[note]] embeds in some blocks: the paragraphs that are only an embed of something that isn't a picture */
function embedsIn(blocks: Block[]): string[] {
  const out: string[] = []
  walk(blocks, (b) => {
    const only = b.type === 'paragraph' && b.content.length === 1 ? b.content[0]! : null
    if (only?.type === 'wikilink' && only.embed && !isImagePath(only.target.split('|')[0]!.split('#')[0]!.trim())) out.push(only.target.split('|')[0]!.trim())
  })
  return out
}

/**
 * Read the notes and collections a deck embeds, two levels deep as on a
 * published site, so the slides can be drawn without waiting.
 */
async function loadEmbeds(store: Store, from: string, blocks: Block[]): Promise<Map<string, string>> {
  const vault = store.state.vault!
  const texts = new Map<string, string>()
  let level = [{ from, blocks }]
  for (let depth = 0; depth < 2 && level.length; depth++) {
    const next: typeof level = []
    await Promise.all(
      level.flatMap(({ from: f, blocks: bs }) =>
        embedsIn(bs).map(async (target) => {
          const path = vault.resolveLink(target.split('#')[0]!, f)
          if (!path || texts.has(path) || !/\.(md|base)$/.test(path)) return
          texts.set(path, '')
          const text = await vault.fs.readText(path).catch(() => null)
          if (text === null) return void texts.delete(path)
          texts.set(path, path.endsWith('.md') ? stripComments(text) : text)
          if (path.endsWith('.md')) next.push({ from: path, blocks: parseDocument(texts.get(path)!).blocks.map((b) => b.block) })
        }),
      ),
    )
    level = next
  }
  return texts
}

/** The open note's slides, drawn as the presenter draws them. Null when no note is open */
export async function noteDeck(store: Store): Promise<PresentDeck | null> {
  const note = await openNote(store)
  return note ? buildDeck(store, note) : null
}

/** Everything a deck's slides need drawn, read before drawing starts */
async function prepareDeck(store: Store, note: { path: string; markdown: string }) {
  const vault = store.state.vault!
  // %% comments %% are private notes to self, as on a published site
  const blocks = parseDocument(stripComments(note.markdown)).blocks.map((b) => b.block)
  const slides = splitSlides(blocks)
  const [collection, svgs, embedded] = await Promise.all([
    loadCollections(store, note.path, blocks),
    mermaidSvgs(blocks),
    loadEmbeds(
      store,
      note.path,
      slides.flatMap((s) => s.blocks),
    ),
  ])
  const files = vaultFiles(vault, store.state.indexVersion)
  // A collection as a table. Its rows are names here, not links: presenting stays on the slides
  const table = (src: string, from: string) =>
    collectionTable(
      src,
      { files, self: files.find((f) => f.path === from) ?? null, resolve: (t, f) => vault.resolveLink(t, f), backlinks: (p) => vault.backlinks(p).map((b) => b.note.path) },
      () => '',
    )?.replace(/<a href="">([^<]*)<\/a>/g, '$1') ?? null
  /** The blocks an embed shows: a whole note, or the part under one heading. A deck's speaker notes stay out */
  const embedBlocks = (target: string, from: string): { path: string; blocks: Block[] } | null => {
    const [t, hash] = target.split('#') as [string, string | undefined]
    const path = vault.resolveLink(t, from)
    const text = path ? embedded.get(path) : undefined
    if (!path || !text || path === note.path || !path.endsWith('.md')) return null
    const doc = parseDocument(text)
    const other = doc.blocks.map((b) => b.block)
    const part = sectionOf(isDeck(parseFrontmatter(doc.frontmatter)) ? splitSlides(other).flatMap((sl) => sl.blocks) : other, hash)
    return part ? { path, blocks: part } : null
  }
  const assets: string[] = []
  let depth = 0
  const hooksFor = (from: string): RenderHooks => ({
    // Web links open in the browser. Links to notes are plain text: presenting stays on the slides
    link: (target) => (/^https?:\/\//i.test(target) && safeUrl(target) ? target : null),
    asset: (src) => {
      const at = assets.indexOf(src)
      return `hatch-asset://${at < 0 ? assets.push(src) - 1 : at}`
    },
    math: mathToMathml,
    mermaid: (src) => svgs.get(src) || null,
    collection,
    base: (src) => table(src, from),
    // ![[Other note]] and ![[Other note#Heading]] show that note's text, and ![[Tasks.base]] its table
    embed: (target) => {
      if (depth >= 2) return null
      const path = vault.resolveLink(target.split('#')[0]!, from)
      if (path?.endsWith('.base')) {
        const text = embedded.get(path)
        return text ? table(text, from) : null
      }
      const part = embedBlocks(target, from)
      if (!part) return null
      depth++
      try {
        return renderBlocks(part.blocks, hooksFor(part.path), [], new Map())
          .replace(/ id="[^"]*"/g, '')
          .replace(/<a class="anchor"[^>]*>#<\/a>/g, '')
      } finally {
        depth--
      }
    },
    webEmbeds: 'link',
  })
  // Pictures go in as data, so nothing loads while a slide is on screen
  const withImages = async (html: string[]) => {
    const urls = await Promise.all(
      assets.map(async (src) => {
        const file = await readImage(store, note.path, src).catch(() => null)
        return file ? dataUrl(file.data, file.type) : null
      }),
    )
    return html.map((h) =>
      h.replace(/<img src="hatch-asset:\/\/(\d+)"([^>]*)>/g, (_, i: string, rest: string) => {
        const url = urls[Number(i)]
        return url ? `<img src="${esc(url)}"${rest.replace(' loading="lazy"', '')}>` : ''
      }),
    )
  }
  return { slides, hooks: hooksFor(note.path), withImages, table, embedBlocks, embedded }
}

async function buildDeck(store: Store, note: { path: string; title: string; markdown: string }): Promise<PresentDeck> {
  const vault = store.state.vault!
  await loadSketch()
  const { slides, hooks, withImages } = await prepareDeck(store, note)
  const ids = new Map<string, number>()
  const drawn = slides.map((s) => ({
    html: renderBlocks(s.blocks, hooks, [], ids),
    notes: s.notes.length ? renderBlocks(s.notes, hooks, [], ids) : '',
    layout: s.layout,
    title: slideTitle(s),
    part: s.part,
  }))
  const html = await withImages(drawn.flatMap((d) => [d.html, d.notes]))
  const title = (vault.get(note.path)?.frontmatter.title as string | undefined) || note.title
  return { path: note.path, title: String(title), slides: drawn.map((d, i) => ({ ...d, html: html[i * 2]!, notes: html[i * 2 + 1]! })) }
}

const PPTX_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'

/**
 * Export the open note as slides: a PowerPoint file (which Keynote and
 * Google Slides open too) or a PDF with one slide on each page. Speaker notes
 * go in the PowerPoint file's notes, and never in the PDF.
 */
export async function exportDeck(store: Store, kind: 'pptx' | 'pdf'): Promise<void> {
  const note = await openNote(store)
  if (!note) {
    store.notify('Open a note to export its slides.')
    return
  }
  try {
    if (kind === 'pdf') {
      const deck = await buildDeck(store, note)
      if (!deck.slides.length) {
        store.notify('This note has nothing to show yet. Write something, and start each slide with a --- line.')
        return
      }
      const { deckPage, fitDeckPage, printPage } = await import('./pdf.ts')
      const html = await fitDeckPage(deckPage(deck))
      const name = exportFileName(deck.title, 'pdf')
      if (store.platform.savePdf) {
        try {
          if (await store.platform.savePdf(name, html)) store.notify(`Saved ${name}`)
          return
        } catch {
          // Fall back to the print dialog, which can also save a PDF
        }
      }
      await printPage(html)
      return
    }
    const vault = store.state.vault!
    const prep = await prepareDeck(store, note)
    if (!prep.slides.length) {
      store.notify('This note has nothing to show yet. Write something, and start each slide with a --- line.')
      return
    }
    const [{ deckPptx }, { drawHtml }] = await Promise.all([import('./pptx.ts'), import('./draw.ts')])
    const title = String((vault.get(note.path)?.frontmatter.title as string | undefined) || note.title)
    const bytes = await deckPptx({
      title,
      slides: prep.slides,
      picture: async (src) => {
        const img = await docxImage(store, note.path, src)
        return img ? { data: dataUrl(img.data, MIME[img.type]!), width: img.width, height: img.height } : null
      },
      drawing: async (b) => {
        const [html] = await prep.withImages([renderBlocks([b], prep.hooks, [], new Map())])
        return drawHtml(html!)
      },
      embed: (target) => prep.embedBlocks(target, note.path)?.blocks ?? null,
      table: (src) => {
        const html = prep.table(src, note.path)
        if (!html) return null
        const doc = new DOMParser().parseFromString(html, 'text/html')
        return [...doc.querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('th, td')].map((c) => c.textContent ?? ''))
      },
    })
    const name = exportFileName(title, 'pptx')
    if (await saveFile(store, name, bytes, PPTX_TYPE)) store.notify(`Saved ${name}`)
  } catch (e) {
    store.notify(`Couldn't export these slides: ${(e as Error).message}`, 'error')
  }
}
