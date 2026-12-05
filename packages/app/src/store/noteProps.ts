import { FrontmatterEditError, type FrontmatterValue, parseFrontmatter, setFrontmatterField } from '@hatch/markdown'
import { AGENTS_KEY, hiddenFromAgents } from '@hatch/vault'
import type { Store } from '../store.ts'

/**
 * Changing a note's properties (its frontmatter), one write at a time per note.
 * Part of the store: call these through `store` (store.ts), which hands them here.
 */
export class NoteProperties {
  constructor(private readonly store: Store) {}

  /** Set one frontmatter key on a note, editing the live editor when it is open. */
  /** Property writes per note, one after another, so two quick edits can't undo each other */
  private propQueue = new Map<string, Promise<unknown>>()

  /** Change one property of a note. `null` leaves it empty, `undefined` removes it. Resolves false when it wasn't changed (and says why). */
  setNoteProperty(path: string, key: string, value: FrontmatterValue | undefined): Promise<boolean> {
    const prev = this.propQueue.get(path) ?? Promise.resolve()
    const run = prev.then(() => this.writeNoteProperty(path, key, value))
    const tail = run.catch(() => {})
    this.propQueue.set(path, tail)
    void tail.then(() => {
      if (this.propQueue.get(path) === tail) this.propQueue.delete(path)
    })
    return run
  }

  private async writeNoteProperty(path: string, key: string, value: FrontmatterValue | undefined): Promise<boolean> {
    const v = this.store.state.vault
    // Only notes have properties: frontmatter in any other file would break it
    if (!v || !path.toLowerCase().endsWith('.md')) return false
    // Keys are one plain word or phrase: a line break would add other properties
    if (!key || /[\r\n:]/.test(key)) return false
    try {
      if (!this.store.sync?.holds(path)) await this.store.flushActive()
      if (this.store.editor && this.store.sync?.holds(path)) {
        this.store.editor.setFrontmatter(setFrontmatterField(this.store.editor.getFrontmatter(), key, value))
        return true
      }
      const text = await v.read(path)
      const m = /^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(text)
      const fm = m ? m[0] : null
      const body = m ? text.slice(m[0].length) : text
      await v.write(path, (setFrontmatterField(fm, key, value) ?? '') + body)
      return true
    } catch (e) {
      if (e instanceof FrontmatterEditError) {
        this.store.notify(e.message, 'warning')
        return false
      }
      throw e
    }
  }
  /** Lock a note so it can't be edited by accident, or unlock it. Kept in the note as `locked: true`, so it syncs and travels with the file */
  async setLocked(path: string, locked: boolean) {
    if (!(await this.setNoteProperty(path, 'locked', locked ? true : undefined))) return
    // The Locked button in the top bar shows it. No message
    if (path === this.store.state.activePath) this.store.set({ activeLocked: locked })
  }
  /** Whether agents are kept away from a note, as it is now: the open editor's properties when it holds the note, else the index */
  hiddenFromAgents(path: string): boolean {
    const held = path === this.store.state.activePath && this.store.editor && this.store.sync?.holds(path)
    return hiddenFromAgents(held ? parseFrontmatter(this.store.editor!.getFrontmatter()) : this.store.state.vault?.get(path)?.frontmatter)
  }
  /** Keep a note away from every agent tool (MCP, the chat, WebMCP), or let them see it again. Kept in the note as `agents: false`, so it syncs and travels with the file */
  setHiddenFromAgents(path: string, hidden: boolean) {
    return this.setNoteProperty(path, AGENTS_KEY, hidden ? false : undefined)
  }
  setNoteIcon(path: string, icon: string | null) {
    return this.setNoteProperty(path, 'icon', icon ?? undefined)
  }
}
