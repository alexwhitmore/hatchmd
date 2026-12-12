import { parsePropertyTypes, PROPERTY_TYPES_PATH, type PropertyType, type PropertyTypes, setPropertyType } from '@hatch/markdown'
import { MoveLog } from './moveLog.ts'
import { SearchIndex, type QueryPart } from '@hatch/search'
import { forgetPropertyNames, parseVaultQuery, searchNotes } from './vaultSearch.ts'
import { basename, dirname, extname, type FileEntry, type FileSystem, joinPath, normalizePath, stripExt } from './fs.ts'
import { SNAPSHOT_VERSION, type LinkFixes, type SearchHit, type TreeNode, type VaultEvent, type VaultSnapshot } from './vaultTypes.ts'
import { type LinkIndex, type NoteMeta, type Resolved, escapeChar, indexNote, mapOutsideCode, nameIndexOf, rehome, relativePath, resolveIn, sanitizeName } from './noteIndex.ts'

export { indexNote, mapOutsideCode, sanitizeName, type NoteMeta } from './noteIndex.ts'

export { SNAPSHOT_VERSION, type LinkFixes, type SearchHit, type TreeNode, type VaultEvent, type VaultSnapshot } from './vaultTypes.ts'

/** Until types.json is read */
const NO_TYPES: PropertyTypes = Object.freeze({})

export const isHiddenPath = (path: string) => path.split('/').some((seg) => seg.startsWith('.'))

const HIDDEN = (path: string) => path.split('/').some((seg) => seg.startsWith('.') || seg.endsWith('.assets') || seg === 'node_modules')

/**
 * A wikilink: the opening, the target, and the rest (heading, alias, closing).
 * Inside a table the alias pipe is written `\|`, so the target stops before it.
 */
const WIKILINK = /(!?\[\[)([^\]|#\n]+?)((?:#[^\]|\n]*?)?(?:\\?\|[^\]\n]*)?\]\])/g

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp'])
export const isImagePath = (p: string) => IMAGE_EXT.has(extname(p))

export class Vault {
  readonly fs: FileSystem
  readonly name: string
  private notes = new Map<string, NoteMeta>()
  private files = new Map<string, FileEntry>()
  /** Every folder on disk, so an empty one still shows in the tree */
  private dirs = new Set<string>()
  /** Lowercased search fields per note, computed once per write */
  private index = new SearchIndex()
  /** lowercase basename -> paths, rebuilt lazily when the file set changes */
  private byName: Map<string, string[]> | null = null
  /** target path -> (source path -> link count), maintained incrementally */
  private reverse: Map<string, Map<string, number>> | null = null
  private listeners = new Set<(e: VaultEvent) => void>()
  /** Declared property types from .obsidian/types.json, null until read */
  private types: PropertyTypes | null = null

  private constructor(fs: FileSystem, name: string) {
    this.fs = fs
    this.name = name
    this.moveLog = new MoveLog(fs)
  }

  /** Where renamed and moved files went, so old links still find them (`.hatch/moves.jsonl`) */
  readonly moveLog: MoveLog

  static async open(fs: FileSystem, name = 'Vault'): Promise<Vault> {
    const v = new Vault(fs, name)
    await v.reindex()
    return v
  }

  /**
   * Open from a saved snapshot of the index, without reading the disk, so a
   * large vault shows up at once. Call syncFromDisk() afterwards to pick up
   * anything that changed since the snapshot was taken.
   */
  static fromSnapshot(fs: FileSystem, name: string, snap: VaultSnapshot): Vault | null {
    if (snap?.version !== SNAPSHOT_VERSION || !Array.isArray(snap.files) || !Array.isArray(snap.notes)) return null
    const v = new Vault(fs, name)
    for (const f of snap.files) v.files.set(f.path, f)
    for (const n of snap.notes) if (v.files.has(n.path)) v.setNote(n)
    if (Array.isArray(snap.dirs)) for (const d of snap.dirs) if (typeof d === 'string') v.dirs.add(d)
    return v
  }

  /** The index as plain data, for fromSnapshot. */
  snapshot(): VaultSnapshot {
    return { version: SNAPSHOT_VERSION, files: [...this.files.values()], notes: [...this.notes.values()], dirs: [...this.dirs] }
  }

  async reindex(): Promise<void> {
    const entries = await this.fs.list()
    this.files.clear()
    this.dirs.clear()
    this.notes.clear()
    this.index.clear()
    this.byName = null
    this.reverse = null
    this.caseMap = null
    const mds: FileEntry[] = []
    for (const e of entries) {
      if (e.kind === 'dir') this.dirs.add(e.path)
      if (e.kind !== 'file') continue
      this.files.set(e.path, e)
      if (extname(e.path) === 'md' && !e.path.split('/').some((s) => s.startsWith('.'))) mds.push(e)
    }
    // read in parallel batches: fast on big vaults without exhausting handles
    const BATCH = 64
    for (let i = 0; i < mds.length; i += BATCH) {
      await Promise.all(
        mds.slice(i, i + BATCH).map(async (e) => {
          const text = await this.fs.readText(e.path)
          this.setNote(indexNote(e.path, text, e.mtime, e.size))
        }),
      )
    }
    await this.loadTypes()
  }

  /**
   * Pick up changes made outside this process: re-read only files whose
   * mtime or size changed, add new ones, drop deleted ones.
   */
  async syncFromDisk(): Promise<{ changed: number; removed: number }> {
    const listing = await this.fs.list()
    const entries = listing.filter((e) => e.kind === 'file')
    const dirs = new Set(listing.filter((e) => e.kind === 'dir').map((e) => e.path))
    const seen = new Set<string>()
    let changed = 0
    // A folder made or removed outside (an empty one has no file to give it away)
    let structure = dirs.size !== this.dirs.size || [...dirs].some((d) => !this.dirs.has(d))
    this.dirs = dirs
    const changedPaths: string[] = []
    // Opened from a snapshot (types not read yet), or another app changed them
    let typesTouched = this.types === null
    for (const e of entries) {
      seen.add(e.path)
      const prev = this.files.get(e.path)
      if (!prev) structure = true
      if (prev && prev.mtime === e.mtime && prev.size === e.size) continue
      this.files.set(e.path, e)
      if (e.path === PROPERTY_TYPES_PATH) typesTouched = true
      if (extname(e.path) === 'md' && !e.path.split('/').some((seg) => seg.startsWith('.'))) {
        this.setNote(indexNote(e.path, await this.fs.readText(e.path), e.mtime, e.size))
        changed++
        changedPaths.push(e.path)
      }
    }

    let removed = 0
    const removedPaths: string[] = []
    for (const p of [...this.files.keys()]) {
      if (seen.has(p)) continue
      this.files.delete(p)
      this.notes.delete(p)
      this.index.delete(p)
      removed++
      removedPaths.push(p)
    }
    if (removedPaths.includes(PROPERTY_TYPES_PATH)) typesTouched = true
    const typesChanged = typesTouched && (await this.loadTypes())
    if (structure || removed) this.filesChanged()
    if (changed || removed || structure || typesChanged) this.emit({ type: 'reindexed', changed: changedPaths, removed: removedPaths })
    return { changed, removed }
  }

  on(fn: (e: VaultEvent) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  private emit(e: VaultEvent) {
    for (const fn of this.listeners) fn(e)
  }

  // -- reading --------------------------------------------------------------

  allNotes(): NoteMeta[] {
    return [...this.notes.values()].sort((a, b) => a.path.localeCompare(b.path))
  }
  /** Every file path in the vault, hidden folders excluded */
  /** Every file the index knows, hidden ones too (no disk access) */
  entries(): FileEntry[] {
    return [...this.files.values()]
  }
  allFiles(): string[] {
    return [...this.files.keys()].filter((p) => !isHiddenPath(p)).sort()
  }
  get(path: string): NoteMeta | undefined {
    return this.notes.get(normalizePath(path))
  }
  has(path: string): boolean {
    return this.notes.has(normalizePath(path)) || this.files.has(normalizePath(path))
  }
  read(path: string): Promise<string> {
    return this.fs.readText(normalizePath(path))
  }
  readBinary(path: string): Promise<Uint8Array> {
    return this.fs.readBinary(normalizePath(path))
  }
  recent(limit = 10): NoteMeta[] {
    return [...this.notes.values()].sort((a, b) => b.mtime - a.mtime).slice(0, limit)
  }
  tags(): Map<string, number> {
    const out = new Map<string, number>()
    for (const n of this.notes.values()) for (const t of n.tags) out.set(t, (out.get(t) ?? 0) + 1)
    return out
  }

  /** Folder/note tree, hiding dot folders and per-note attachment folders. */
  tree(): TreeNode[] {
    const root: TreeNode = { name: '', path: '', kind: 'folder', children: [] }
    const folders = new Map<string, TreeNode>([['', root]])
    const folderFor = (path: string): TreeNode => {
      const existing = folders.get(path)
      if (existing) return existing
      const parent = folderFor(dirname(path))
      const node: TreeNode = { name: basename(path), path, kind: 'folder', children: [] }
      parent.children!.push(node)
      folders.set(path, node)
      return node
    }
    for (const n of this.notes.values()) {
      if (HIDDEN(n.path)) continue
      folderFor(n.folder).children!.push({ name: n.name, path: n.path, kind: 'note' })
    }
    for (const p of this.files.keys()) {
      const ext = extname(p)
      const kind = ext === 'canvas' || ext === 'base' ? ext : ext === 'csv' || ext === 'tsv' ? 'sheet' : null
      if (!kind || HIDDEN(p)) continue
      folderFor(dirname(p)).children!.push({ name: stripExt(basename(p)), path: p, kind })
    }
    // Folders with nothing to show in them yet
    for (const d of this.dirs) if (!HIDDEN(d)) folderFor(d)
    const sort = (node: TreeNode) => {
      node.children?.sort((a, b) => ((a.kind === 'folder') === (b.kind === 'folder') ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.kind === 'folder' ? -1 : 1))
      node.children?.forEach(sort)
    }
    sort(root)
    return root.children!
  }

  /**
   * Resolve a wikilink or relative link the way Obsidian does: exact path,
   * then relative to the linking note, then shortest path with that name.
   */
  resolveLink(target: string, from?: string): string | null {
    return resolveIn(this.linkIndex(), target, from)?.path ?? null
  }

  /** The files there are now, for resolving links */
  private linkIndex(): LinkIndex {
    return { has: (p) => this.files.has(p), names: this.nameIndex(), find: (lower) => this.cases().get(lower) }
  }

  private nameIndex(): Map<string, string[]> {
    return (this.byName ??= nameIndexOf(this.files.keys()))
  }

  /** Every resolved outgoing link of a note, with counts. */
  private outgoing(n: NoteMeta): Map<string, number> {
    const out = new Map<string, number>()
    for (const l of n.links) {
      const r = this.resolveLink(l, n.path)
      if (r && r !== n.path) out.set(r, (out.get(r) ?? 0) + 1)
    }
    for (const l of n.embeds) {
      const r = this.resolveLink(l, n.path)
      if (r && r !== n.path) out.set(r, (out.get(r) ?? 0) + 1)
    }
    return out
  }

  private reverseIndex(): Map<string, Map<string, number>> {
    if (this.reverse) return this.reverse
    const rev = new Map<string, Map<string, number>>()
    for (const n of this.notes.values()) this.addLinks(rev, n)
    return (this.reverse = rev)
  }
  private addLinks(rev: Map<string, Map<string, number>>, n: NoteMeta, sign = 1) {
    for (const [target, count] of this.outgoing(n)) {
      let m = rev.get(target)
      if (!m) rev.set(target, (m = new Map<string, number>()))
      const next = (m.get(n.path) ?? 0) + sign * count
      if (next > 0) m.set(n.path, next)
      else m.delete(n.path)
    }
  }

  /** Store a note's metadata and keep the derived indexes in step. */
  private setNote(meta: NoteMeta) {
    const prev = this.notes.get(meta.path)
    if (this.reverse && prev) this.addLinks(this.reverse, prev, -1)
    this.notes.set(meta.path, meta)
    forgetPropertyNames(this.notes)
    this.index.set({ id: meta.path, title: meta.title, body: meta.text, tags: meta.tags, path: meta.path.replace(/\.md$/, '') })
    if (this.reverse) this.addLinks(this.reverse, meta)
  }

  /** The file set changed: names may now resolve differently. */
  private filesChanged() {
    forgetPropertyNames(this.notes)
    this.byName = null
    this.reverse = null
    this.caseMap = null
  }

  /** Notes that link to `path`. */
  backlinks(path: string): { note: NoteMeta; count: number }[] {
    const out: { note: NoteMeta; count: number }[] = []
    for (const [src, count] of this.reverseIndex().get(normalizePath(path)) ?? []) {
      const note = this.notes.get(src)
      if (note) out.push({ note, count })
    }
    return out.sort((a, b) => b.count - a.count || a.note.title.localeCompare(b.note.title))
  }

  /** Property types declared for the whole vault (Obsidian's .obsidian/types.json) */
  propertyTypes(): PropertyTypes {
    // One object until they change: the UI reads this in a store selector
    return this.types ?? NO_TYPES
  }

  /**
   * Declare a property's type for the whole vault, or clear it with undefined.
   * The rest of types.json is kept. A types.json that isn't JSON is the
   * user's to fix, so it's left alone and this returns false.
   */
  async setPropertyType(key: string, type: PropertyType | undefined): Promise<boolean> {
    const text = this.files.has(PROPERTY_TYPES_PATH) ? await this.fs.readText(PROPERTY_TYPES_PATH).catch(() => null) : null
    const next = setPropertyType(text, key, type)
    if (next === null) return false
    if (next !== text) await this.write(PROPERTY_TYPES_PATH, next)
    return true
  }

  /** Read types.json again. True when the types changed */
  private async loadTypes(): Promise<boolean> {
    const text = this.files.has(PROPERTY_TYPES_PATH) ? await this.fs.readText(PROPERTY_TYPES_PATH).catch(() => null) : null
    return this.useTypes(text)
  }

  private useTypes(text: string | null): boolean {
    const next = parsePropertyTypes(text)
    // The same object while nothing changed, so a UI comparing it doesn't redraw. A vault
    // without types.json, read for the first time, hasn't changed either
    if (JSON.stringify(next) === JSON.stringify(this.types ?? {})) {
      this.types ??= next
      return false
    }
    this.types = next
    return true
  }

  /** Index up to `count` notes for search ahead of time. True when the index is complete */
  warmSearch(count = 300): boolean {
    return this.index.warm(count)
  }

  /** Ranked search across titles, paths, tags and text (see @hatch/search), narrowed by filters like `tag:work` */
  search(query: string, limit = 20, typing = false): SearchHit[] {
    return searchNotes(this.notes, this.index, query, limit, typing)
  }
  /** The parts of a search query, filters marked, for coloring them in a search box */
  parseQuery(query: string, typing = false): QueryPart[] {
    return parseVaultQuery(this.notes, query, typing)
  }

  // -- writing --------------------------------------------------------------

  async write(path: string, text: string): Promise<NoteMeta> {
    let p = normalizePath(path)
    if (!this.files.has(p)) {
      // Writing "ideas.md" next to "Ideas.md" would replace it on most disks
      const other = this.findPath(p)
      if (other) throw new Error(`"${other}" already exists`)
      p = this.canonical(p)
    }
    const existed = this.notes.has(p)
    await this.fs.writeText(p, text)
    const prev = this.files.get(p)
    const entry: FileEntry = { path: p, kind: 'file', mtime: Date.now(), size: text.length }
    this.files.set(p, entry)
    if (!prev) this.filesChanged()
    const meta = indexNote(p, text, entry.mtime, entry.size)
    // Only Markdown is a note. Other text files (like .canvas) are just files.
    if (extname(p) === 'md') this.setNote(meta)
    if (p === PROPERTY_TYPES_PATH) this.useTypes(text)
    this.emit(existed || prev ? { type: 'changed', path: p } : { type: 'created', path: p })
    return meta
  }

  /**
   * Write many new files at once (an import): one index update and one event
   * instead of one per file, so 20,000 notes take seconds, not minutes.
   * Refuses, before writing anything, when any path is taken.
   */
  async writeNew(files: Map<string, string | Uint8Array>): Promise<void> {
    const list = [...files].map(([p, data]) => [normalizePath(p), data] as const)
    const seen = new Set<string>()
    for (const [p] of list) {
      const key = p.toLowerCase()
      const other = this.findPath(p)
      if (!p || other || seen.has(key)) throw new Error(`"${other ?? p}" already exists`)
      seen.add(key)
    }
    const now = Date.now()
    const BATCH = 64
    for (let i = 0; i < list.length; i += BATCH) {
      await Promise.all(list.slice(i, i + BATCH).map(([p, data]) => (typeof data === 'string' ? this.fs.writeText(p, data) : this.fs.writeBinary(p, data))))
    }
    for (const [p, data] of list) {
      const size = typeof data === 'string' ? data.length : data.byteLength
      this.files.set(p, { path: p, kind: 'file', mtime: now, size })
      for (let d = dirname(p); d && !this.dirs.has(d); d = dirname(d)) this.dirs.add(d)
      if (typeof data === 'string' && extname(p) === 'md' && !p.split('/').some((s) => s.startsWith('.'))) this.setNote(indexNote(p, data, now, size))
    }
    this.filesChanged()
    this.emit({ type: 'reindexed', changed: list.filter(([p]) => extname(p) === 'md').map(([p]) => p), removed: [] })
  }

  /**
   * Write over a file that isn't a note (a .csv edited in its grid). Notes go
   * through `write`, which indexes them.
   */
  async writeBinary(path: string, data: Uint8Array): Promise<void> {
    const p = normalizePath(path)
    if (!this.files.has(p) || extname(p) === 'md') throw new Error(`"${p}" isn't a file Hatch can write this way`)
    await this.fs.writeBinary(p, data)
    this.files.set(p, { path: p, kind: 'file', mtime: Date.now(), size: data.byteLength })
    this.emit({ type: 'changed', path: p })
  }

  /** Create a note, picking a free name if one is taken. */
  async create(folder: string, title = 'Untitled', body = ''): Promise<NoteMeta> {
    const path = this.freePath(joinPath(folder, `${sanitizeName(title)}.md`))
    return this.write(path, body)
  }

  /** Re-read one note from disk (after an outside change). */
  async refresh(path: string): Promise<NoteMeta | undefined> {
    const p = normalizePath(path)
    const text = await this.fs.readText(p).catch(() => null)
    if (text === null) return undefined
    const meta = indexNote(p, text, Date.now(), text.length)
    this.setNote(meta)
    this.emit({ type: 'changed', path: p })
    return meta
  }

  async remove(path: string): Promise<void> {
    const p = normalizePath(path)
    await this.fs.remove(p)
    this.notes.delete(p)
    this.index.delete(p)
    this.files.delete(p)
    // The folder it was in is still on disk, even if this was its last file
    this.keepDirs(dirname(p))
    for (const d of [...this.dirs]) if (d === p || d.startsWith(p + '/')) this.dirs.delete(d)
    this.filesChanged()
    this.emit({ type: 'deleted', path: p })
  }

  /**
   * After renaming `from` to `to`, rewrite wikilinks in other notes that
   * pointed at `from`, keeping headings and aliases. Returns changed paths.
   * Call with the source notes captured before the rename.
   */
  async updateLinks(sources: string[], from: string, to: string): Promise<string[]> {
    const changed: string[] = []
    const rewrite = this.linkRewriter(from, to)
    for (const src of sources) {
      const path = src === from ? to : src
      const text = await this.read(path).catch(() => null)
      if (text === null) continue
      const next = rewrite(text)
      if (next !== text) {
        await this.write(path, next)
        changed.push(path)
      }
    }
    return changed
  }

  /**
   * A function that points wikilinks at `from` to `to` in a note's text,
   * keeping headings and aliases. Links inside code are left alone.
   */
  linkRewriter(from: string, to: string): (text: string) => string {
    const names = new Set([basename(stripExt(from)), stripExt(from), from].map((n) => n.toLowerCase()))
    // Short name when it is unique, full path otherwise (like Obsidian)
    const target = (this.nameIndex().get(basename(to).toLowerCase())?.length ?? 0) > 1 ? stripExt(to) : basename(stripExt(to))
    const swap = (s: string) => s.replace(WIKILINK, (m, open: string, t: string, rest: string) => (names.has(t.trim().toLowerCase()) ? `${open}${target}${rest}` : m))
    return (text) => mapOutsideCode(text, swap)
  }

  /**
   * Work out which links a set of moves breaks, and how to fix them. Call it
   * BEFORE the files move, with every file that will move (old path to new
   * path). A link that still finds the same file afterwards is left as it is,
   * so `[[Note]]` by name survives a folder rename untouched. One that doesn't
   * is pointed at the new place the way it was written: a wikilink by name
   * stays a name (the full path when the name is shared), a path stays a
   * path, and a Markdown link keeps its kind of path (from the top of the
   * vault, or relative to the note). Headings, aliases and titles
   * are kept, and links inside code are left alone.
   */
  planLinkFixes(moves: ReadonlyMap<string, string>): LinkFixes {
    const beforeFiles = new Set(this.files.keys())
    // Links are fixed after the files have moved: everything here is a copy taken now
    const indexOf = (files: Set<string>, names: Map<string, string[]>): LinkIndex => {
      let cases: Map<string, string> | null = null
      return { has: (p) => files.has(p), names, find: (lower) => (cases ??= new Map([...files].map((p) => [p.toLowerCase(), p]))).get(lower) }
    }
    const before = indexOf(beforeFiles, this.nameIndex())
    const afterFiles = new Set<string>()
    for (const p of beforeFiles) afterFiles.add(moves.get(p) ?? p)
    const after = indexOf(afterFiles, nameIndexOf(afterFiles))
    const shared = (path: string) => (after.names.get(basename(path).toLowerCase())?.length ?? 0) > 1

    /** Where a link should point after the move, when what is written no longer gets there */
    const broken = (target: string, source: string, sourceTo: string): { dest: string; how: Resolved['how'] } | null => {
      const hit = resolveIn(before, target, source)
      if (!hit) return null
      const dest = moves.get(hit.path) ?? hit.path
      const then = resolveIn(after, target, sourceTo)
      // A link written as a path has to stay a real path, not fall back to a match by name
      if (then?.path === dest && (hit.how === 'name' || then.how !== 'name')) return null
      return { dest, how: hit.how }
    }

    const fix = (text: string, source: string): string => {
      const sourceTo = moves.get(source) ?? source
      const wiki = (s: string) =>
        s.replace(WIKILINK, (m, open: string, t: string, rest: string) => {
          const target = t.trim()
          const b = broken(target, source, sourceTo)
          if (!b) return m
          // Written as a path, it stays a path. Written as a name, it stays a name while the name is its own.
          let next = (b.how !== 'name' && target.includes('/')) || shared(b.dest) ? b.dest : basename(b.dest)
          if (/\.md$/i.test(next) && !/\.md$/i.test(target)) next = next.slice(0, -3)
          return `${open}${next}${rest}`
        })
      const md = (s: string) =>
        s.replace(/(!?\[(?:[^\]\\\n]|\\.)*\]\()(<[^<>\n]+>|[^\s()]+)((?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?\))/g, (m, open: string, dest: string, rest: string) => {
          const angle = dest.startsWith('<')
          const raw = angle ? dest.slice(1, -1) : dest
          if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('#') || raw.startsWith('//')) return m
          const cut = raw.indexOf('#')
          const href = cut === -1 ? raw : raw.slice(0, cut)
          const b = href ? broken(href, source, sourceTo) : null
          if (!b) return m
          let decoded = href
          try {
            decoded = decodeURI(href)
          } catch {}
          let next = b.how === 'relative' ? relativePath(dirname(sourceTo), b.dest) : b.how === 'exact' || shared(b.dest) ? b.dest : basename(b.dest)
          if (b.how === 'relative' && decoded.startsWith('./') && !next.startsWith('../')) next = `./${next}`
          if (/\.md$/i.test(next) && extname(decoded) === '') next = next.slice(0, -3)
          // A relative path that is also a path from the vault's top means that other file: say ./ then, or the whole path
          if (b.how === 'relative' && resolveIn(after, next, sourceTo)?.path !== b.dest) {
            const here = `./${next}`
            next = !next.startsWith('../') && resolveIn(after, here, sourceTo)?.path === b.dest ? here : extname(decoded) === '' ? b.dest.replace(/\.md$/i, '') : b.dest
          }
          // Written the way the link was: encoded if it was, and always safe inside ( )
          if (!angle) next = decoded !== href ? encodeURI(next).replace(/[()]/g, escapeChar) : next.replace(/[\s()<>%]/g, escapeChar)
          // The heading stays where it was written: inside the angle brackets when the link had them
          const anchor = cut === -1 ? '' : raw.slice(cut)
          return `${open}${angle ? `<${next}${anchor}>` : next + anchor}${rest}`
        })
      return mapOutsideCode(text, (s) => md(wiki(s)))
    }

    // Who to look at: notes that link to something that moves, notes that move themselves,
    // and notes that link to a file sharing its name with one that moves
    const candidates = new Set<string>()
    const was = new Map([...moves].map(([from, to]) => [to, from]))
    for (const [from, to] of moves) {
      if (this.notes.has(from)) candidates.add(from)
      for (const src of this.reverseIndex().get(from)?.keys() ?? []) candidates.add(src)
      // A file with the same name elsewhere: a link to it by name could now find the one that moved
      for (const twin of after.names.get(basename(to).toLowerCase()) ?? []) {
        if (twin !== to)
          for (const src of this.reverseIndex()
            .get(was.get(twin) ?? twin)
            ?.keys() ?? [])
            candidates.add(src)
      }
    }
    const sources: string[] = []
    for (const src of candidates) {
      const n = this.notes.get(src)
      if (!n) continue
      const to = moves.get(src) ?? src
      if ([...n.links, ...n.embeds].some((l) => broken(l.split('#')[0]!, src, to))) sources.push(src)
    }
    return { sources: sources.sort(), fix }
  }

  /**
   * Move a file, or a folder with everything in it, to a new path. The new
   * path must be free. Returns one [from, to] pair for every file that moved.
   * Links are not touched here: see `planLinkFixes`.
   *
   * A folder goes in one step where the file system can do that. Where it
   * can't (the browser's), each file is moved and the old folder removed.
   */
  async move(from: string, to: string): Promise<[string, string][]> {
    const a = normalizePath(from)
    const b = normalizePath(to)
    if (!a || !b) throw new Error('Refusing to move the vault root')
    if (a === b) return []
    const isFile = this.files.has(a)
    if (!isFile && !this.hasFolder(a)) throw new Error(`"${a}" is not in this vault`)
    if (!isFile && b.startsWith(a + '/')) throw new Error("A folder can't be moved into itself")
    const sameButCase = a.toLowerCase() === b.toLowerCase()
    const taken = this.findPath(b)
    if (taken && !sameButCase) throw new Error(`"${taken}" already exists`)
    // Only the capitals differ, but on a disk that tells them apart that can still be another file
    if (sameButCase && (this.files.has(b) || this.dirs.has(b))) throw new Error(`"${b}" already exists`)
    if (sameButCase && !this.fs.movesFolders) {
      // Moved file by file, a path that differs only in capitals could be the same file on the
      // disk underneath, and copying a file onto itself loses it. So it goes by way of another name.
      const via = isFile ? this.freePath(`${a}.moving`) : this.freeFolderPath(dirname(a), `${basename(a)} moving`)
      const first = await this.move(a, via)
      const second = new Map(await this.move(via, b))
      return first.map(([x, y]) => [x, second.get(y) ?? y])
    }
    const under = (p: string) => p === a || p.startsWith(a + '/')
    const there = (p: string) => b + p.slice(a.length)

    let moves: [string, string][]
    let dirs: string[] = []
    /** Sizes and dates of files the index had not seen yet */
    const found = new Map<string, FileEntry>()
    if (isFile) {
      if (dirname(b)) await this.fs.mkdir(dirname(b))
      await this.fs.rename(a, b)
      moves = [[a, b]]
    } else if (this.fs.movesFolders) {
      if (dirname(b)) await this.fs.mkdir(dirname(b))
      await this.fs.rename(a, b)
      moves = [...this.files.keys()].filter(under).map((p) => [p, there(p)])
      dirs = [...this.dirs].filter(under)
    } else {
      // Read the folder from the disk, so a file the index has not seen yet moves too
      moves = []
      const seen = new Set<string>()
      try {
        await this.fs.mkdir(b)
        // Again until nothing is left: a file can turn up while the others are moving
        for (let round = 0; ; round++) {
          const listing = (await this.fs.list(a)).filter((e) => e.path !== a && under(e.path))
          const files = listing.filter((e) => e.kind === 'file')
          for (const e of listing)
            if (e.kind === 'dir' && !seen.has(e.path)) {
              seen.add(e.path)
              dirs.push(e.path)
              await this.fs.mkdir(there(e.path))
            }
          if (!files.length) break
          if (round === 3) throw new Error(`Files keep changing in "${a}". Try again in a moment.`)
          for (const e of files) {
            const dest = there(e.path)
            // Never copy over a file that is already there: it would be lost
            if (await this.fs.exists(dest)) throw new Error(`"${dest}" already exists`)
            await this.fs.rename(e.path, dest)
            found.set(e.path, e)
            moves.push([e.path, dest])
          }
        }
        // Only empty folders are removed, deepest first, so nothing still in them is lost
        for (const d of [...dirs].sort((x, y) => y.length - x.length)) await this.fs.removeDir(d)
        await this.fs.removeDir(a)
      } catch (e) {
        // Stopped half way: show what is really on the disk now
        await this.reindex()
        this.emit({ type: 'reindexed', changed: [], removed: [] })
        throw e
      }
    }

    const notes: NoteMeta[] = []
    for (const [x, y] of moves) {
      const file = this.files.get(x) ?? found.get(x)
      this.files.delete(x)
      if (file) this.files.set(y, { ...file, path: y })
      const note = this.notes.get(x)
      if (!note) continue
      this.notes.delete(x)
      this.index.delete(x)
      notes.push(rehome(note, y))
    }
    for (const d of dirs) this.dirs.delete(d)
    for (const d of dirs) this.dirs.add(there(d))
    this.dirs.delete(a)
    // The folders around both ends are still on disk
    this.keepDirs(dirname(a))
    this.keepDirs(isFile ? dirname(b) : b)
    this.filesChanged()
    for (const n of notes) this.setNote(n)
    this.emit({ type: 'moved', moves })
    return moves
  }

  async rename(from: string, to: string): Promise<void> {
    const a = normalizePath(from)
    const b = normalizePath(to)
    if (!a || !b) throw new Error('Refusing to rename the vault root')
    if (a.toLowerCase() !== b.toLowerCase() && this.findPath(b)) throw new Error(`"${this.findPath(b)}" already exists`)
    await this.fs.rename(a, b)
    const note = this.notes.get(a)
    if (note) {
      // Single note: move its entries instead of re-reading the whole vault
      const file = this.files.get(a)
      this.notes.delete(a)
      this.index.delete(a)
      this.files.delete(a)
      if (file) this.files.set(b, { ...file, path: b })
      this.keepDirs(dirname(a))
      this.keepDirs(dirname(b))
      this.filesChanged()
      this.setNote(indexNote(b, await this.fs.readText(b), Date.now(), note.size))
    } else {
      await this.reindex()
    }
    this.emit({ type: 'renamed', from: a, to: b })
  }

  // -- folders --------------------------------------------------------------

  private keepDirs(path: string) {
    for (let d = normalizePath(path); d; d = dirname(d)) this.dirs.add(d)
  }

  /** Every folder, including ones implied by a file's path, hidden ones too */
  folders(): string[] {
    const out = new Set(this.dirs)
    for (const p of this.files.keys()) for (let d = dirname(p); d && !out.has(d); d = dirname(d)) out.add(d)
    return [...out].sort()
  }

  hasFolder(path: string): boolean {
    const p = normalizePath(path)
    if (!p) return true
    if (this.dirs.has(p)) return true
    for (const f of this.files.keys()) if (f.startsWith(p + '/')) return true
    return false
  }

  /** Nothing inside: no files (hidden ones count) and no folders */
  isEmptyFolder(path: string): boolean {
    const p = normalizePath(path) + '/'
    for (const f of this.files.keys()) if (f.startsWith(p)) return false
    for (const d of this.dirs) if (d.startsWith(p)) return false
    return true
  }

  /** Every file in a folder, hidden ones too, and every folder inside it */
  folderContents(path: string): { files: string[]; folders: string[] } {
    const p = normalizePath(path) + '/'
    return { files: [...this.files.keys()].filter((f) => f.startsWith(p)).sort(), folders: this.folders().filter((d) => d.startsWith(p)) }
  }

  /** A folder path nothing else uses, adding " 1", " 2" when the name is taken. `except` is a folder whose own name doesn't count as taken. */
  freeFolderPath(parent: string, name: string, except?: string): string {
    // A leading dot would hide the folder from the tree
    const clean = sanitizeName(name).replace(/^\.+/, '') || 'Untitled folder'
    const base = joinPath(this.canonical(joinPath(parent, 'x')).slice(0, -1), clean)
    const taken = (p: string) => {
      const hit = this.findPath(p)
      return !!hit && hit !== except
    }
    if (!taken(base)) return base
    for (let i = 1; ; i++) if (!taken(`${base} ${i}`)) return `${base} ${i}`
  }

  /**
   * Make a real folder on disk, so it is still there after a reload even
   * while it is empty. Picks a free name if one is taken. Returns its path.
   */
  async createFolder(parent: string, name = 'Untitled folder'): Promise<string> {
    const path = this.freeFolderPath(normalizePath(parent), name)
    await this.fs.mkdir(path)
    this.keepDirs(path)
    this.filesChanged()
    this.emit({ type: 'reindexed', changed: [], removed: [] })
    return path
  }

  /**
   * Rename a folder that has nothing in it. A folder with notes is not moved
   * here: that would have to move every file and fix the links to them.
   */
  async renameEmptyFolder(path: string, name: string): Promise<string> {
    const from = normalizePath(path)
    if (!from) throw new Error('Refusing to rename the vault root')
    if (!this.isEmptyFolder(from)) throw new Error('Only an empty folder can be renamed')
    const to = this.freeFolderPath(dirname(from), name, from)
    // Only the casing differs: on macOS and Windows that is the same folder
    if (to.toLowerCase() === from.toLowerCase()) return from
    // Made and removed instead of renamed: the browser's file system cannot rename a folder
    await this.fs.mkdir(to)
    try {
      await this.fs.removeDir(from)
    } catch (e) {
      // Something is in it on disk after all: put things back as they were and show it
      await this.fs.removeDir(to).catch(() => {})
      if (await this.syncFolder(from)) throw new Error('This folder has files in it now. Try again.')
      throw e
    }
    this.dirs.delete(from)
    this.keepDirs(to)
    this.filesChanged()
    this.emit({ type: 'reindexed', changed: [], removed: [] })
    return to
  }

  /**
   * Delete a folder that has nothing in it. Only an empty folder is removed
   * from the disk: when files turned up there that the index had not seen,
   * they are indexed and this throws.
   */
  async removeEmptyFolder(path: string): Promise<void> {
    const p = normalizePath(path)
    if (!p) throw new Error('Refusing to delete the vault root')
    if (!this.isEmptyFolder(p)) throw new Error('Only an empty folder can be deleted')
    try {
      await this.fs.removeDir(p)
    } catch (e) {
      if (await this.syncFolder(p)) throw new Error('This folder has files in it now. Try again.')
      throw e
    }
    this.dirs.delete(p)
    this.filesChanged()
    this.emit({ type: 'reindexed', changed: [], removed: [] })
  }

  /**
   * Read one folder from the disk again: index files in it the index has not
   * seen (made by another app, or by sync), and forget ones that are gone.
   * Returns true when anything changed.
   */
  async syncFolder(path: string): Promise<boolean> {
    const p = normalizePath(path)
    if (!p) {
      const all = await this.syncFromDisk()
      return all.changed + all.removed > 0
    }
    const inside = (x: string) => x.startsWith(p + '/')
    const listing = (await this.fs.list(p)).filter((e) => inside(e.path))
    const changedPaths: string[] = []
    const removedPaths: string[] = []
    let structure = false
    const seen = new Set<string>()
    for (const e of listing) {
      seen.add(e.path)
      if (e.kind === 'dir') {
        if (!this.dirs.has(e.path)) {
          this.dirs.add(e.path)
          structure = true
        }
        continue
      }
      const prev = this.files.get(e.path)
      if (prev && prev.mtime === e.mtime && prev.size === e.size) continue
      if (!prev) structure = true
      this.files.set(e.path, e)
      if (extname(e.path) === 'md' && !isHiddenPath(e.path)) {
        const text = await this.fs.readText(e.path).catch(() => null)
        if (text !== null) this.setNote(indexNote(e.path, text, e.mtime, e.size))
      }
      changedPaths.push(e.path)
    }
    for (const f of [...this.files.keys()]) {
      if (!inside(f) || seen.has(f)) continue
      this.files.delete(f)
      this.notes.delete(f)
      this.index.delete(f)
      removedPaths.push(f)
    }
    for (const d of [...this.dirs])
      if (inside(d) && !seen.has(d)) {
        this.dirs.delete(d)
        structure = true
      }
    if (structure || removedPaths.length) this.filesChanged()
    const any = structure || changedPaths.length > 0 || removedPaths.length > 0
    if (any) this.emit({ type: 'reindexed', changed: changedPaths, removed: removedPaths })
    return any
  }

  /** Delete a folder and everything in it. Returns the files that went. */
  async removeFolder(path: string): Promise<string[]> {
    const p = normalizePath(path)
    if (!p) throw new Error('Refusing to delete the vault root')
    if (this.files.has(p)) throw new Error(`"${p}" is a file`)
    await this.fs.remove(p)
    const removed = [...this.files.keys()].filter((f) => f.startsWith(p + '/'))
    for (const f of removed) {
      this.files.delete(f)
      this.notes.delete(f)
      this.index.delete(f)
    }
    for (const d of [...this.dirs]) if (d === p || d.startsWith(p + '/')) this.dirs.delete(d)
    this.keepDirs(dirname(p))
    this.filesChanged()
    this.emit({ type: 'reindexed', changed: [], removed })
    return removed
  }

  /**
   * Store an attachment next to its note, in `<Note>.assets/`. Returns the
   * vault path and the relative link to put in the note.
   */
  async saveAttachment(notePath: string, fileName: string, data: Uint8Array): Promise<{ path: string; link: string }> {
    const note = normalizePath(notePath)
    const folder = joinPath(dirname(note), `${basename(stripExt(note))}.assets`)
    const path = this.freePath(joinPath(folder, sanitizeName(fileName) || 'image.png'))
    await this.fs.writeBinary(path, data)
    this.files.set(path, { path, kind: 'file', mtime: Date.now(), size: data.byteLength })
    this.filesChanged()
    this.emit({ type: 'created', path })
    const link = path.slice(dirname(note) ? dirname(note).length + 1 : 0)
    return { path, link }
  }

  /** Attachments stored for a note (its `.assets` folder plus anything it embeds). */
  attachmentsFor(notePath: string): string[] {
    const note = normalizePath(notePath)
    const folder = joinPath(dirname(note), `${basename(stripExt(note))}.assets`) + '/'
    const own = [...this.files.keys()].filter((p) => p.startsWith(folder))
    const meta = this.notes.get(note)
    const embedded = (meta?.embeds ?? []).map((e) => this.resolveLink(e, note)).filter((p): p is string => !!p && !p.endsWith('.md'))
    return [...new Set([...own, ...embedded])]
  }

  /** lowercase path -> actual path, for files and every folder above them */
  private caseMap: Map<string, string> | null = null
  private cases(): Map<string, string> {
    if (this.caseMap) return this.caseMap
    const m = new Map<string, string>()
    for (const p of this.files.keys()) {
      m.set(p.toLowerCase(), p)
      let d = dirname(p)
      while (d && !m.has(d.toLowerCase())) {
        m.set(d.toLowerCase(), d)
        d = dirname(d)
      }
    }
    for (const d of this.dirs) if (!m.has(d.toLowerCase())) m.set(d.toLowerCase(), d)
    return (this.caseMap = m)
  }

  /**
   * The existing file whose path matches ignoring case, or null. macOS and
   * Windows treat "Ideas.md" and "ideas.md" as the same file, so Hatch does too.
   */
  findPath(path: string): string | null {
    return this.cases().get(normalizePath(path).toLowerCase()) ?? null
  }

  /** Use the casing of folders that already exist ("journal/x.md" when "Journal/" is there). */
  canonical(path: string): string {
    const p = normalizePath(path)
    const hit = this.findPath(p)
    if (hit) return hit
    const dir = dirname(p)
    if (!dir) return p
    return joinPath(this.cases().get(dir.toLowerCase()) ?? dir, basename(p))
  }

  freePath(path: string): string {
    const want = this.canonical(path)
    if (!this.findPath(want)) return want
    const ext = extname(want)
    const stem = ext ? want.slice(0, -(ext.length + 1)) : want
    for (let i = 1; ; i++) {
      const p = `${stem} ${i}${ext ? '.' + ext : ''}`
      if (!this.findPath(p)) return p
    }
  }
}
