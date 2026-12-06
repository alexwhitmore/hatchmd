import { resolveLang, tokenize } from '@hatch/highlight'
import type { Node } from 'prosemirror-model'
import { Plugin, PluginKey, type Transaction } from 'prosemirror-state'
import { AttrStep } from 'prosemirror-transform'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { iconButton, setIcon } from '@hatch/ui-dom'
import { defineExtension } from './extension.ts'

/**
 * Colors code blocks as you type. Only the textblocks a change touches are
 * looked at again: their old colors go, and code blocks among them are
 * tokenized afresh. Everything else keeps its decorations, mapped through the
 * change. A few blocks' colors are swapped in place; past that the set is
 * rebuilt in one pass, since removing very many decorations is slow.
 */

export const highlightKey = new PluginKey<DecorationSet>('h-highlight')

/** What a component's source is colored as, once Blocks is in an editor on the page. Without it, components are plain code */
let componentLang: ((lang: string) => string | null) | null = null
export const colorComponentsAs = (f: (lang: string) => string | null) => {
  componentLang = f
}

/**
 * Splits a code block's text into pieces. Each piece with a `kind` gets the class `tok-<kind>`,
 * which the stylesheet colors (comment, keyword, string, number, function, type, property).
 * The pieces must add up to the code, in order. `lang` is the fence's language as written.
 */
export type Highlighter = (code: string, lang: string) => readonly { kind: string | null; text: string }[]

/** The language to color a block as. A component's source (```chart, ```form) is YAML (see Blocks) */
function langOf(node: Node, own: boolean): string | null {
  const lang = (node.attrs.lang as string) ?? ''
  if (own) return componentLang?.(lang) ?? (lang || null)
  if (resolveLang(lang)) return lang
  return componentLang?.(lang) ?? null
}

function decorate(node: Node, pos: number, highlighter: Highlighter | undefined): Decoration[] {
  if (node.type.name !== 'code_block') return []
  const lang = langOf(node, !!highlighter)
  if (!lang) return []
  const out: Decoration[] = []
  let at = pos + 1
  const end = pos + node.nodeSize - 1
  for (const t of (highlighter ?? tokenize)(node.textContent, lang)) {
    // A highlighter whose pieces run past the code would color the next block
    if (at + t.text.length > end) break
    if (t.kind) out.push(Decoration.inline(at, at + t.text.length, { class: `tok-${t.kind}` }))
    at += t.text.length
  }
  return out
}

function all(doc: Node, highlighter: Highlighter | undefined): DecorationSet {
  const decos: Decoration[] = []
  doc.descendants((n, pos) => {
    if (n.type.name === 'code_block') decos.push(...decorate(n, pos, highlighter))
    return n.isBlock && !n.isTextblock
  })
  return DecorationSet.create(doc, decos)
}

/** Where each step of the change landed in the new document */
function changedRanges(tr: Transaction): [number, number][] {
  const ranges: [number, number][] = []
  tr.steps.forEach((step, i) => {
    const rest = tr.mapping.slice(i + 1)
    // Attribute steps (a new fence language) don't move anything, so their map is empty
    if (step instanceof AttrStep) ranges.push([rest.map(step.pos, -1), rest.map(step.pos + 1, 1)])
    tr.mapping.maps[i]!.forEach((_a, _b, from, to) => ranges.push([rest.map(from, -1), rest.map(to, 1)]))
  })
  return ranges
}

export function highlightPlugin(highlighter?: Highlighter) {
  return new Plugin<DecorationSet>({
    key: highlightKey,
    state: {
      init: (_, state) => all(state.doc, highlighter),
      apply(tr, set) {
        if (!tr.docChanged) return set
        const doc = tr.doc
        const mapped = set.map(tr.mapping, doc)
        // Every textblock a change touches: code or not, its old colors are dropped
        const touched: [number, number][] = []
        const fresh: Decoration[] = []
        for (const [from, to] of changedRanges(tr)) {
          doc.nodesBetween(Math.max(0, Math.min(from, doc.content.size)), Math.max(0, Math.min(to, doc.content.size)), (n, pos) => {
            if (!n.isTextblock) return n.isBlock
            if (touched.some(([a]) => a === pos)) return false
            touched.push([pos, pos + n.nodeSize])
            fresh.push(...decorate(n, pos, highlighter))
            return false
          })
        }
        if (!touched.length) return mapped
        const stale = touched.flatMap(([a, b]) => mapped.find(a, b).filter((d) => d.from >= a && d.to <= b))
        // Typing in prose: nothing to recolor, and the mapped set is already right
        if (!stale.length && !fresh.length) return mapped
        // A few blocks' colors: swap them in place. Rebuilding the whole set would cost every
        // code block in the note on each key, and removing very many one by one is slow too
        if (stale.length + fresh.length < 4000) return mapped.remove(stale).add(doc, fresh)
        const kept = mapped.find().filter((d) => !touched.some(([a, b]) => d.from >= a && d.to <= b))
        return DecorationSet.create(doc, kept.concat(fresh))
      },
    },
    props: { decorations: (state) => highlightKey.getState(state) },
  })
}

/**
 * Colors code blocks as you type. Not in the core set, so an editor without it ships no
 * tokenizer: `hatchKit()` has it. Hatch's own tokenizer knows about 25 languages; pass
 * `highlighter` to use another one, such as Shiki or lowlight, mapped to the kinds above.
 *
 * @example
 * ```ts
 * createEditor({ mount, content, extensions: [codeHighlight()] })
 * ```
 */
export const codeHighlight = (options: { highlighter?: Highlighter } = {}) => defineExtension({ name: 'codeHighlight', plugins: () => [highlightPlugin(options.highlighter)] })

// -- copy button --------------------------------------------------------------------

export const copyKey = new PluginKey<DecorationSet>('h-code-copy')

let live: HTMLElement | null = null
let liveTimer: ReturnType<typeof setTimeout> | undefined

/** Say something to screen readers, politely. One hidden region serves every editor on the page */
function announce(message: string): void {
  if (!live || !live.isConnected) {
    live = document.createElement('div')
    live.className = 'h-editor-live'
    live.setAttribute('role', 'status')
    live.setAttribute('aria-live', 'polite')
    document.body.append(live)
  }
  // Emptied first, so the same words twice in a row are read twice
  const region = live
  region.textContent = ''
  clearTimeout(liveTimer)
  liveTimer = setTimeout(() => {
    region.textContent = message
  }, 50)
}

/** Put text on the clipboard. Falls back to the old way where the clipboard API is missing or refused */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Not allowed here (no permission, or the page isn't secure): try the old way
  }
  const focused = document.activeElement as HTMLElement | null
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('aria-hidden', 'true')
  area.tabIndex = -1
  area.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0'
  document.body.append(area)
  let ok = false
  try {
    area.select()
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  area.remove()
  focused?.focus?.()
  return ok
}

const copyWidget = (pos: number) =>
  Decoration.widget(
    pos + 1,
    (view, getPos) => {
      // The shared small icon button, lit so it reads over code. h-code-copy places it
      const b = iconButton({ label: 'Copy code', icon: 'copy', size: 'sm', variant: 'raised', className: 'h-code-copy', keepFocus: true })
      const tools = document.createElement('span')
      tools.className = 'h-code-tools'
      tools.contentEditable = 'false'
      tools.append(b)
      b.addEventListener('click', () => {
        const at = getPos()
        if (at === undefined) return
        const block = view.state.doc.resolve(at).parent
        void copyText(block.textContent).then((ok) => {
          if (!ok) return announce("Couldn't copy")
          announce('Copied')
          setIcon(b, 'check')
          b.setAttribute('aria-label', 'Copied')
          setTimeout(() => {
            setIcon(b, 'copy')
            b.setAttribute('aria-label', 'Copy code')
          }, 1500)
        })
      })
      return tools
    },
    { side: -1, key: 'copy', ignoreSelection: true, stopEvent: () => true },
  )

function copyButtons(doc: Node): DecorationSet {
  const decos: Decoration[] = []
  doc.descendants((n, pos) => {
    if (n.type.name === 'code_block') decos.push(copyWidget(pos))
    return n.isBlock && !n.isTextblock
  })
  return DecorationSet.create(doc, decos)
}

/**
 * A copy button in the top-right corner of every code block.
 *
 * After a change, only the textblocks it touched are checked: a code block
 * among them must have its button, anything else must not. Typing keeps the
 * buttons that are there. A reload that replaces the text in one step maps
 * them away, and they are made again here.
 */
export function copyPlugin() {
  return new Plugin<DecorationSet>({
    key: copyKey,
    state: {
      init: (_, state) => copyButtons(state.doc),
      apply(tr, set) {
        if (!tr.docChanged) return set
        const doc = tr.doc
        const mapped = set.map(tr.mapping, doc)
        const size = doc.content.size
        const touched: [number, number][] = []
        const fresh: Decoration[] = []
        let wrong = false
        for (const [from, to] of changedRanges(tr)) {
          doc.nodesBetween(Math.max(0, Math.min(from, size)), Math.max(0, Math.min(to, size)), (n, pos) => {
            if (!n.isTextblock) return n.isBlock
            if (touched.some(([a]) => a === pos)) return false
            touched.push([pos, pos + n.nodeSize])
            const here = mapped.find(pos, pos + n.nodeSize)
            if (n.type.name === 'code_block') {
              fresh.push(copyWidget(pos))
              if (here.length !== 1 || here[0]!.from !== pos + 1) wrong = true
            } else if (here.length) wrong = true
            return false
          })
        }
        if (!wrong) return mapped
        const kept = mapped.find().filter((d) => !touched.some(([a, b]) => d.from >= a && d.from <= b))
        return DecorationSet.create(doc, kept.concat(fresh))
      },
    },
    props: { decorations: (state) => copyKey.getState(state) },
  })
}
