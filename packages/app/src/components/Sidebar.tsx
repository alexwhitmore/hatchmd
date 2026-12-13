import type { TreeNode, Vault } from '@hatch/vault'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useAppState, useStore } from '../store.ts'
import { SearchButton, SettingsButton } from './SidebarButtons.tsx'
import { useAutoKeep, useNotesSync } from '../notesSync.ts'
import { Icon } from './Icon.tsx'
import { IconPicker } from './IconPicker.tsx'
import { Confirm, Menu, type MenuEntry } from './ui.tsx'
import { isImeKey, touchFirst } from '@hatch/ui-dom'
import { AccountButton } from './Account.tsx'
import { SitesButton } from './SitesButton.tsx'
import { SidebarCard } from './SidebarCard.tsx'
import { folderForClick, folderOf } from '../treeFolder.ts'
import { describeCounts, folderCounts, folderToDelete } from '../fileMoves.ts'
import { useTreeDrag } from '../treeDrag.ts'
import { MovePicker } from './MovePicker.tsx'
import { CANDIDATES } from '../candidate.ts'
import { ResizeHandle, SIDEBAR_SIZE } from './ResizeHandle.tsx'
import { withPages } from '../treePages.ts'
import { BOARD as BOARD_PREFIX, isSessions } from '../views.ts'
import { VaultButton } from './VaultButton.tsx'

type NewKind = 'note' | 'folder' | 'canvas' | 'base'
type MenuAt = HTMLElement | { x: number; y: number }

const isNarrow = () => typeof innerWidth === 'number' && innerWidth < 760
const FINE_POINTER = typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches

interface Row {
  node: TreeNode
  level: number
  setsize: number
  posinset: number
  parent: string | null
  /** A folder shown as one row that opens its board (candidates), never a list of its notes */
  board?: boolean
  /** A note with pages inside it: the folder named after it, whose contents show under the note */
  pages?: string
}

/** The folder a row opens and closes: a folder itself, or the folder of a note's pages */
const foldsOpen = (row: Row) => row.pages ?? (row.node.kind === 'folder' && !row.board ? row.node.path : null)

function flatten(nodes: TreeNode[], expanded: Record<string, boolean>, boards: ReadonlySet<string>, level = 1, parent: string | null = null, out: Row[] = []): Row[] {
  const items = withPages(nodes, boards)
  items.forEach(({ node, pages }, i) => {
    const board = boards.has(node.path)
    out.push({ node, level, setsize: items.length, posinset: i + 1, parent, ...(board ? { board } : {}), ...(pages ? { pages: pages.path } : {}) })
    const inner = pages ?? (node.kind === 'folder' && !board ? node : null)
    if (inner && expanded[inner.path]) flatten(inner.children ?? [], expanded, boards, level + 1, node.path, out)
  })
  return out
}

/**
 * Folders that are a board, not a list: Candidates, once it holds candidate
 * notes. A job can get hundreds of applicants, so they live on the board
 * (and in search), not as rows here.
 */
function boardFolders(tree: TreeNode[], vault: Vault | null): ReadonlySet<string> {
  const folder = tree.find((n) => n.kind === 'folder' && n.path === CANDIDATES)
  const holdsCandidates = (n: TreeNode): boolean => (n.kind === 'note' ? vault?.get(n.path)?.frontmatter.stage !== undefined : (n.children ?? []).some(holdsCandidates))
  return new Set(folder && vault && holdsCandidates(folder) ? [folder.path] : [])
}

/** A menu item's key, where there is a keyboard: a phone has no F2 or Delete key */
const keyHint = (key: string) => (touchFirst() ? undefined : key)

export function Sidebar() {
  const store = useStore()
  const tree = useAppState((s) => s.tree)
  const expanded = useAppState((s) => s.expanded)
  const open = useAppState((s) => s.sidebarOpen)
  const active = useAppState((s) => s.activePath)
  const features = useAppState((s) => s.features)
  // Where new items go. Read again whenever the pick, the open note or the tree changes.
  useAppState((s) => s.treeFolder)
  const createIn = store.currentFolder()

  const vault = useAppState((s) => s.vault)
  const boards = useMemo(() => boardFolders(tree, vault), [tree, vault])
  const rows = useMemo(() => flatten(tree, expanded, boards), [tree, expanded, boards])
  const [focused, setFocused] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  // row: null is the menu for the top of the vault (empty space in the tree)
  const [menu, setMenu] = useState<{ row: Row | null; at: MenuAt } | null>(null)
  const [addMenu, setAddMenu] = useState<HTMLElement | null>(null)
  /** The row that was just made and is being named for the first time */
  const created = useRef<string | null>(null)
  const [iconFor, setIconFor] = useState<{ path: string; folder: boolean; anchor: HTMLElement } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  /** A folder with notes or files in it, about to be deleted with them */
  const [confirmFolder, setConfirmFolder] = useState<{ path: string; what: string } | null>(null)
  /** The row "Move to folder" was chosen for */
  const [moving, setMoving] = useState<string | null>(null)
  const treeRef = useRef<HTMLDivElement>(null)
  const asideRef = useRef<HTMLElement>(null)
  const wrapRef = useRef<HTMLElement>(null)

  // Big vaults: only the rows in view (plus a margin) are in the DOM
  const VIRTUAL_AFTER = 150
  const virtual = rows.length > VIRTUAL_AFTER
  const [view, setView] = useState({ top: 0, height: 800, row: 28 })
  // Measured before paint, so a long tree never draws a frame of rows for a guessed height
  useLayoutEffect(() => {
    const wrap = wrapRef.current
    if (!wrap || !virtual) return
    const measure = () => {
      const first = treeRef.current?.querySelector<HTMLElement>('[role="treeitem"]')
      const row = first?.getBoundingClientRect().height || (isNarrow() ? 40 : 28)
      setView({ top: wrap.scrollTop, height: wrap.clientHeight, row })
    }
    measure()
    let raf = 0
    const onScroll = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => setView((v) => ({ ...v, top: wrap.scrollTop, height: wrap.clientHeight })))
    }
    wrap.addEventListener('scroll', onScroll, { passive: true })
    const ro = new ResizeObserver(measure)
    ro.observe(wrap)
    return () => {
      cancelAnimationFrame(raf)
      wrap.removeEventListener('scroll', onScroll)
      ro.disconnect()
    }
  }, [virtual])
  const OVERSCAN = 20
  const start = virtual ? Math.max(0, Math.floor(view.top / view.row) - OVERSCAN) : 0
  const end = virtual ? Math.min(rows.length, Math.ceil((view.top + view.height) / view.row) + OVERSCAN) : rows.length
  const shown = virtual ? rows.slice(start, end) : rows

  // Phone drawer: move focus in when it opens; the rest of the app goes inert. The drawer is still sliding in, so
  // focus must not scroll it into view: that jumps it partway in, then back as the slide goes on
  useEffect(() => {
    if (!open || !isNarrow()) return
    const main = document.getElementById('h-main')
    main?.setAttribute('inert', '')
    requestAnimationFrame(() => (asideRef.current?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]') ?? asideRef.current?.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true }))
    return () => main?.removeAttribute('inert')
  }, [open])
  const typeahead = useRef({ text: '', at: 0 })

  // Roving tabindex target: the focused row, else the active note, else the first row
  const tabStop = rows.some((r) => r.node.path === focused) ? focused : rows.some((r) => r.node.path === active) ? active : (rows[0]?.node.path ?? null)

  const focusRow = useCallback(
    (path: string) => {
      setFocused(path)
      // A row outside the rendered window: scroll it into range first
      const wrap = wrapRef.current
      const i = rows.findIndex((r) => r.node.path === path)
      if (wrap && i >= 0 && rows.length > 150) {
        const y = i * view.row
        if (y < wrap.scrollTop || y + view.row > wrap.scrollTop + wrap.clientHeight) {
          wrap.scrollTop = Math.max(0, y - wrap.clientHeight / 2)
          setView((v) => ({ ...v, top: wrap.scrollTop }))
        }
      }
      const tryFocus = (n: number) =>
        requestAnimationFrame(() => {
          const el = treeRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)
          if (el) el.focus({ preventScroll: false })
          else if (n > 0) tryFocus(n - 1)
        })
      tryFocus(3)
    },
    [rows, view.row],
  )

  // Mod+Shift+E: focus the tree at the current note
  useEffect(() => {
    const onReveal = () => {
      if (!store.state.sidebarOpen) store.toggleSidebar(true)
      if (store.state.activePath) focusRow(store.state.activePath)
      else if (rows[0]) focusRow(rows[0].node.path)
    }
    addEventListener('hatch:focus-tree', onReveal)
    return () => removeEventListener('hatch:focus-tree', onReveal)
  }, [store, rows, focusRow])

  /** Make something in a folder ('' is the top of the vault), then let the person name it right there */
  const create = async (kind: NewKind, folder: string) => {
    const path = await (kind === 'note' ? store.newNote(folder) : kind === 'folder' ? store.newFolder(folder) : kind === 'canvas' ? store.newCanvas(folder) : store.newBase(folder))
    if (!path) return
    store.expandTo(path)
    // The folder it went into opens, so the new row is there to rename
    if (folder && !store.state.expanded[folder]) store.toggleFolder(folder, true)
    created.current = path
    setRenaming(path)
  }
  /** Renaming is over. A note that was just made gets the caret, ready to write. Anything else keeps focus on its row. */
  const renameDone = (from: string, path: string) => {
    setRenaming(null)
    const fresh = created.current === from
    created.current = null
    if (!fresh || !path.endsWith('.md')) return focusRow(path)
    setFocused(path)
    const toEditor = (n: number) =>
      requestAnimationFrame(() => {
        // Something else was started meanwhile (another new item, a menu): leave focus there
        if (created.current || document.activeElement?.closest('.h-rename, .h-menu, dialog')) return
        const view = store.state.activePath === path ? store.editor?.view : null
        if (view?.dom.isConnected) {
          if (!view.hasFocus()) view.focus()
        } else if (n > 0) toEditor(n - 1)
      })
    toEditor(30)
  }
  const newItems = (folder: string, suffix = ''): MenuEntry[] => [
    { label: `New note${suffix}`, icon: 'plus', onSelect: () => void create('note', folder) },
    { label: `New folder${suffix}`, icon: 'folder', onSelect: () => void create('folder', folder) },
    ...(features.canvas ? [{ label: `New canvas${suffix}`, icon: 'canvas', onSelect: () => void create('canvas', folder) } as MenuEntry] : []),
    ...(features.collections ? [{ label: `New collection${suffix}`, icon: 'base', onSelect: () => void create('base', folder) } as MenuEntry] : []),
  ]

  /** What a note can hold. Folders and canvases only once it holds something, so a plain note's menu stays short */
  const pageItems = (folder: string, hasPages: boolean): MenuEntry[] => [
    { label: 'New page inside', icon: 'plus', onSelect: () => void create('note', folder) },
    ...(features.collections ? [{ label: 'New collection inside', icon: 'base', onSelect: () => void create('base', folder) } as MenuEntry] : []),
    ...(hasPages
      ? ([
          { label: 'New folder inside', icon: 'folder', onSelect: () => void create('folder', folder) },
          ...(features.canvas ? [{ label: 'New canvas inside', icon: 'canvas', onSelect: () => void create('canvas', folder) }] : []),
        ] as MenuEntry[])
      : []),
  ]

  const menuFor = (row: Row | null): MenuEntry[] => {
    // Empty space in the tree: the top of the vault, and what the sidebar lists
    if (!row) return [...newItems('').slice(0, 2), 'separator', { label: 'Show recent notes', icon: 'history', checked: store.state.prefs.recents, onSelect: () => store.setPrefs({ recents: !store.state.prefs.recents }) }]
    const { node } = row
    if (node.kind === 'folder') {
      return [
        ...newItems(node.path, ' here'),
        'separator',
        { label: 'Open as board', icon: 'list', onSelect: () => store.openBoard(node.path) },
        { label: 'Set icon', icon: 'smile', onSelect: () => setIconFor({ path: node.path, folder: true, anchor: rowEl(node.path)! }) },
        ...(store.state.folderIcons[node.path] ? [{ label: 'Remove icon', icon: 'x' as const, onSelect: () => void store.setFolderIcon(node.path, null) }] : []),
        { label: 'Rename', icon: 'edit', hint: keyHint('F2'), onSelect: () => setRenaming(node.path) },
        { label: 'Move to folder', icon: 'folder', onSelect: () => setMoving(node.path) },
        'separator',
        { label: 'Delete', icon: 'trash', danger: true, hint: keyHint('Del'), onSelect: () => void askDeleteFolder(node.path) },
      ]
    }
    return [
      // The note already open needs no Open
      ...(node.path === store.state.activePath ? [] : [{ label: 'Open', icon: 'file' as const, onSelect: () => store.open(node.path) }]),
      // A note holds pages, collections and more in the folder named after it, made on first use
      ...(node.kind === 'note' ? pageItems(row.pages ?? node.path.replace(/\.md$/, ''), !!row.pages) : []),
      { label: 'New note next to this', icon: 'plus', onSelect: () => void create('note', folderOf(node.path)) },
      { label: 'Rename', icon: 'edit', hint: keyHint('F2'), onSelect: () => setRenaming(node.path) },
      { label: 'Move to folder', icon: 'folder', onSelect: () => setMoving(node.path) },
      // Icons are a note property, so only notes can have one
      ...(node.kind === 'note' ? [{ label: 'Set icon', icon: 'smile' as const, onSelect: () => setIconFor({ path: node.path, folder: false, anchor: rowEl(node.path)! }) }] : []),
      favoriteItem(store, node.path),
      'separator',
      { label: 'Delete', icon: 'trash', danger: true, hint: keyHint('Del'), onSelect: () => deleteFile(node.path) },
    ]
  }
  // A note goes at once, with Undo in the message. A file Undo can't bring back whole asks first
  const deleteFile = (path: string) => (store.undoableDelete(path) ? void store.deleteNote(path) : setConfirmDelete(path))
  const rowEl = (path: string) => treeRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)
  /**
   * An empty folder just goes. One with notes or files in it asks first, and says how many go with it.
   * The folder is read from the disk first: a file another app put there counts too.
   */
  const askDeleteFolder = async (path: string) => {
    const v = store.state.vault
    if (!v) return
    const counts = await folderToDelete(v, path).catch(() => folderCounts(v, path))
    if (!counts) return void store.deleteFolder(path)
    setConfirmFolder({ path, what: describeCounts(counts) })
  }
  const drag = useTreeDrag(store, wrapRef, (to) => focusRow(to))
  /** Opening a row also chooses where new items go: the folder itself, or the note's folder */
  const activate = (node: TreeNode) => {
    if (boards.has(node.path)) store.openBoard(node.path)
    else if (node.kind === 'folder') store.toggleFolder(node.path)
    else store.open(node.path)
    store.setCurrentFolder(folderForClick(node))
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (renaming) return
    const i = rows.findIndex((r) => r.node.path === (document.activeElement as HTMLElement)?.dataset.path)
    const row = rows[i]
    if (!row) return
    const { node } = row
    // A board row opens like a note: there is nothing under it to expand. A note with pages opens and closes like a folder
    const folds = foldsOpen(row)
    const go = (j: number) => rows[j] && focusRow(rows[j].node.path)
    switch (e.key) {
      case 'ArrowDown':
        go(Math.min(i + 1, rows.length - 1))
        break
      case 'ArrowUp':
        go(Math.max(i - 1, 0))
        break
      case 'Home':
        go(0)
        break
      case 'End':
        go(rows.length - 1)
        break
      case 'ArrowRight':
        if (folds && !expanded[folds]) store.toggleFolder(folds, true)
        else if (folds && rows[i + 1]?.parent === node.path) go(i + 1)
        break
      case 'ArrowLeft':
        if (folds && expanded[folds]) store.toggleFolder(folds, false)
        else if (row.parent) focusRow(row.parent)
        break
      case 'Enter':
      case ' ':
        activate(node)
        break
      case '*':
        for (const r of rows) {
          const f = foldsOpen(r)
          if (r.parent === row.parent && f) store.toggleFolder(f, true)
        }
        break
      case 'F2':
        setRenaming(node.path)
        break
      case 'Delete':
      case 'Backspace':
        if (node.kind !== 'folder') deleteFile(node.path)
        else void askDeleteFolder(node.path)
        break
      case 'ContextMenu':
        setMenu({ row, at: rowEl(node.path)! })
        break
      case 'F10':
        if (!e.shiftKey) return
        setMenu({ row, at: rowEl(node.path)! })
        break
      case 'Escape':
        store.editor?.view.focus()
        break
      default: {
        if (e.key.length !== 1 || e.metaKey || e.ctrlKey || e.altKey) return
        const t = typeahead.current
        const now = performance.now()
        t.text = now - t.at > 500 ? e.key.toLowerCase() : t.text + e.key.toLowerCase()
        t.at = now
        const order = [...rows.slice(i + 1), ...rows.slice(0, i + 1)]
        const hit = order.find((r) => r.node.name.toLowerCase().startsWith(t.text))
        if (hit) focusRow(hit.node.path)
        break
      }
    }
    e.preventDefault()
  }

  return (
    <>
      <div className={`h-scrim ${open ? 'show' : ''}`} onClick={() => store.toggleSidebar(false)} aria-hidden />
      <aside
        id="h-sidebar"
        ref={asideRef}
        className={`h-sidebar ${open ? 'open' : ''}`}
        aria-label="Sidebar"
        {...(!open ? { inert: true } : {})}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && isNarrow()) {
            e.stopPropagation()
            store.toggleSidebar(false)
            requestAnimationFrame(() => document.querySelector<HTMLElement>('.h-sidebar-toggle')?.focus())
          }
        }}
      >
        <ResizeHandle side={SIDEBAR_SIZE} />
        <div className="h-sidebar-top drag">
          {/* Top left, where an app switcher lives. The top bar shows it while the sidebar is hidden */}
          {open && (
            <span className="h-sidebar-sites no-drag">
              <SitesButton />
            </span>
          )}
          <VaultButton />
          <button
            type="button"
            className="h-icon-btn no-drag h-tree-add"
            aria-label="New"
            data-tip="New note, folder and more"
            aria-haspopup="menu"
            aria-expanded={!!addMenu}
            onClick={(e) => setAddMenu(addMenu ? null : e.currentTarget)}
          >
            <Icon name="plus" />
          </button>
        </div>

        <SearchButton />

        {features.sessions && <SessionsLink />}

        <SidebarLists />

        <nav
          className="h-tree-wrap"
          aria-label="Notes"
          ref={wrapRef}
          // Empty space under the rows is the top of the vault
          onClick={(e) => {
            if (!(e.target as HTMLElement).closest('[role="treeitem"]')) store.setCurrentFolder('')
          }}
          onContextMenu={(e) => {
            if ((e.target as HTMLElement).closest('[role="treeitem"]')) return
            e.preventDefault()
            setMenu({ row: null, at: { x: e.clientX, y: e.clientY } })
          }}
          // Drag a row onto a folder to move it there, or onto the empty space for the top of the vault
          {...drag}
        >
          <div
            className="h-tree"
            role="tree"
            aria-label="Notes"
            tabIndex={-1}
            ref={treeRef}
            onKeyDown={onKeyDown}
            style={virtual ? { paddingTop: start * view.row, paddingBottom: (rows.length - end) * view.row } : undefined}
          >
            {shown.map((row) => (
              <TreeRow
                key={row.node.path}
                row={row}
                expanded={!!expanded[row.pages ?? row.node.path]}
                current={row.board ? active === `${BOARD_PREFIX}${row.node.path}` : row.node.path === active}
                target={row.pages ? row.pages === createIn : row.node.kind === 'folder' && row.node.path === createIn}
                tabbable={row.node.path === (shown.some((r) => r.node.path === tabStop) ? tabStop : shown[0]?.node.path)}
                renaming={renaming === row.node.path}
                fresh={renaming === row.node.path && created.current === row.node.path}
                onFocus={setFocused}
                onActivate={activate}
                onRenameDone={(path) => renameDone(row.node.path, path)}
                onMenu={(at) => setMenu({ row, at })}
              />
            ))}
          </div>
          {rows.length === 0 && <p className="h-tree-empty">No notes yet. Press the + button to make one.</p>}
        </nav>

        <SidebarCard />

        <div className="h-sidebar-foot">
          <AccountButton />
          <SettingsButton />
        </div>
      </aside>
      {menu && <Menu anchor={menu.at} items={menuFor(menu.row)} label={menu.row ? `${menu.row.node.name} actions` : 'New at the top of the vault'} onClose={() => setMenu(null)} />}
      {addMenu && <Menu anchor={addMenu} items={[...newItems(createIn), 'separator', { label: 'From the template gallery', icon: 'cards', onSelect: () => store.set({ galleryOpen: true }) }, { label: 'Import notes', icon: 'open', onSelect: () => store.set({ importOpen: true }) }]} label={createIn ? `New in ${createIn}` : 'New at the top of the vault'} onClose={() => setAddMenu(null)} />}
      {iconFor && (
        <IconPicker
          anchor={iconFor.anchor}
          onClose={() => setIconFor(null)}
          onPick={(icon) => {
            if (iconFor.folder) void store.setFolderIcon(iconFor.path, icon)
            else void store.setNoteIcon(iconFor.path, icon)
          }}
        />
      )}
      <Confirm
        open={!!confirmDelete}
        title="Delete file?"
        body={`“${confirmDelete?.split('/').pop()}” will be deleted from your vault. This can't be undone from Hatch.`}
        action="Delete"
        onResult={(ok) => {
          const p = confirmDelete
          setConfirmDelete(null)
          if (ok && p) void store.deleteNote(p)
        }}
      />
      <Confirm
        open={!!confirmFolder}
        title="Delete folder?"
        body={`“${confirmFolder?.path.split('/').pop()}” and the ${confirmFolder?.what || 'folders'} in it will be deleted from your vault.${store.history.enabled ? ' History keeps the last text of each note.' : ''}`}
        action="Delete"
        onResult={(ok) => {
          const f = confirmFolder
          setConfirmFolder(null)
          if (ok && f) void store.deleteFolder(f.path)
        }}
      />
      <MovePicker path={moving} onClose={() => setMoving(null)} onMoved={(to) => focusRow(to)} />
    </>
  )
}

/** Pin a file to the sidebar's Favorites, or take it off */
export function favoriteItem(store: ReturnType<typeof useStore>, path: string): MenuEntry {
  const on = store.state.favorites.includes(path)
  // An action, not a switch: the menu closes and the star in the next one shows the new state
  return { label: on ? 'Unfavorite' : 'Favorite', icon: on ? 'starFilled' : 'star', keywords: 'bookmark pin star', onSelect: () => void store.setFavorite(path, !on) }
}

const RECENTS = 5
const fileIcon = (path: string) => (path.endsWith('.canvas') ? 'canvas' : path.endsWith('.base') ? 'base' : 'file')

/** Favorites and recent notes, above the tree. Each shows only when it has something in it */
function SidebarLists() {
  const store = useStore()
  const vault = useAppState((s) => s.vault)
  // Titles, icons and which files are still there
  useAppState((s) => s.indexVersion)
  useAppState((s) => s.tree)
  const active = useAppState((s) => s.activePath)
  const favorites = useAppState((s) => s.favorites)
  const recents = useAppState((s) => s.recents)
  const showRecents = useAppState((s) => s.prefs.recents)
  const [closed, setClosed] = useState<Record<string, boolean>>(() => store.platform.settings.get('sidebar-closed', {}))
  const toggle = (id: string) => {
    const next = { ...closed, [id]: !closed[id] }
    store.platform.settings.set('sidebar-closed', next)
    setClosed(next)
  }
  if (!vault) return null
  const fav = favorites.filter((p) => vault.has(p))
  const rec = showRecents ? recents.filter((p) => vault.has(p)).slice(0, RECENTS) : []
  const list = (id: string, title: string, paths: string[], remove?: (p: string) => MenuEntry) =>
    paths.length > 0 && (
      <section className="h-side-list" aria-label={title}>
        <button type="button" className="h-side-head" aria-expanded={!closed[id]} onClick={() => toggle(id)}>
          <Icon name="chevron" size={12} className={`h-chevron ${closed[id] ? '' : 'open'}`} />
          {title}
        </button>
        {!closed[id] && (
          <ul>
            {paths.map((p) => (
              <SideItem key={p} path={p} current={p === active} menu={remove?.(p)} />
            ))}
          </ul>
        )}
      </section>
    )
  return (
    <>
      {list('favorites', 'Favorites', fav, (p) => ({ label: 'Remove from favorites', icon: 'x', onSelect: () => void store.setFavorite(p, false) }))}
      {list('recents', 'Recents', rec)}
    </>
  )
}

/**
 * Agent sessions, with how many are waiting on the person (desktop); a browser opens a page saying it's
 * in the desktop app. Sessions are read only once the page was opened, so not before the person chose to.
 */
function SessionsLink() {
  const store = useStore()
  const bridge = store.platform.sessions
  const current = useAppState((s) => isSessions(s.activePath))
  const [needs, setNeeds] = useState(0)
  const used = current || store.platform.settings.get('sessions:used', false)
  useNotesSync(bridge, used)
  useAutoKeep(bridge, used)
  useEffect(() => {
    if (!bridge || !used) return
    let live = true
    const read = () =>
      void bridge.board().then(
        (b) => live && setNeeds(b.cards.filter((c) => c.column === 'needs').length),
        () => {},
      )
    read()
    const off = bridge.onChange(read)
    return () => {
      live = false
      off()
    }
  }, [bridge, used])
  if (!bridge && store.platform.kind !== 'web') return null
  return (
    <ul className="h-side-nav" aria-label="Places">
      <li>
        <button type="button" className="h-side-item" aria-current={current ? 'page' : undefined} onClick={() => store.openSessions()}>
          <span className="h-tree-icon" aria-hidden>
            <Icon name="command" size={16} />
          </span>
          <span className="h-tree-label">Agent sessions</span>
          {needs > 0 && (
            <span className="h-badge accent h-side-count">
              <span className="h-visually-hidden">, {needs} waiting on you</span>
              <span aria-hidden>{needs}</span>
            </span>
          )}
        </button>
      </li>
    </ul>
  )
}

function SideItem({ path, current, menu }: { path: string; current: boolean; menu?: MenuEntry }) {
  const store = useStore()
  const meta = store.state.vault?.get(path)
  const icon = meta?.frontmatter.icon
  const [at, setAt] = useState<MenuAt | null>(null)
  // Named like its row in the tree
  const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.(md|canvas|base)$/i, '')
  return (
    <li>
      <button
        type="button"
        className="h-side-item"
        aria-current={current ? 'page' : undefined}
        data-tip={path}
        onClick={() => store.open(path)}
        onContextMenu={(e) => {
          if (!menu) return
          e.preventDefault()
          setAt({ x: e.clientX, y: e.clientY })
        }}
      >
        <span className="h-tree-icon" aria-hidden>
          {typeof icon === 'string' && icon ? <span className="h-emoji">{icon}</span> : <Icon name={fileIcon(path)} size={16} />}
        </span>
        <span className="h-tree-label">{name}</span>
      </button>
      {at && menu && <Menu anchor={at} items={[{ label: 'Open', icon: 'file', onSelect: () => store.open(path) }, menu]} label={`${name} actions`} onClose={() => setAt(null)} />}
    </li>
  )
}

interface RowProps {
  row: Row
  expanded: boolean
  current: boolean
  /** New items go in this folder */
  target: boolean
  tabbable: boolean
  renaming: boolean
  /** Just made: the name field holds on to focus while the new note opens behind it */
  fresh: boolean
  onFocus(path: string): void
  onActivate(node: TreeNode): void
  /** Called with the row's path once renaming is over (its new path if it changed) */
  onRenameDone(path: string): void
  onMenu(at: MenuAt): void
}

const TreeRow = memo(function TreeRow({ row, expanded, current, target, tabbable, renaming, fresh, onFocus, onActivate, onRenameDone, onMenu }: RowProps) {
  const store = useStore()
  const { node, level } = row
  const isFolder = node.kind === 'folder' && !row.board
  const folderIcon = useAppState((s) => (isFolder ? s.folderIcons[node.path] : undefined))
  const noteIcon = useAppState((s) => (!isFolder ? (s.vault?.get(node.path)?.frontmatter.icon as string | undefined) : undefined))
  // A note with pages: its own icon, else one set on the folder of its pages
  const pagesIcon = useAppState((s) => (row.pages ? s.folderIcons[row.pages] : undefined))
  const icon = folderIcon ?? noteIcon ?? pagesIcon

  return (
    <div
      role="treeitem"
      data-path={node.path}
      data-pages={row.pages}
      aria-level={level}
      aria-setsize={row.setsize}
      aria-posinset={row.posinset}
      aria-expanded={isFolder || row.pages ? expanded : undefined}
      aria-selected={current}
      aria-current={current ? 'page' : undefined}
      tabIndex={tabbable ? 0 : -1}
      className={`h-tree-row ${isFolder ? 'folder' : 'note'} ${row.board ? 'board' : ''} ${target ? 'create-target' : ''}`}
      // Dragging to move is for a mouse. On a touch screen a long press is the row's menu, which has "Move to folder"
      draggable={!renaming && FINE_POINTER}
      aria-description={target ? 'New items go here' : undefined}
      style={{ paddingLeft: 8 + (level - 1) * 16 }}
      onFocus={() => onFocus(node.path)}
      onClick={() => onActivate(node)}
      onContextMenu={(e) => {
        e.preventDefault()
        // Not the tree's own menu for empty space
        e.stopPropagation()
        onMenu({ x: e.clientX, y: e.clientY })
      }}
    >
      <span className="h-tree-chev" aria-hidden>
        {isFolder && <Icon name="chevron" size={12} className={`h-chevron ${expanded ? 'open' : ''}`} />}
        {row.pages && (
          // Pressing the note opens it. The arrow shows or hides its pages. Keys do the same with the arrow keys.
          <button
            type="button"
            className="h-icon-btn sm nested h-tree-toggle"
            tabIndex={-1}
            aria-hidden
            onClick={(e) => {
              e.stopPropagation()
              store.toggleFolder(row.pages!)
            }}
          >
            <Icon name="chevron" size={12} className={`h-chevron ${expanded ? 'open' : ''}`} />
          </button>
        )}
      </span>
      <span className="h-tree-icon" aria-hidden>
        {icon ? <span className="h-emoji">{icon}</span> : <Icon name={row.board ? 'list' : isFolder ? (expanded ? 'folderOpen' : 'folder') : node.kind === 'canvas' ? 'canvas' : node.kind === 'base' ? 'base' : node.kind === 'sheet' ? 'table' : 'file'} size={16} />}
      </span>
      {renaming ? (
        <RenameInput
          value={node.name}
          hold={fresh}
          onDone={(v) => {
            if (v === null || !v || v === node.name) return onRenameDone(node.path)
            // Naming something that was just made is not a change to take back
            if (node.kind === 'folder') return void store.renameFolder(node.path, v, { undo: !fresh }).then(onRenameDone)
            // The row has a new path now. The open note is the one sure to be in the tree.
            void store.renameNote(node.path, v, { undo: !fresh }).then(() => onRenameDone(store.state.activePath ?? node.path))
          }}
        />
      ) : (
        <span className="h-tree-label" data-tip-cut>{node.name}</span>
      )}
      {!renaming && (
        <button type="button"
          className="h-icon-btn sm xs nested h-tree-more"
          tabIndex={-1}
          aria-hidden
          onClick={(e) => {
            e.stopPropagation()
            onMenu(e.currentTarget)
          }}
        >
          <Icon name="more" size={14} />
        </button>
      )}
    </div>
  )
})

function RenameInput({ value, hold, onDone }: { value: string; hold?: boolean; onDone(v: string | null): void }) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  // A new note opens as it is made, and an empty note takes the caret. While
  // `hold` is set, focus that moves away without a click or Tab comes back here.
  const left = useRef({ pointer: -1e9, tab: false, done: false })
  useEffect(() => {
    if (!hold) return
    const onPointer = () => {
      left.current.pointer = performance.now()
    }
    // Taken back in the same tick focus lands elsewhere, so no keystroke goes astray
    const onFocusIn = (e: FocusEvent) => {
      const input = ref.current
      if (!input || e.target === input || !reclaim()) return
      const selection = [input.selectionStart, input.selectionEnd] as const
      input.focus()
      input.setSelectionRange(selection[0], selection[1])
    }
    addEventListener('pointerdown', onPointer, true)
    document.addEventListener('focusin', onFocusIn)
    return () => {
      removeEventListener('pointerdown', onPointer, true)
      document.removeEventListener('focusin', onFocusIn)
    }
    // Runs on these dependencies only, on purpose
  }, [hold])
  /** Focus left on its own (the new note opening), not by a click, Tab, Enter or Escape */
  const reclaim = () => {
    const l = left.current
    return !!hold && !l.done && !l.tab && performance.now() - l.pointer > 400 && document.hasFocus()
  }
  return (
    <input
      ref={ref}
      className="h-rename"
      defaultValue={value}
      aria-label="New name"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Tab') left.current.tab = true
        if ((e.key !== 'Enter' && e.key !== 'Escape') || isImeKey(e)) return
        left.current.done = true
        onDone(e.key === 'Enter' ? e.currentTarget.value.trim() : null)
      }}
      onBlur={(e) => {
        const l = left.current
        if (l.done) return
        // Focus comes straight back (see onFocusIn). If it went nowhere at all, fetch it.
        if (reclaim()) {
          const input = e.currentTarget
          requestAnimationFrame(() => input.isConnected && document.activeElement !== input && input.focus())
          return
        }
        l.done = true
        onDone(e.currentTarget.value.trim())
      }}
    />
  )
}
