import { newBaseText } from '@hatch/bases'
import { canSetField, type FrontmatterValue, setFrontmatterField } from '@hatch/markdown'
import { joinPath } from '@hatch/vault'
import type { GalleryItem } from '../gallery.ts'
import type { Store } from '../store.ts'
import { EXAMPLE_TEMPLATE, fillTemplate, mergeFrontmatter, readTemplateSettings, splitTemplate } from '../templates.ts'
import { leaf } from './files.ts'

/**
 * Making new notes, canvases, collections and pages, from templates and the gallery too.
 * Part of the store: call these through `store` (store.ts), which hands them here.
 */
export class NewFiles {
  constructor(private readonly store: Store) {}

  /** Opens the template picker. Inserting needs an open Markdown note */
  openTemplatePicker(mode: 'insert' | 'new') {
    if (mode === 'insert' && (!this.store.editor || !this.store.activeFile()?.endsWith('.md'))) {
      this.store.notify('Open a note to insert a template into it.', 'info')
      return
    }
    this.store.set({ templatePicker: mode })
  }

  /** Start a note from a template, in the folder of the open note (never inside the templates folder) */
  newNoteFromTemplate(templatePath: string, folder?: string) {
    return this.store.serial(async () => {
      const v = this.store.state.vault
      if (!v) return
      const settings = await readTemplateSettings(v)
      const text = await v.read(templatePath)
      let where = folder ?? this.store.currentFolder()
      if (where === settings.folder || where.startsWith(`${settings.folder}/`)) where = ''
      const path = v.freePath(joinPath(where, 'Untitled.md'))
      await v.write(path, fillTemplate(text, { title: path.split('/').pop()!.replace(/\.md$/, ''), settings }))
      this.store.open(path)
      return path
    })
  }

  /** A new note that shows up in a collection view: in its folder, with the properties its filters ask for, from the view's template if it has one */
  newCollectionItem(basePath: string, seed: { folder: string | null; properties: Record<string, FrontmatterValue> }, template?: string | null) {
    return this.store.serial(async () => {
      const v = this.store.state.vault
      if (!v) return
      const folder = seed.folder ?? basePath.split('/').slice(0, -1).join('/')
      const path = v.freePath(joinPath(folder, 'Untitled.md'))
      let fm: string | null = null
      let body = ''
      if (template && v.get(template)) {
        const filled = splitTemplate(fillTemplate(await v.read(template), { title: path.split('/').pop()!.replace(/\.md$/, ''), settings: await readTemplateSettings(v) }))
        fm = filled.frontmatter
        body = filled.body
      }
      // The view's own values win, so the note shows up where it was made
      for (const [k, val] of Object.entries(seed.properties)) if (canSetField(fm, k)) fm = setFrontmatterField(fm, k, val)
      await v.write(path, (fm ?? '') + body)
      this.store.open(path)
      return path
    })
  }

  /** Put a template into the open note: its properties join the note's, its text goes at the caret */
  async insertTemplate(templatePath: string) {
    const v = this.store.state.vault
    const ed = this.store.editor
    const note = this.store.activeFile()
    if (!v || !ed || !note?.endsWith('.md')) return this.store.notify('Open a note to insert a template into it.', 'info')
    const settings = await readTemplateSettings(v)
    const text = await v.read(templatePath)
    // The person may have switched notes while the files were read
    if (this.store.editor !== ed || this.store.activeFile() !== note) return
    const { frontmatter, body } = splitTemplate(fillTemplate(text, { title: note.split('/').pop()!.replace(/\.md$/, ''), settings }))
    const merged = mergeFrontmatter(ed.getFrontmatter(), frontmatter)
    if (merged !== ed.getFrontmatter()) ed.setFrontmatter(merged)
    if (body.trim()) ed.insertMarkdown(body)
  }

  /** A new page inside the open note: made in a folder named after it, linked at the caret, then opened */
  newSubpage() {
    return this.store.serial(async () => {
      const v = this.store.state.vault
      const ed = this.store.editor
      const note = this.store.activeFile()
      if (!v || !ed || !note?.endsWith('.md')) return this.store.notify('Open a note to add a page to it.', 'info')
      const base = note.replace(/\.md$/i, '')
      const parent = base.includes('/') ? base.slice(0, base.lastIndexOf('/')) : ''
      const folder = v.hasFolder(base) ? base : await v.createFolder(parent, leaf(note))
      const child = await v.create(folder, 'Untitled', '')
      // The person may have switched notes while the files were written
      if (this.store.editor !== ed || this.store.activeFile() !== note) return
      ed.insertMarkdown(`[[${child.path.replace(/\.md$/i, '')}]]`)
      await this.store.flushActive()
      this.store.set({ titleFocus: child.path })
      this.store.open(child.path)
      return child.path
    })
  }
  /** Copy a gallery item into the vault and open its main file */
  addFromGallery(item: GalleryItem) {
    return this.store.serial(async () => {
      const v = this.store.state.vault
      if (!v) return
      const { plan } = await import('../gallery.ts')
      const { files, open } = await plan(v, item)
      // Notes go through the vault; collections aren't notes, so they go straight to disk and one rescan picks them up
      for (const [path, text] of files) await (path.endsWith('.md') ? v.write(path, text) : v.fs.writeText(path, text))
      await v.syncFromDisk()
      this.store.open(open)
      return open
    })
  }

  /** Make the templates folder with one example in it */
  async createTemplatesFolder() {
    const v = this.store.state.vault
    if (!v) return
    const { folder } = await readTemplateSettings(v)
    const path = v.freePath(joinPath(folder, 'Meeting.md'))
    await v.write(path, EXAMPLE_TEMPLATE)
    return path
  }
  async newNote(folder?: string) {
    const v = this.store.state.vault
    if (!v) return
    const meta = await v.create(folder ?? this.store.currentFolder(), 'Untitled', '')
    this.store.open(meta.path)
    return meta.path
  }

  /** A new, empty JSON Canvas board next to the open note */
  async newCanvas(folder?: string) {
    const v = this.store.state.vault
    if (!v) return
    const path = v.freePath(joinPath(folder ?? this.store.currentFolder(), 'Untitled.canvas'))
    await v.fs.writeText(path, JSON.stringify({ nodes: [], edges: [] }, null, '\t'))
    await v.syncFromDisk()
    this.store.open(path)
    return path
  }

  /** A new Obsidian base: a table of the notes in a folder (or the whole vault) */
  async newBase(folder?: string) {
    const v = this.store.state.vault
    if (!v) return
    const where = folder ?? this.store.currentFolder()
    const path = v.freePath(joinPath(where, 'Untitled collection.base'))
    await v.fs.writeText(path, newBaseText(where))
    await v.syncFromDisk()
    this.store.open(path)
    return path
  }
}
