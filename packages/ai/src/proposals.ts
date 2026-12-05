import type { ProposedEdit } from './types.ts'

/** Where a proposed change stands */
export type ProposalStatus = 'pending' | 'accepted' | 'rejected' | 'stale'

/**
 * Whether a proposed change can still go in, given what the note says now.
 *  - `apply`: the note is as it was when the change was proposed
 *  - `done`: the note already says what the change wanted
 *  - `changed`: the note changed since. Putting the change in would lose that
 */
export function checkProposal(edit: Pick<ProposedEdit, 'before' | 'after'>, current: string | null): 'apply' | 'done' | 'changed' {
  if (current === edit.after) return 'done'
  return current === edit.before ? 'apply' : 'changed'
}

/** Swap one exact piece of text. It has to appear exactly once, so the change lands where it was meant */
export function replaceOnce(text: string, find: string, replace: string): { ok: true; text: string } | { ok: false; reason: string } {
  if (!find) return { ok: false, reason: 'The text to find is empty.' }
  const at = text.indexOf(find)
  if (at === -1) return { ok: false, reason: 'That text is not in the note. Read the note again and copy the text exactly.' }
  if (text.indexOf(find, at + 1) !== -1) return { ok: false, reason: 'That text appears more than once. Include more of the text around it.' }
  return { ok: true, text: text.slice(0, at) + replace + text.slice(at + find.length) }
}

/**
 * The changes waiting on the person in one conversation. One per note: a
 * second change to the same note takes the place of the first, and still
 * compares against the note as it was before either.
 */
export class ProposalBook {
  private byPath = new Map<string, ProposedEdit>()
  private seq = 0

  constructor(private prefix = 'edit') {}

  /** Record a change. Null when it changes nothing */
  propose(path: string, before: string | null, after: string): ProposedEdit | null {
    const earlier = this.byPath.get(path)
    const base = earlier ? earlier.before : before
    if (base === after) {
      this.byPath.delete(path)
      return null
    }
    const edit: ProposedEdit = { id: earlier?.id ?? `${this.prefix}-${++this.seq}`, path, before: base, after }
    this.byPath.set(path, edit)
    return edit
  }

  /** The change waiting for this note, if any */
  pending(path: string): ProposedEdit | undefined {
    return this.byPath.get(path)
  }

  /** What the note will say if the waiting change is accepted. The model reads this, so its next change builds on its last */
  overlay(path: string): string | undefined {
    return this.byPath.get(path)?.after
  }

  /** The person decided (or the note moved on): the change is no longer waiting */
  settle(id: string) {
    for (const [path, e] of this.byPath) if (e.id === id) this.byPath.delete(path)
  }

  /** Changes still waiting in a conversation opened again. Later ids carry on after theirs, so a new change never takes an old card's place */
  restore(edits: ProposedEdit[]) {
    for (const e of edits) {
      this.byPath.set(e.path, e)
      const n = Number(e.id.slice(this.prefix.length + 1))
      if (e.id.startsWith(`${this.prefix}-`) && Number.isFinite(n)) this.seq = Math.max(this.seq, n)
    }
  }

  all(): ProposedEdit[] {
    return [...this.byPath.values()]
  }
}
