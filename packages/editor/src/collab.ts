import { collab, getVersion, receiveTransaction, sendableSteps } from 'prosemirror-collab'
import type { Node } from 'prosemirror-model'
import { type EditorState, Plugin, PluginKey, type Transaction } from 'prosemirror-state'
import { Step } from 'prosemirror-transform'
import { Decoration, DecorationSet } from 'prosemirror-view'

/**
 * Editing a note together: ProseMirror's collab plugin, plus other people's
 * cursors. The transport (who orders the steps) lives outside the editor.
 */

export interface RemoteCursor {
  id: string
  name: string
  /** A CSS color for their caret and selection */
  color: string
  anchor: number
  head: number
}

const cursorsKey = new PluginKey<DecorationSet>('hatch-cursors')

export function cursorsPlugin() {
  return new Plugin<DecorationSet>({
    key: cursorsKey,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, set) {
        const next = tr.getMeta(cursorsKey) as RemoteCursor[] | undefined
        if (next) return decorate(tr.doc, next)
        return set.map(tr.mapping, tr.doc)
      },
    },
    props: { decorations: (s) => cursorsKey.getState(s) },
  })
}

function decorate(doc: Node, cursors: RemoteCursor[]): DecorationSet {
  const size = doc.content.size
  const clamp = (n: number) => Math.max(0, Math.min(size, Math.floor(n)))
  const decos: Decoration[] = []
  for (const c of cursors) {
    const head = clamp(c.head)
    const anchor = clamp(c.anchor)
    const from = Math.min(head, anchor)
    const to = Math.max(head, anchor)
    if (from < to) decos.push(Decoration.inline(from, to, { class: 'h-remote-sel', style: `--h-peer: ${c.color}` }, { id: c.id }))
    decos.push(
      Decoration.widget(
        head,
        () => {
          const el = document.createElement('span')
          el.className = 'h-remote-caret'
          el.style.setProperty('--h-peer', c.color)
          el.setAttribute('aria-hidden', 'true')
          const label = document.createElement('span')
          label.className = 'h-remote-name'
          label.textContent = c.name
          el.append(label)
          return el
        },
        { key: `cursor-${c.id}-${c.name}-${c.color}`, side: 1, ignoreSelection: true },
      ),
    )
  }
  return DecorationSet.create(doc, decos)
}

export const setCursorsMeta = (tr: Transaction, cursors: RemoteCursor[]) => tr.setMeta(cursorsKey, cursors)

export { collab, getVersion, receiveTransaction, sendableSteps }

export function stepsFromJSON(state: EditorState, steps: unknown[]): Step[] {
  return steps.map((s) => Step.fromJSON(state.schema, s))
}
