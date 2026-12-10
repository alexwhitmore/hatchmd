import type { NodeType } from 'prosemirror-model'
import { liftListItem } from 'prosemirror-schema-list'
import type { Command, Transaction } from 'prosemirror-state'
import { findWrapping } from 'prosemirror-transform'

/** Task on and off for the caret's list item: a plain item becomes an open task, open becomes done, done becomes plain */
export function toggleTask(item: NodeType): Command {
  return (state, dispatch) => {
    const { $from } = state.selection
    for (let d = $from.depth; d > 0; d--) {
      const node = $from.node(d)
      if (node.type === item) {
        const next = node.attrs.checked === null ? false : node.attrs.checked ? null : true
        dispatch?.(state.tr.setNodeMarkup($from.before(d), undefined, { checked: next }))
        return true
      }
    }
    return false
  }
}

/** Bullets or numbers on and off for the caret's block. Switching kind keeps the list */
export function toggleList(list: NodeType, item: NodeType, ordered: boolean): Command {
  return (state, dispatch) => {
    const { $from } = state.selection
    for (let d = $from.depth; d > 0; d--) {
      const node = $from.node(d)
      if (node.type === list) {
        if (node.attrs.ordered === ordered) return liftListItem(item)(state, dispatch)
        dispatch?.(state.tr.setNodeMarkup($from.before(d), undefined, { ...node.attrs, ordered, marker: ordered ? '.' : '-', src: '' }))
        return true
      }
    }
    const range = $from.blockRange()
    // A block a list can't hold (a heading in a callout's title, a table cell) says no instead of throwing
    const wrapping = range && findWrapping(range, list, { ordered, marker: ordered ? '.' : '-' })
    if (!range || !wrapping) return false
    dispatch?.(state.tr.wrap(range, wrapping))
    return true
  }
}

/** Task on and off from anywhere: in a list it is {@link toggleTask}, a line outside a list becomes an open task */
export function taskAnywhere(list: NodeType, item: NodeType): Command {
  const task = toggleTask(item)
  const bullets = toggleList(list, item, false)
  return (state, dispatch) => {
    if (task(state)) return task(state, dispatch)
    if (!dispatch) return bullets(state)
    let wrapped: Transaction | null = null
    if (!bullets(state, (tr) => (wrapped = tr)) || !wrapped) return false
    const tr: Transaction = wrapped
    const { $from } = state.apply(tr).selection
    for (let d = $from.depth; d > 0; d--) {
      if ($from.node(d).type === item) {
        tr.setNodeMarkup($from.before(d), undefined, { checked: false })
        break
      }
    }
    dispatch(tr)
    return true
  }
}
