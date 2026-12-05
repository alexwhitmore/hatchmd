import type { Node } from 'prosemirror-model'
import { type EditorState, Plugin, PluginKey, TextSelection } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { icon } from '@hatch/ui-dom'
import type { EditorOptions, LinkCandidate } from './extension.ts'
import { caretPopup } from './popup.ts'

/**
 * Link suggestions: type [[ and a list of notes opens at the caret, the
 * recently changed ones first. Typing searches them by title, alias and folder.
 *
 * - `[[Note#` lists that note's headings (`[[#` this note's)
 * - a name that matches no note offers a new note by that name
 * - Enter or Tab takes the highlighted one, Escape closes the list, and the
 *   link is written as `[[Note]]` (`![[Note]]` after a !)
 * - `|` starts an alias: the list steps aside and `]]` finishes the link
 *
 * Type @ for the same list with dates first: today, tomorrow, a weekday, or a
 * date typed out. A note becomes a [[link]]. A date links to its daily note
 * when there is one, and is written as plain `YYYY-MM-DD` when there isn't.
 */

/** One row: a note, a heading in a note, or a note to make */
export interface LinkItem {
  kind: 'note' | 'person' | 'heading' | 'new' | 'date'
  /** What the row says */
  label: string
  /** Quiet text after it: the note's folder, or the heading's level */
  detail: string
  /** What goes between the brackets */
  target: string
}

interface Open {
  /** Where the link starts: its `[[`, or the `!` before it */
  from: number
  embed: boolean
  /** Opened with @ instead of [[ */
  at: boolean
  query: string
  items: LinkItem[]
  index: number
}

interface LinkState {
  open: Open | null
  /** A `[[` whose list was closed with Escape: it stays closed while the caret is in it */
  dismissed: number | null
}

export const linkSuggestKey = new PluginKey<LinkState>('h-link-suggest')

const MAX = 8

/** Letters of `q` in order in `text` */
const fuzzy = (text: string, q: string) => {
  let i = 0
  for (const ch of text) if (ch === q[i]) i++
  return i === q.length
}

/** How well `text` matches `q` (lower case): its start, a word's start, anywhere, letters in order. 0 for no match */
function score(text: string, q: string): number {
  const t = text.toLowerCase()
  if (t === q) return 6
  if (t.startsWith(q)) return 5
  if (t.split(/[\s/_-]+/).some((w) => w.startsWith(q))) return 4
  if (t.includes(q)) return 3
  return fuzzy(t, q) ? 1 : 0
}

/** The best notes for `query`: recent ones when it's empty */
export function rankNotes(notes: readonly LinkCandidate[], query: string): LinkCandidate[] {
  const q = query.trim().toLowerCase()
  if (!q) return notes.toSorted((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0)).slice(0, MAX)
  return notes
    .map((n) => {
      // A title beats an alias, an alias beats the folder
      const s = Math.max(score(n.title, q) * 3, ...(n.aliases ?? []).map((a) => score(a, q) * 2), score(n.target, q) * 2, score(n.folder, q))
      return { n, s }
    })
    .filter((x) => x.s > 0)
    .toSorted((a, b) => b.s - a.s || (b.n.mtime ?? 0) - (a.n.mtime ?? 0) || a.n.title.localeCompare(b.n.title))
    .slice(0, MAX)
    .map((x) => x.n)
}

/** Ranked people first (after @) or last (after [[), each ranked on its own so neither crowds the other out */
function rankWithPeople(all: readonly LinkCandidate[], query: string, peopleFirst: boolean): LinkCandidate[] {
  if (!all.some((n) => n.person)) return rankNotes(all, query)
  const people = rankNotes(
    all.filter((n) => n.person),
    query,
  )
  const notes = rankNotes(
    all.filter((n) => !n.person),
    query,
  )
  return (peopleFirst ? [...people, ...notes] : [...notes, ...people]).slice(0, MAX)
}

/** The headings of this note, for [[#heading]] */
function ownHeadings(doc: Node): { level: number; text: string }[] {
  const out: { level: number; text: string }[] = []
  doc.forEach((n) => {
    if (n.type.name === 'heading' && n.textContent.trim()) out.push({ level: n.attrs.level as number, text: n.textContent.trim() })
  })
  return out
}

/** The rows for what's typed after [[ */
export function linkItems(query: string, options: EditorOptions, doc: Node): LinkItem[] {
  const hash = query.indexOf('#')
  if (hash >= 0) {
    const note = query.slice(0, hash).trim()
    const q = query
      .slice(hash + 1)
      .trim()
      .toLowerCase()
    const heads = note ? (options.linkHeadings?.(note) ?? []) : ownHeadings(doc)
    return heads
      .map((h, i) => ({ h, i, s: q ? score(h.text, q) : 1 }))
      .filter((x) => x.s > 0)
      .toSorted((a, b) => b.s - a.s || a.i - b.i)
      .slice(0, MAX)
      .map(({ h }) => ({ kind: 'heading' as const, label: h.text, detail: `H${h.level}`, target: `${note}#${h.text}` }))
  }
  const notes = options.linkCandidates?.() ?? []
  const items: LinkItem[] = rankWithPeople(notes, query, false).map((n): LinkItem => ({ kind: n.person ? 'person' : 'note', label: n.title, detail: n.folder, target: n.target }))
  const name = query.trim()
  // A name no note has yet: offer to make it, last, so Enter still takes a close match
  const low = name.toLowerCase()
  if (name && !/[\\:*?"<>]/.test(name) && !notes.some((n) => n.title.toLowerCase() === low || n.target.toLowerCase() === low)) {
    items.push({ kind: 'new', label: `New ${options.newLinkNoun ?? 'note'} "${name}"`, detail: '', target: name })
  }
  return items
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

/** Dates for what's typed after @: words like today and friday, or a date written out */
export function dateItems(query: string, now = new Date()): LinkItem[] {
  const q = query.trim().toLowerCase()
  const day = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n)
  const nice = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })
  const item = (label: string, d: Date): LinkItem => ({ kind: 'date', label, detail: nice(d), target: iso(d) })
  const out: LinkItem[] = []
  const words: [string, Date][] = [
    ['Today', day(0)],
    ['Tomorrow', day(1)],
    ['Yesterday', day(-1)],
  ]
  for (const [w, d] of words) if (!q || w.toLowerCase().startsWith(q)) out.push(item(w, d))
  // A weekday is the next one to come, never today
  const bare = q.replace(/^next\s+/, '')
  if (bare.length >= 2) {
    const i = DAYS.findIndex((d) => d.startsWith(bare))
    if (i >= 0) {
      const ahead = (i - now.getDay() + 7) % 7 || 7
      const d = day(ahead)
      out.push(item(`${q.startsWith('next') ? 'Next ' : ''}${DAYS[i]![0]!.toUpperCase()}${DAYS[i]!.slice(1)}`, d))
    }
  }
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(q)
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    if (d.getMonth() === Number(m[2]) - 1) out.push(item(iso(d), d))
  }
  return out
}

/** The rows for what's typed after @: dates, then notes. Nothing is made from here */
function mentionItems(query: string, options: EditorOptions, now = new Date()): LinkItem[] {
  const notes = rankWithPeople(options.linkCandidates?.() ?? [], query, true).map((n): LinkItem => ({ kind: n.person ? 'person' : 'note', label: n.title, detail: n.folder, target: n.target }))
  return [...dateItems(query, now), ...notes].slice(0, MAX)
}

/** The `[[` (or the @) before the caret, with what's typed after it, or null */
function trigger(state: EditorState): { from: number; embed: boolean; at: boolean; query: string } | null {
  const { $from, empty } = state.selection
  if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code) return null
  const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 120), $from.parentOffset, undefined, '￼')
  const m = /(!?)\[\[([^[\]\n￼]*)$/.exec(before)
  // An @ at the start of a word (not in an email address), with at most two words after it
  const at = /(?:^|[\s(])@((?:[^\s@￼[\]]+(?: [^\s@￼[\]]+)?)?)$/.exec(before)
  if (!m && at) return { from: $from.pos - at[1]!.length - 1, embed: false, at: true, query: at[1]! }
  // An alias is being typed: the link is chosen already, ]] finishes it
  if (!m || m[2]!.includes('|')) return null
  return { from: $from.pos - m[0].length, embed: m[1] === '!', at: false, query: m[2]! }
}

/** Write the link for `item`, in place of what was typed */
function accept(view: EditorView, open: Open, item: LinkItem, options: EditorOptions) {
  const { state } = view
  const node = state.schema.nodes.wikilink
  if (!node) return
  const caret = state.selection.from
  // A date with no daily note is just the date, as text
  if (item.kind === 'date' && !options.linkCandidates?.().some((n) => n.title === item.target || n.target === item.target)) {
    const tr = state.tr.insertText(`${item.target} `, open.from, caret)
    view.dispatch(tr.setMeta(linkSuggestKey, 'close').scrollIntoView())
    return
  }
  // The closing brackets, when they're typed already
  const to = !open.at && state.doc.textBetween(caret, Math.min(caret + 2, state.selection.$from.end())) === ']]' ? caret + 2 : caret
  const tr = state.tr.replaceWith(open.from, to, node.create({ target: item.target, alias: null, embed: open.embed }))
  // After an @ the sentence goes on: a space follows the link
  if (open.at) tr.insertText(' ', open.from + 1)
  tr.setSelection(TextSelection.create(tr.doc, open.from + (open.at ? 2 : 1))).setMeta(linkSuggestKey, 'close')
  view.dispatch(tr.scrollIntoView())
  if (item.kind === 'new') options.onCreateNote?.(item.target)
}

/** The [[ link suggestions, given the notes the host offers. See the comment at the top */
export function linkSuggestPlugin(options: EditorOptions): Plugin<LinkState> {
  const build = (state: EditorState, dismissed: number | null, index = 0): LinkState => {
    const t = trigger(state)
    if (!t || t.from === dismissed || !options.linkCandidates) return { open: null, dismissed: t ? dismissed : null }
    const items = t.at ? mentionItems(t.query, options) : linkItems(t.query, options, state.doc)
    // Two words after an @ that match nothing: it's just text with an @ in it
    if (t.at && !items.length && t.query.includes(' ')) return { open: null, dismissed }
    return { open: { ...t, items, index: Math.min(index, Math.max(0, items.length - 1)) }, dismissed }
  }
  return new Plugin<LinkState>({
    key: linkSuggestKey,
    state: {
      init: () => ({ open: null, dismissed: null }),
      apply(tr, prev, _old, state) {
        const meta = tr.getMeta(linkSuggestKey) as 'close' | { index: number } | undefined
        if (meta === 'close') return { open: null, dismissed: prev.open?.from ?? prev.dismissed }
        if (meta && prev.open) return { ...prev, open: { ...prev.open, index: meta.index } }
        if (!tr.docChanged && !tr.selectionSet) return prev
        const dismissed = prev.dismissed === null ? null : tr.mapping.map(prev.dismissed)
        // The same query keeps its highlight; a new one starts at the top
        const next = build(state, dismissed)
        if (next.open && prev.open && next.open.query === prev.open.query && next.open.from === tr.mapping.map(prev.open.from)) next.open.index = prev.open.index
        return next
      },
    },
    props: {
      handleKeyDown(view, e) {
        const open = linkSuggestKey.getState(view.state)?.open
        if (!open) return false
        const n = open.items.length
        if (e.key === 'Escape') {
          view.dispatch(view.state.tr.setMeta(linkSuggestKey, 'close'))
          return true
        }
        if (!n || e.metaKey || e.altKey) return false
        if (e.key === 'ArrowDown' || (e.key === 'n' && e.ctrlKey)) {
          view.dispatch(view.state.tr.setMeta(linkSuggestKey, { index: (open.index + 1) % n }))
          return true
        }
        if (e.key === 'ArrowUp' || (e.key === 'p' && e.ctrlKey)) {
          view.dispatch(view.state.tr.setMeta(linkSuggestKey, { index: (open.index - 1 + n) % n }))
          return true
        }
        if ((e.key === 'Enter' && !e.shiftKey && !e.ctrlKey) || (e.key === 'Tab' && !e.shiftKey)) {
          accept(view, open, open.items[open.index]!, options)
          return true
        }
        return false
      },
      handleDOMEvents: {
        blur: (view) => {
          if (linkSuggestKey.getState(view.state)?.open) view.dispatch(view.state.tr.setMeta(linkSuggestKey, 'close'))
          return false
        },
      },
    },
    view(view) {
      const popup = caretPopup(view, {
        label: 'Link to a note or date',
        className: 'h-link-suggest',
        width: 320,
        onDismiss: () => linkSuggestKey.getState(view.state)?.open && view.dispatch(view.state.tr.setMeta(linkSuggestKey, 'close')),
      })
      const update = () => {
        const open = linkSuggestKey.getState(view.state)?.open
        if (!open) return popup.hide()
        popup.show(
          open.items.map((it) => ({
            key: `${it.kind}:${it.target}`,
            speak: it.detail && it.kind === 'note' ? `${it.label}, in ${it.detail}` : it.label,
            render: (el) => {
              const g = document.createElement('span')
              g.className = 'h-slash-glyph'
              g.setAttribute('aria-hidden', 'true')
              g.append(icon(it.kind === 'heading' ? 'hash' : it.kind === 'new' ? 'plus' : it.kind === 'date' ? 'calendar' : it.kind === 'person' ? 'user' : 'file', 16))
              const t = document.createElement('span')
              t.className = 'h-slash-title'
              t.textContent = it.label
              const d = document.createElement('span')
              d.className = 'h-slash-hint'
              d.textContent = it.detail
              el.append(g, t, d)
            },
          })),
          open.index,
          open.from,
          {
            pick: (i) => {
              const cur = linkSuggestKey.getState(view.state)?.open
              const item = cur?.items[i]
              if (cur && item) accept(view, cur, item, options)
            },
            hover: (i) => {
              const cur = linkSuggestKey.getState(view.state)?.open
              if (cur && cur.index !== i) view.dispatch(view.state.tr.setMeta(linkSuggestKey, { index: i }))
            },
          },
          open.query.includes('#') ? 'No headings' : open.at ? 'No notes or dates match' : 'No notes yet',
        )
      }
      update()
      return { update, destroy: () => popup.destroy() }
    },
  })
}
