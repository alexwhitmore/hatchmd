// Dragging rows in the file tree to move them. Drop on a folder to move into
// it, on a note to move next to it, on the empty space to move to the top of
// the vault. The highlight is set straight on the row being hovered, so a
// drag never re-renders the tree.

import { type DragEvent, type RefObject, useRef } from 'react'
import { moveTarget } from './fileMoves.ts'
import type { Store } from './store.ts'
import { folderOf } from './treeFolder.ts'

const TYPE = 'application/x-hatch-path'
/** Hover this long over a closed folder and it opens */
const OPEN_AFTER = 700

export function useTreeDrag(store: Store, wrapRef: RefObject<HTMLElement | null>, onMoved?: (to: string) => void) {
  const drag = useRef<{ path: string; over: string | null; ok: boolean; marked: HTMLElement | null; timer: ReturnType<typeof setTimeout> | null }>({
    path: '',
    over: null,
    ok: false,
    marked: null,
    timer: null,
  })

  const rowOf = (target: EventTarget | null) => (target as HTMLElement | null)?.closest?.<HTMLElement>('[role="treeitem"]') ?? null
  const mark = (el: HTMLElement | null) => {
    const d = drag.current
    if (d.marked === el) return
    d.marked?.classList.remove('drop-target')
    d.marked = el
    el?.classList.add('drop-target')
  }
  const hover = (folder: string | null) => {
    const d = drag.current
    if (d.timer) clearTimeout(d.timer)
    d.timer = null
    if (folder && !store.state.expanded[folder]) d.timer = setTimeout(() => store.toggleFolder(folder, true), OPEN_AFTER)
  }
  const end = () => {
    mark(null)
    hover(null)
    wrapRef.current?.querySelector('.h-tree-row.dragging')?.classList.remove('dragging')
    drag.current = { path: '', over: null, ok: false, marked: null, timer: null }
  }

  return {
    onDragStart: (e: DragEvent) => {
      const row = rowOf(e.target)
      const path = row?.dataset.path
      // Not while a name is being typed
      if (!row || !path || row.querySelector('.h-rename')) return e.preventDefault()
      end()
      drag.current.path = path
      e.dataTransfer.setData(TYPE, path)
      e.dataTransfer.effectAllowed = 'move'
      row.classList.add('dragging')
    },
    onDragOver: (e: DragEvent) => {
      const d = drag.current
      const v = store.state.vault
      // Only rows of this tree: files dragged in from outside are not for here
      if (!d.path || !v) return
      const row = rowOf(e.target)
      // A folder takes it in, a note with pages takes it among them, a note's folder takes it, the empty space is the top
      const into = row?.classList.contains('folder') ? row.dataset.path! : row?.dataset.pages
      const folder = !row ? '' : (into ?? folderOf(row.dataset.path ?? ''))
      if (folder !== d.over) {
        d.over = folder
        const target = moveTarget(v, d.path, folder)
        // A note doesn't go among its own pages
        d.ok = !!target && !('error' in target) && d.path !== `${folder}.md`
        hover(into ? folder : null)
        const sel = CSS.escape(folder)
        mark(!d.ok ? null : folder ? (wrapRef.current?.querySelector<HTMLElement>(`[data-path="${sel}"], [data-pages="${sel}"]`) ?? null) : wrapRef.current)
      }
      if (!d.ok) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
    },
    onDragLeave: (e: DragEvent) => {
      if (!drag.current.path || wrapRef.current?.contains(e.relatedTarget as Node | null)) return
      mark(null)
      hover(null)
      drag.current.over = null
    },
    onDrop: (e: DragEvent) => {
      const { path, over, ok } = drag.current
      end()
      if (!path || over === null || !ok) return
      e.preventDefault()
      void store.moveTo(path, over).then((to) => to && onMoved?.(to))
    },
    onDragEnd: end,
  }
}
