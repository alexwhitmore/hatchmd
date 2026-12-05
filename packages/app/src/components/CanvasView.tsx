import { type CanvasDoc, type CanvasEdge, type CanvasNode, type History, bounds, canRedo, canUndo, edgePath, emptyHistory, facing as facingSide, newId, PRESET_COLORS, recordHistory, redoHistory, sameCanvas, serializeCanvas, type Side, tryParseCanvas, undoHistory } from '@hatch/canvas'
import { basename, isImagePath, stripExt } from '@hatch/vault'
import { type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAppState, useStore } from '../store.ts'
import { stamp } from '../assets.ts'
import { useResetOn } from '../hooks.ts'
import { Icon } from './Icon.tsx'
import { Button, MenuButton } from './ui.tsx'
import { anchorOf, box, colorOf, GRID, gridPx, nearestSide, opposite, snap, withColor } from './canvas/geometry.ts'
import { FilePicker, NodeBox, type NodeHandlers, nodeKind, nodeLabel } from './canvas/nodes.tsx'

const SAVE_MS = 400
const POLL_MS = 2000
const MIN_ZOOM = 0.1
const MAX_ZOOM = 3
type View = { x: number; y: number; zoom: number }
type Drag =
  | { kind: 'pan'; sx: number; sy: number; view: View }
  | { kind: 'move'; sx: number; sy: number; start: Map<string, { x: number; y: number }>; moved: boolean }
  | { kind: 'resize'; id: string; sx: number; sy: number; w: number; h: number }
  | { kind: 'connect'; from: string; side: Side; x: number; y: number }
  | { kind: 'marquee'; sx: number; sy: number; x: number; y: number; add: Set<string> }

export function CanvasView() {
  const store = useStore()
  const vault = useAppState((s) => s.vault)!
  const path = useAppState((s) => s.activePath)!
  const isMac = store.platform.os === 'mac' || store.platform.os === 'ios'
  const [doc, setDoc] = useState<CanvasDoc | null>(null)
  /** The file on disk isn't a canvas right now (mid-sync, a conflict): show it read-only and never save over it */
  const [broken, setBroken] = useState<string | null>(null)
  const [view, setView] = useState<View>({ x: 0, y: 0, zoom: 1 })
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [adding, setAdding] = useState(false)
  const [status, setStatus] = useState('')
  const stage = useRef<HTMLDivElement>(null)
  const rootEl = useRef<HTMLDivElement>(null)
  const docRef = useRef<CanvasDoc | null>(null)
  /** Undo and redo. The ref is the truth (several changes can land before a render), the state redraws the buttons */
  const [history, setHistoryState] = useState<History<CanvasDoc>>(() => emptyHistory())
  const historyRef = useRef(history)
  /** The board as it was before the card text being typed, or the drag in progress. Each becomes one undo step when it ends */
  const editBase = useRef<CanvasDoc | null>(null)
  const dragBase = useRef<CanvasDoc | null>(null)
  /** What is on disk, as far as we know: the last text read or written */
  const lastText = useRef<string>('')
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saving = useRef(false)
  /** A move is under way: no save until it is done */
  const held = useRef(false)
  const brokenRef = useRef(false)
  const dragRef = useRef<Drag | null>(null)
  const pathRef = useRef(path)
  docRef.current = doc
  dragRef.current = drag
  brokenRef.current = !!broken

  // -- load, save and outside changes ---------------------------------------

  const flush = useCallback(async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = null
    if (held.current) return
    const d = docRef.current
    if (!d || brokenRef.current) return
    const text = serializeCanvas(d)
    if (text === lastText.current) return
    const target = pathRef.current
    saving.current = true
    store.set({ saveState: 'saving' })
    try {
      await vault.write(target, text)
      lastText.current = text
      store.set({ saveState: 'saved' })
    } catch (e) {
      store.set({ saveState: 'error', error: `Couldn't save the canvas: ${(e as Error).message}` })
      // Keep the edits and try again shortly
      if (!saveTimer.current) saveTimer.current = setTimeout(() => void flush(), 3000)
    } finally {
      saving.current = false
    }
  }, [store, vault])

  const setHistory = useCallback((h: History<CanvasDoc>) => {
    historyRef.current = h
    setHistoryState(h)
  }, [])

  /** Show a new board now. docRef moves at once, so a second change in the same event builds on the first */
  const apply = useCallback((next: CanvasDoc) => {
    docRef.current = next
    setDoc(next)
  }, [])

  const saveSoon = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => void flush(), SAVE_MS)
  }, [flush])

  /** Typing in a card is one undo step, taken when the edit ends */
  const commitEdit = useCallback(() => {
    const base = editBase.current
    editBase.current = null
    if (base && docRef.current) setHistory(recordHistory(historyRef.current, base, docRef.current, sameCanvas))
  }, [setHistory])

  /** Change the board. `step: false` leaves undo alone, for changes that are gathered into one step by the caller */
  const update = useCallback(
    (fn: (d: CanvasDoc) => CanvasDoc, step = true) => {
      const d = docRef.current
      if (brokenRef.current || !d) return
      const next = fn(d)
      if (step) {
        commitEdit()
        setHistory(recordHistory(historyRef.current, d, next))
      }
      if (next !== d) apply(next)
      saveSoon()
    },
    [apply, commitEdit, saveSoon, setHistory],
  )

  /** A drag or resize ended: one undo step for the whole gesture, then save */
  const commitDrag = () => {
    const base = dragBase.current
    dragBase.current = null
    if (brokenRef.current || !docRef.current) return
    if (base) setHistory(recordHistory(historyRef.current, base, docRef.current, sameCanvas))
    saveSoon()
  }

  const forgetHistory = useCallback(() => {
    editBase.current = null
    dragBase.current = null
    setHistory(emptyHistory())
  }, [setHistory])

  /** Take a version from outside (disk, a restore). Returns false if it isn't a canvas. */
  const take = useCallback((text: string, fit = false) => {
    lastText.current = text
    const d = tryParseCanvas(text)
    if (!d) {
      setBroken('This canvas file can’t be read right now. It may be in the middle of syncing, or have a conflict to fix. Hatch won’t change it until it can be read.')
      forgetHistory()
      return false
    }
    setBroken(null)
    // Steps recorded against the old file don't fit the new one. Undoing them would silently throw away what came from outside
    forgetHistory()
    apply(d)
    if (fit) requestAnimationFrame(() => fitTo(d.nodes, true))
    return true
    // Runs on these dependencies only, on purpose
  }, [])

  useResetOn(path, () => {
    setDoc(null)
    setHistoryState(emptyHistory())
    setBroken(null)
    setSelected(new Set())
    setSelectedEdge(null)
    setEditing(null)
  })
  useEffect(() => {
    let cancelled = false
    pathRef.current = path
    historyRef.current = emptyHistory()
    editBase.current = dragBase.current = null
    vault
      .read(path)
      .then((text) => {
        if (cancelled) return
        if (!take(text, true)) apply({ nodes: [], edges: [] })
      })
      .catch((e) => !cancelled && store.set({ error: `Couldn't open the canvas: ${(e as Error).message}` }))
    // The store flushes the open file before renames, deletes and quits
    store.registerSync({
      flush,
      retarget: (from, to) => {
        if (from === pathRef.current && to) pathRef.current = to
      },
      holds: (p) => p === pathRef.current && !!saveTimer.current,
      hold: () => {
        const saved = flush()
        held.current = true
        return saved
      },
      release: () => {
        held.current = false
        void flush()
      },
      applyExternal: (p, text) => {
        if (p !== pathRef.current) return false
        if (saveTimer.current) clearTimeout(saveTimer.current)
        saveTimer.current = null
        return take(text)
      },
    })
    // Reading never rejects (a failed read counts as no change), so nothing waits on this
    const check = async () => {
      // Never swap the board while there are unsaved edits, a save in flight or a drag
      if (saveTimer.current || saving.current || held.current || document.hidden || dragRef.current) return
      const before = lastText.current
      const disk = await vault.read(pathRef.current).catch(() => null)
      // Closed while reading: the answer belongs to a view that's gone
      if (cancelled) return
      if (disk === null || disk === lastText.current || saveTimer.current || saving.current || before !== lastText.current) return
      take(disk)
    }
    const poll = setInterval(() => void check(), POLL_MS)
    return () => {
      cancelled = true
      clearInterval(poll)
      // Closing never drops edits, even mid-move
      held.current = false
      void flush()
      store.registerSync(null)
    }
    // Runs on these dependencies only, on purpose
  }, [path, vault])

  // -- coordinates ------------------------------------------------------------

  const toBoard = useCallback(
    (cx: number, cy: number) => {
      const r = stage.current!.getBoundingClientRect()
      return { x: (cx - r.left - view.x) / view.zoom, y: (cy - r.top - view.y) / view.zoom }
    },
    [view],
  )

  const fitTo = (nodes: CanvasNode[], opening = false) => {
    const el = stage.current
    if (!el) return
    const r = el.getBoundingClientRect()
    if (!nodes.length) return setView({ x: r.width / 2, y: r.height / 3, zoom: 1 })
    const b = bounds(nodes)
    const pad = 64
    const zoom = Math.min(1, Math.max(MIN_ZOOM, Math.min((r.width - pad * 2) / b.width, (r.height - pad * 2) / b.height)))
    // Opening a big board on a phone: start readable at its top left, not shrunk to fit. Fit to screen still shows it all
    if (opening && r.width < 760 && zoom < 0.5) return setView({ zoom: 0.5, x: 16 - b.x * 0.5, y: 16 - b.y * 0.5 })
    setView({ zoom, x: r.width / 2 - (b.x + b.width / 2) * zoom, y: r.height / 2 - (b.y + b.height / 2) * zoom })
  }

  const zoomAt = (factor: number, cx?: number, cy?: number) => {
    const r = stage.current!.getBoundingClientRect()
    const px = cx ?? r.left + r.width / 2
    const py = cy ?? r.top + r.height / 2
    setView((v) => {
      const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom * factor))
      const k = zoom / v.zoom
      return { zoom, x: px - r.left - (px - r.left - v.x) * k, y: py - r.top - (py - r.top - v.y) * k }
    })
  }

  // Wheel: pan, or zoom with Ctrl/Cmd (and trackpad pinch, which sends ctrlKey)
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('.h-canvas-node-scroll') && !e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY)
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })

  // -- editing helpers --------------------------------------------------------

  const centerPoint = () => {
    const r = stage.current!.getBoundingClientRect()
    return toBoard(r.left + r.width / 2, r.top + r.height / 2)
  }

  const addNode = (node: Omit<CanvasNode, 'id'>, edit = false) => {
    const n = { ...node, id: newId() } as CanvasNode
    update((d) => ({ ...d, nodes: n.type === 'group' ? [n, ...d.nodes] : [...d.nodes, n] }))
    setSelected(new Set([n.id]))
    setSelectedEdge(null)
    if (edit) setEditing(n.id)
    setStatus(`${nodeKind(n)} added`)
    return n
  }

  const addCard = (at = centerPoint()) => addNode({ type: 'text', text: '', x: snap(at.x - 130), y: snap(at.y - 40), width: 260, height: 120 }, true)

  const addGroup = () => {
    const sel = docRef.current?.nodes.filter((n) => selected.has(n.id)) ?? []
    const c = centerPoint()
    const b = sel.length ? bounds(sel) : { x: c.x - 200, y: c.y - 150, width: 400, height: 300 }
    addNode({ type: 'group', label: 'Group', x: b.x - 30, y: b.y - 50, width: b.width + 60, height: b.height + 80 })
  }

  const addFile = (file: string, at = centerPoint()) => {
    const img = isImagePath(file)
    return addNode({ type: 'file', file, x: snap(at.x - 160), y: snap(at.y - 120), width: img ? 320 : 400, height: img ? 240 : 300 })
  }

  const removeSelection = () => {
    if (selectedEdge) {
      update((d) => ({ ...d, edges: d.edges.filter((e) => e.id !== selectedEdge) }))
      setSelectedEdge(null)
      setStatus('Connection removed')
      return
    }
    if (!selected.size) return
    const n = selected.size
    update((d) => ({ ...d, nodes: d.nodes.filter((x) => !selected.has(x.id)), edges: d.edges.filter((e) => !selected.has(e.fromNode) && !selected.has(e.toNode)) }))
    setSelected(new Set())
    setStatus(n === 1 ? 'Removed 1 item' : `Removed ${n} items`)
    stage.current?.focus()
  }

  const setColor = (color: string | undefined) => {
    if (selectedEdge) update((d) => ({ ...d, edges: d.edges.map((e) => (e.id === selectedEdge ? withColor(e, color) : e)) }))
    else update((d) => ({ ...d, nodes: d.nodes.map((n) => (selected.has(n.id) ? withColor(n, color) : n)) }))
  }

  const step = (dir: 'undo' | 'redo') => {
    if (brokenRef.current || dragRef.current) return
    commitEdit()
    const d = docRef.current
    if (!d) return
    const r = dir === 'undo' ? undoHistory(historyRef.current, d) : redoHistory(historyRef.current, d)
    if (!r) return setStatus(dir === 'undo' ? 'Nothing to undo' : 'Nothing to redo')
    setHistory(r.history)
    apply(r.value)
    saveSoon()
    setEditing(null)
    // Keep the selection that still exists
    const ids = new Set(r.value.nodes.map((n) => n.id))
    setSelected((sel) => ([...sel].every((id) => ids.has(id)) ? sel : new Set([...sel].filter((id) => ids.has(id)))))
    setSelectedEdge((id) => (id && r.value.edges.some((e) => e.id === id) ? id : null))
    const left = dir === 'undo' ? r.history.past.length : r.history.future.length
    setStatus(`${dir === 'undo' ? 'Undone' : 'Redone'}. ${left === 0 ? 'Nothing more' : left === 1 ? '1 more step' : `${left} more steps`} to ${dir}`)
    // The focused card or button may be gone or disabled now. Keep the keyboard on the board
    requestAnimationFrame(() => {
      const a = document.activeElement as HTMLButtonElement | null
      if (!a || a === document.body || a.disabled || !rootEl.current?.contains(a)) stage.current?.focus()
    })
  }

  /** Undo pressed in the empty card that the last step made (a stray double-click): take the card away again */
  const undoNewCard = (id: string) => {
    const before = historyRef.current.past.at(-1)
    if (!before || before.nodes.some((n) => n.id === id)) return false
    editBase.current = null
    step('undo')
    return true
  }

  const onHistoryKey = (e: ReactKeyboardEvent) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return
    const k = e.key.toLowerCase()
    const redo = (k === 'z' && e.shiftKey) || (k === 'y' && !isMac && e.ctrlKey && !e.shiftKey)
    if (!redo && !(k === 'z' && !e.shiftKey)) return
    // Fields keep their own undo while you type in them
    if ((e.target as HTMLElement).closest('textarea,input,select,[contenteditable="true"]')) return
    e.preventDefault()
    e.stopPropagation()
    step(redo ? 'redo' : 'undo')
  }

  const openNode = (n: CanvasNode) => {
    if (n.type === 'file') {
      if (isImagePath(n.file)) return
      void flush().then(() => store.open(n.file))
    } else if (n.type === 'link') {
      if (/^https?:\/\//i.test(n.url)) window.open(n.url, '_blank', 'noopener,noreferrer')
    } else setEditing(n.id)
  }

  /** Nodes a group drags along: anything fully inside it. */
  const inside = (g: CanvasNode, nodes: CanvasNode[]) => nodes.filter((n) => n.id !== g.id && n.x >= g.x && n.y >= g.y && n.x + n.width <= g.x + g.width && n.y + n.height <= g.y + g.height)

  // -- pointer handling ---------------------------------------------------------

  // Two-finger pinch on touch screens
  const touches = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ dist: number; view: View; cx: number; cy: number } | null>(null)
  const spread = () => {
    const [a, b] = [...touches.current.values()] as [{ x: number; y: number }, { x: number; y: number }]
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }
  }

  const onStageDown = (e: ReactPointerEvent) => {
    if (e.pointerType === 'touch') {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (touches.current.size === 2) {
        pinch.current = { ...spread(), view }
        setDrag(null)
        return
      }
    }
    if (e.button !== 0 && e.button !== 1) return
    const t = e.target as HTMLElement
    if (t !== stage.current && !t.classList.contains('h-canvas-world') && !t.classList.contains('h-canvas-edges')) return
    setEditing(null)
    commitEdit()
    setSelectedEdge(null)
    stage.current!.setPointerCapture(e.pointerId)
    if (e.shiftKey && e.button === 0) {
      const p = toBoard(e.clientX, e.clientY)
      setDrag({ kind: 'marquee', sx: p.x, sy: p.y, x: p.x, y: p.y, add: new Set(selected) })
    } else {
      if (!e.shiftKey) setSelected(new Set())
      setDrag({ kind: 'pan', sx: e.clientX, sy: e.clientY, view })
    }
  }

  const onNodeDown = (e: ReactPointerEvent, n: CanvasNode) => {
    if (e.button !== 0 || editing === n.id) return
    const t = e.target as HTMLElement
    if (t.closest('a,button,textarea,input')) return
    e.stopPropagation()
    setSelectedEdge(null)
    let sel = selected
    if (e.shiftKey || e.metaKey || e.ctrlKey) {
      sel = new Set(selected)
      if (sel.has(n.id)) sel.delete(n.id)
      else sel.add(n.id)
    } else if (!selected.has(n.id)) sel = new Set([n.id])
    setSelected(sel)
    const d = docRef.current!
    const moving = new Map<string, { x: number; y: number }>()
    for (const x of d.nodes) {
      if (!sel.has(x.id)) continue
      moving.set(x.id, { x: x.x, y: x.y })
      if (x.type === 'group') for (const c of inside(x, d.nodes)) moving.set(c.id, { x: c.x, y: c.y })
    }
    // Capture on the node, not the stage, so a double-click still lands on the node
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    dragBase.current = d
    setDrag({ kind: 'move', sx: e.clientX, sy: e.clientY, start: moving, moved: false })
  }

  const onResizeDown = (e: ReactPointerEvent, n: CanvasNode) => {
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    dragBase.current = docRef.current
    setDrag({ kind: 'resize', id: n.id, sx: e.clientX, sy: e.clientY, w: n.width, h: n.height })
  }

  const onHandleDown = (e: ReactPointerEvent, n: CanvasNode, side: Side) => {
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    const p = toBoard(e.clientX, e.clientY)
    setDrag({ kind: 'connect', from: n.id, side, x: p.x, y: p.y })
  }

  const onMove = (e: ReactPointerEvent) => {
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pinch.current && touches.current.size === 2) {
      const now = spread()
      const p0 = pinch.current
      const r = stage.current!.getBoundingClientRect()
      const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (p0.view.zoom * now.dist) / Math.max(1, p0.dist)))
      const bx = (p0.cx - r.left - p0.view.x) / p0.view.zoom
      const by = (p0.cy - r.top - p0.view.y) / p0.view.zoom
      setView({ zoom, x: now.cx - r.left - bx * zoom, y: now.cy - r.top - by * zoom })
      return
    }
    if (!drag) return
    if (drag.kind === 'pan') return setView({ ...drag.view, x: drag.view.x + e.clientX - drag.sx, y: drag.view.y + e.clientY - drag.sy })
    if (drag.kind === 'move') {
      const dx = (e.clientX - drag.sx) / view.zoom
      const dy = (e.clientY - drag.sy) / view.zoom
      if (!drag.moved && Math.hypot(dx, dy) * view.zoom < 3) return
      if (!drag.moved) setDrag({ ...drag, moved: true })
      const snapOn = !e.altKey
      const d = docRef.current
      if (d) apply({ ...d, nodes: d.nodes.map((n) => (drag.start.has(n.id) ? { ...n, x: snapOn ? snap(drag.start.get(n.id)!.x + dx) : Math.round(drag.start.get(n.id)!.x + dx), y: snapOn ? snap(drag.start.get(n.id)!.y + dy) : Math.round(drag.start.get(n.id)!.y + dy) } : n)) })
      return
    }
    if (drag.kind === 'resize') {
      const w = Math.max(80, snap(drag.w + (e.clientX - drag.sx) / view.zoom))
      const h = Math.max(40, snap(drag.h + (e.clientY - drag.sy) / view.zoom))
      const d = docRef.current
      if (d) apply({ ...d, nodes: d.nodes.map((n) => (n.id === drag.id ? { ...n, width: w, height: h } : n)) })
      return
    }
    const p = toBoard(e.clientX, e.clientY)
    setDrag({ ...drag, x: p.x, y: p.y })
  }

  const onUp = (e: ReactPointerEvent) => {
    touches.current.delete(e.pointerId)
    if (touches.current.size < 2) pinch.current = null
    if (!drag) return
    setDrag(null)
    if ((drag.kind === 'move' && drag.moved) || drag.kind === 'resize') commitDrag()
    else if (drag.kind === 'marquee') {
      const x0 = Math.min(drag.sx, drag.x)
      const y0 = Math.min(drag.sy, drag.y)
      const x1 = Math.max(drag.sx, drag.x)
      const y1 = Math.max(drag.sy, drag.y)
      const sel = new Set(drag.add)
      for (const n of docRef.current!.nodes) if (n.x >= x0 && n.y >= y0 && n.x + n.width <= x1 && n.y + n.height <= y1) sel.add(n.id)
      setSelected(sel)
    } else if (drag.kind === 'connect') {
      const hit = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-node]')
      const to = hit?.dataset.node
      const d = docRef.current!
      const target = to && to !== drag.from ? d.nodes.find((n) => n.id === to) : null
      if (target) {
        const p = toBoard(e.clientX, e.clientY)
        const toSide = nearestSide(target, p)
        connect(drag.from, to!, drag.side, toSide)
      } else {
        // Dropped on empty board: make a new card there, already connected
        const p = toBoard(e.clientX, e.clientY)
        const dist = Math.hypot(p.x - (anchorOf(d, drag.from, drag.side)?.x ?? p.x), p.y - (anchorOf(d, drag.from, drag.side)?.y ?? p.y))
        if (dist > 40) {
          // The card and its connection are one undo step
          const before = historyRef.current
          const n = addCard({ x: p.x + 130, y: p.y + 40 })
          connect(drag.from, n.id, drag.side, opposite(drag.side))
          if (docRef.current !== d) setHistory(recordHistory(before, d))
        }
      }
    }
  }

  const connect = (from: string, to: string, fromSide: Side, toSide: Side) => {
    if (docRef.current?.edges.some((x) => x.fromNode === from && x.toNode === to)) return
    const edge: CanvasEdge = { id: newId(), fromNode: from, fromSide, toNode: to, toSide, toEnd: 'arrow' }
    update((d) => ({ ...d, edges: [...d.edges, edge] }))
    setStatus('Connected')
  }

  // -- keyboard -------------------------------------------------------------------

  const onKey = (e: ReactKeyboardEvent) => {
    const t = e.target as HTMLElement
    if (t.closest('textarea,input,a,button,select')) return
    const mod = e.metaKey || e.ctrlKey
    if ((e.key === 'Delete' || e.key === 'Backspace') && (selected.size || selectedEdge)) {
      e.preventDefault()
      removeSelection()
    } else if (e.key === 'Escape') {
      setSelected(new Set())
      setSelectedEdge(null)
    } else if (mod && e.key === 'a') {
      e.preventDefault()
      setSelected(new Set(docRef.current?.nodes.map((n) => n.id)))
    } else if (mod && (e.key === '=' || e.key === '+')) {
      e.preventDefault()
      zoomAt(1.25)
    } else if (mod && e.key === '-') {
      e.preventDefault()
      zoomAt(0.8)
    } else if (e.shiftKey && e.key === '!') {
      fitTo(docRef.current?.nodes ?? [])
    } else if (e.key.startsWith('Arrow') && selected.size) {
      e.preventDefault()
      const step = e.shiftKey ? 50 : GRID
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
      if (e.altKey) {
        update((d) => ({ ...d, nodes: d.nodes.map((n) => (selected.has(n.id) ? { ...n, width: Math.max(80, n.width + dx), height: Math.max(40, n.height + dy) } : n)) }))
      } else update((d) => ({ ...d, nodes: d.nodes.map((n) => (selected.has(n.id) ? { ...n, x: n.x + dx, y: n.y + dy } : n)) }))
    } else if (e.key === 'Enter' && selected.size === 1) {
      e.preventDefault()
      const n = docRef.current!.nodes.find((x) => selected.has(x.id))
      if (n) openNode(n)
    } else if (e.key === 'n' && !mod && !e.altKey) {
      e.preventDefault()
      addCard()
    }
  }

  // -- drop images and notes ------------------------------------------------------

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    const at = toBoard(e.clientX, e.clientY)
    const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/'))
    let i = 0
    for (const f of files) {
      const ext = f.type.split('/')[1]!.replace('jpeg', 'jpg').replace('svg+xml', 'svg')
      const saved = await vault.saveAttachment(pathRef.current, f.name || `Pasted image ${stamp()}.${ext}`, new Uint8Array(await f.arrayBuffer()))
      addFile(saved.path, { x: at.x + i * 30, y: at.y + i * 30 })
      i++
    }
    const text = e.dataTransfer.getData('text/plain')
    if (!files.length && text) {
      const p = vault.resolveLink(text.replace(/^\[\[|\]\]$/g, ''))
      if (p) addFile(p, at)
      else if (/^https?:\/\//.test(text)) addNode({ type: 'link', url: text.trim(), x: snap(at.x - 200), y: snap(at.y - 30), width: 400, height: 80 })
      else addNode({ type: 'text', text, x: snap(at.x - 130), y: snap(at.y - 40), width: 260, height: 120 })
    }
  }

  const onPaste = async (e: React.ClipboardEvent) => {
    if ((e.target as HTMLElement).closest('textarea,input')) return
    const img = [...e.clipboardData.files].find((f) => f.type.startsWith('image/'))
    if (img) {
      e.preventDefault()
      const ext = img.type.split('/')[1]!.replace('jpeg', 'jpg').replace('svg+xml', 'svg')
      const saved = await vault.saveAttachment(pathRef.current, `Pasted image ${stamp()}.${ext}`, new Uint8Array(await img.arrayBuffer()))
      addFile(saved.path)
      return
    }
    const text = e.clipboardData.getData('text/plain').trim()
    if (!text) return
    e.preventDefault()
    if (/^https?:\/\/\S+$/.test(text)) addNode({ type: 'link', url: text, ...box(centerPoint(), 400, 80) })
    else addNode({ type: 'text', text, ...box(centerPoint(), 260, 120) })
  }

  // -- render ---------------------------------------------------------------------

  // Cards get one stable set of handlers, so moving one card doesn't re-render (and re-parse) the rest
  const live = useRef<NodeHandlers>(null!)
  live.current = {
    onDown: onNodeDown,
    onResize: onResizeDown,
    onHandle: onHandleDown,
    onOpen: openNode,
    onEdit: (id, patch) => {
      editBase.current ??= docRef.current
      update((d) => ({ ...d, nodes: d.nodes.map((x) => (x.id === id ? ({ ...x, ...patch } as CanvasNode) : x)) }), false)
    },
    onDoneEditing: () => {
      commitEdit()
      setEditing(null)
      stage.current?.focus()
    },
    onUndoNew: (id) => undoNewCard(id),
    onFocus: (id) => !selected.has(id) && setSelected(new Set([id])),
    onLink: (t) => void flush().then(() => store.openLink(t)),
  }
  const handlers = useMemo<NodeHandlers>(
    () => ({
      onDown: (e, n) => live.current.onDown(e, n),
      onResize: (e, n) => live.current.onResize(e, n),
      onHandle: (e, n, sd) => live.current.onHandle(e, n, sd),
      onOpen: (n) => live.current.onOpen(n),
      onEdit: (id, p) => live.current.onEdit(id, p),
      onDoneEditing: () => live.current.onDoneEditing(),
      onUndoNew: (id) => live.current.onUndoNew(id),
      onFocus: (id) => live.current.onFocus(id),
      onLink: (t) => live.current.onLink(t),
    }),
    [],
  )

  const nodes = doc?.nodes ?? []
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])
  const groups = nodes.filter((n) => n.type === 'group')
  const items = nodes.filter((n) => n.type !== 'group')
  const single = selected.size === 1 ? byId.get([...selected][0]!) : undefined
  const marquee = drag?.kind === 'marquee' ? drag : null
  const resizingId = drag?.kind === 'resize' ? drag.id : null

  const connecting = drag?.kind === 'connect' ? drag : null
  const connectPath = (() => {
    if (!connecting) return null
    const from = byId.get(connecting.from)
    if (!from) return null
    const ghost = { id: '_', type: 'text', text: '', x: connecting.x, y: connecting.y, width: 0, height: 0 } as CanvasNode
    return edgePath(from, ghost, { fromSide: connecting.side, toSide: opposite(connecting.side) }).d
  })()

  if (!doc) return <div className="h-canvas" aria-busy="true" />

  return (
    <div className="h-canvas" ref={rootEl} onKeyDown={onHistoryKey}>
      <h1 className="sr-only">{basename(stripExt(path))}</h1>
      <div className="h-toolbar h-canvas-toolbar" role="toolbar" aria-label="Canvas">
        <Button variant="ghost" icon="plus" className="h-canvas-tool" onClick={() => addCard()} tooltip="Add card" aria-keyshortcuts="N">
          <span className="h-canvas-tool-text">Card</span>
        </Button>
        <Button variant="ghost" icon="file" className="h-canvas-tool" onClick={() => setAdding(true)} tooltip="Add note or image" aria-expanded={adding}>
          <span className="h-canvas-tool-text">Note or image</span>
        </Button>
        <Button variant="ghost" icon="canvas" className="h-canvas-tool" onClick={addGroup} tooltip="Add group">
          <span className="h-canvas-tool-text">Group</span>
        </Button>
        <span className="h-toolbar-sep h-canvas-sep" aria-hidden="true" />
        <button type="button" className="h-icon-btn" onClick={() => step('undo')} disabled={!!broken || !canUndo(history)} aria-label="Undo" aria-keyshortcuts={isMac ? 'Meta+Z' : 'Control+Z'}>
          <Icon name="undo" />
        </button>
        <button type="button" className="h-icon-btn" onClick={() => step('redo')} disabled={!!broken || !canRedo(history)} aria-label="Redo" aria-keyshortcuts={isMac ? 'Meta+Shift+Z' : 'Control+Shift+Z Control+Y'}>
          <Icon name="redo" />
        </button>
        <span className="h-toolbar-sep h-canvas-sep" aria-hidden="true" />
        <button type="button" className="h-icon-btn" onClick={() => zoomAt(0.8)} aria-label="Zoom out">
          <Icon name="minus" />
        </button>
        <Button variant="ghost" className="h-canvas-tool h-canvas-zoom" onClick={() => fitTo(nodes)} aria-label={`Zoom ${Math.round(view.zoom * 100)}%. Fit to screen`} tooltip="Fit to screen" aria-keyshortcuts="Shift+1">
          {Math.round(view.zoom * 100)}%
        </Button>
        <button type="button" className="h-icon-btn" onClick={() => zoomAt(1.25)} aria-label="Zoom in">
          <Icon name="plus" />
        </button>
      </div>

      {broken && (
        <div className="h-canvas-broken" role="alert">
          <Icon name="alert" size={15} /> {broken}
        </div>
      )}
      {adding && <FilePicker vault={vault} onPick={(p) => (setAdding(false), addFile(p), stage.current?.focus())} onClose={() => (setAdding(false), stage.current?.focus())} />}

      {(single || selectedEdge || selected.size > 1) && !editing && (
        <div className="h-toolbar h-canvas-selbar" role="toolbar" aria-label="Selection">
          {[undefined, '1', '2', '3', '4', '5', '6'].map((c) => (
            <button key={c ?? 'none'} type="button" className="h-swatch h-canvas-swatch" data-color={c ?? 'none'} style={{ '--sw': colorOf(c) ?? 'var(--h-border-strong)' } as CSSProperties} aria-label={c ? `Color ${PRESET_COLORS[c]}` : 'No color'} data-tip={c ? PRESET_COLORS[c] : 'No color'} onClick={() => setColor(c)} />
          ))}
          <span className="h-toolbar-sep h-canvas-sep" aria-hidden="true" />
          {single && single.type !== 'group' && single.type !== 'file' && (
            <Button variant="ghost" icon="edit" className="h-canvas-tool" onClick={() => openNode(single)}>
              Edit
            </Button>
          )}
          {single?.type === 'file' && !isImagePath(single.file) && (
            <Button variant="ghost" icon="open" className="h-canvas-tool" onClick={() => openNode(single)}>
              Open
            </Button>
          )}
          {single?.type === 'group' && (
            <Button variant="ghost" icon="edit" className="h-canvas-tool" onClick={() => setEditing(single.id)}>
              Rename
            </Button>
          )}
          {single && (
            <MenuButton
              label="Connections"
              icon="link"
              className="h-icon-btn"
              items={() => {
                const others = nodes
                  .filter((o) => o.id !== single.id)
                  .sort((a, b) => Math.hypot(a.x - single.x, a.y - single.y) - Math.hypot(b.x - single.x, b.y - single.y))
                  .slice(0, 12)
                const mine = doc.edges.filter((e) => e.fromNode === single.id || e.toNode === single.id)
                const linked = new Set(mine.map((e) => (e.fromNode === single.id ? e.toNode : e.fromNode)))
                return [
                  ...others
                    .filter((o) => !linked.has(o.id))
                    .map((o) => ({ label: `Connect to ${nodeLabel(o)}`, icon: 'plus' as const, onSelect: () => connect(single.id, o.id, facingSide(single, o), facingSide(o, single)) })),
                  ...(mine.length ? (['separator'] as const) : []),
                  ...mine.map((e) => {
                    const o = byId.get(e.fromNode === single.id ? e.toNode : e.fromNode)
                    return {
                      label: `Remove connection ${e.fromNode === single.id ? 'to' : 'from'} ${o ? nodeLabel(o) : 'item'}`,
                      icon: 'x' as const,
                      danger: true,
                      onSelect: () => {
                        update((d) => ({ ...d, edges: d.edges.filter((x) => x.id !== e.id) }))
                        setStatus('Connection removed')
                      },
                    }
                  }),
                ]
              }}
            />
          )}
          <Button variant="ghost" icon="trash" className="danger-text h-canvas-tool" onClick={removeSelection}>
            Delete
          </Button>
        </div>
      )}

      <div
        ref={stage}
        className={`h-canvas-stage${drag?.kind === 'pan' ? ' is-panning' : ''}`}
        tabIndex={0}
        role="application"
        aria-roledescription="canvas"
        aria-label={`${basename(stripExt(path))}. ${items.length} items. Tab to move between items. Press N to add a card.`}
        onPointerDown={onStageDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={(e) => {
          touches.current.delete(e.pointerId)
          pinch.current = null
          // Whatever moved before the cancel is kept and saved
          if (drag && (drag.kind === 'resize' || (drag.kind === 'move' && drag.moved))) commitDrag()
          setDrag(null)
        }}
        onDoubleClick={(e) => {
          const t = e.target as HTMLElement
          if (t === stage.current || t.classList.contains('h-canvas-world') || t.classList.contains('h-canvas-edges')) addCard(toBoard(e.clientX, e.clientY))
        }}
        onKeyDown={onKey}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => void onDrop(e)}
        onPaste={(e) => void onPaste(e)}
        style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${gridPx(view.zoom)}px ${gridPx(view.zoom)}px` }}
      >
        <div className="h-canvas-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
          {groups.map((n) => (
            <NodeBox key={n.id} n={n} vault={vault} path={path} selected={selected.has(n.id)} editing={editing === n.id} resizing={resizingId === n.id} h={handlers} />
          ))}
          <svg className="h-canvas-edges" aria-hidden="true">
            <defs>
              <marker id="h-canvas-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 z" fill="context-stroke" />
              </marker>
            </defs>
            {doc.edges.map((e) => {
              const a = byId.get(e.fromNode)
              const b = byId.get(e.toNode)
              if (!a || !b) return null
              const p = edgePath(a, b, e)
              const color = colorOf(e.color)
              return (
                <g key={e.id} className={`h-canvas-edge${selectedEdge === e.id ? ' is-selected' : ''}`} style={color ? ({ '--edge': color } as CSSProperties) : undefined}>
                  <path
                    className="h-canvas-edge-hit"
                    d={p.d}
                    onPointerDown={(ev) => {
                      ev.stopPropagation()
                      setSelected(new Set())
                      setSelectedEdge(e.id)
                      stage.current?.focus()
                    }}
                  />
                  <path className="h-canvas-edge-line" d={p.d} markerEnd={e.toEnd === 'none' ? undefined : 'url(#h-canvas-arrow)'} markerStart={e.fromEnd === 'arrow' ? 'url(#h-canvas-arrow)' : undefined} />
                  {e.label && (
                    <text className="h-canvas-edge-label" x={p.mid.x} y={p.mid.y} textAnchor="middle" dominantBaseline="middle">
                      {e.label}
                    </text>
                  )}
                </g>
              )
            })}
            {connectPath && <path className="h-canvas-edge-line is-ghost" d={connectPath} markerEnd="url(#h-canvas-arrow)" />}
          </svg>
          {items.map((n) => (
            <NodeBox key={n.id} n={n} vault={vault} path={path} selected={selected.has(n.id)} editing={editing === n.id} resizing={resizingId === n.id} h={handlers} />
          ))}
          {marquee && <div className="h-canvas-marquee" style={{ left: Math.min(marquee.sx, marquee.x), top: Math.min(marquee.sy, marquee.y), width: Math.abs(marquee.x - marquee.sx), height: Math.abs(marquee.y - marquee.sy) }} />}
        </div>
        {!nodes.length && (
          <div className="h-canvas-empty">
            <p>Double-click anywhere to add a card.</p>
            <p>Drop images or paste links. Drag from a card's edge to connect it.</p>
          </div>
        )}
      </div>

      {/* A plain outline of the board for screen readers */}
      <div className="h-visually-hidden">
        <h2>Outline</h2>
        <ul>
          {nodes.map((n) => {
            const outs = doc.edges.filter((e) => e.fromNode === n.id).map((e) => byId.get(e.toNode))
            return (
              <li key={n.id}>
                {nodeKind(n)}: {nodeLabel(n)}
                {outs.length > 0 && `. Connects to ${outs.map((o) => (o ? nodeLabel(o) : '')).join(', ')}`}
              </li>
            )
          })}
        </ul>
      </div>
      <div className="h-visually-hidden" role="status" aria-live="polite">
        {status}
      </div>
    </div>
  )
}
