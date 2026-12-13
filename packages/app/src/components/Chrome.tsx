import { countTextWords, countWords } from '@hatch/editor'
import { markdownToText } from '@hatch/text'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { syncLabel } from '../cloud.ts'
import { exportDeck, exportNote, presentNote } from '../deferred.ts'
import { makeDeck } from '../slidesPanel.tsx'
import { isDeck } from '@hatch/publish'
import { type Store, useAppState, useExternal, useStore } from '../store.ts'
import { hotkeyOf, panelHotkey } from '../hotkeys.ts'
import { HISTORY_PANEL, showHistory } from '../historyPanel.tsx'
import { isFilePath } from './FileView.tsx'
import { Icon } from './Icon.tsx'
import { favoriteItem } from './Sidebar.tsx'
import { hideFromAgentsItem } from './agentsItem.ts'
import { DomSlot, IconButton, MenuButton, type MenuEntry, Confirm, tipProps } from './ui.tsx'
import { SitesButton } from './SitesButton.tsx'
import { MovePicker } from './MovePicker.tsx'
import { PANEL_SIZE, ResizeHandle } from './ResizeHandle.tsx'
import { boardFolder, isBoard, isPluginView, isSessions } from '../views.ts'
import { sidebarHotkey } from '../commands.ts'
import { parseViewPath } from '@hatch/plugin-api'
import { usePluginViewTitle } from './PluginView.tsx'
import { openSendTo } from '../ai/sendTo.ts'

// -- Top bar ------------------------------------------------------------------------

export function TopBar() {
  const store = useStore()
  const saveState = useAppState((s) => s.saveState)
  const canBack = useAppState((s) => s.back.length > 0)
  const canForward = useAppState((s) => s.forward.length > 0)
  const path = useAppState((s) => s.activePath)
  const panel = useAppState((s) => s.panel)
  const sidebarOpen = useAppState((s) => s.sidebarOpen)
  const viewTitle = usePluginViewTitle(path)
  const title = useAppState((s) => {
    const p = s.activePath
    if (!p) return ''
    if (isSessions(p)) return 'Agent sessions'
    // A plugin's view: its title, and what it shows ("Chat", "general")
    if (isPluginView(p)) return parseViewPath(p)?.arg.split('/').pop() || viewTitle || ''
    if (isBoard(p)) return boardFolder(p).split('/').pop()!
    return (
      s.vault?.get(p)?.name ??
      p
        .split('/')
        .pop()!
        .replace(/\.(md|canvas|base)$/, '')
    )
  })
  // The folders above the open note, the nearest two
  const crumbs = useMemo(() => {
    const view = parseViewPath(path)
    if (view) return view.arg && viewTitle ? [viewTitle, ...view.arg.split('/').slice(0, -1)].slice(-3) : []
    const p = isSessions(path) ? '' : isBoard(path) ? boardFolder(path) : path
    const parts = p ? p.split('/').slice(0, -1) : []
    return parts.length > 2 ? ['…', ...parts.slice(-2)] : parts
  }, [path, viewTitle])
  const icon = useAppState((s) => (s.activePath ? (s.vault?.get(s.activePath)?.frontmatter.icon as string | undefined) : undefined))
  const panels = useExternal(store.plugins.panels, store.plugins.panels.all)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // A note with `slides: true` is a deck: it gets a Present button of its own
  const deck = useAppState((s) => !!s.activePath?.endsWith('.md') && isDeck(s.vault?.get(s.activePath)?.frontmatter ?? {}))
  // Slides is turned off (Settings, Features): no Present, no Turn into slides, no slide exports
  const slides = useAppState((s) => s.features.slides)
  const locked = useAppState((s) => s.activeLocked && !!s.activePath?.endsWith('.md'))
  const hotkeys = useAppState((s) => s.prefs.hotkeys)

  const [moving, setMoving] = useState<string | null>(null)
  // The palette's "Move note to a folder" opens the same picker
  useEffect(() => {
    const onMove = () => store.state.activePath && setMoving(store.state.activePath)
    addEventListener('hatch:move-note', onMove)
    return () => removeEventListener('hatch:move-note', onMove)
  }, [store])

  const panelItems = (): MenuEntry[] =>
    panels
      .filter((p) => `${p.pluginId}:${p.id}` !== HISTORY_PANEL && (!p.when || p.when()))
      .map((p) => ({
        rare: true,
        label: `${store.state.panel === `${p.pluginId}:${p.id}` ? 'Hide' : 'Show'} ${p.title.toLowerCase()}`,
        icon: (p.icon ?? 'panel') as 'panel',
        keywords: 'panel',
        hotkey: panelHotkey(store, p),
        onSelect: () => store.togglePanel(`${p.pluginId}:${p.id}`),
      }))
  // Grouped the way people look for them: share, organize, export, panels, then the one that can't be undone
  const noteMenu = (): MenuEntry[] => {
    if (!path) return []
    const copyLink = [
      {
        label: 'Copy link',
        icon: 'link' as const,
        keywords: 'url address share deep link',
        onSelect: () => void navigator.clipboard?.writeText(store.router.url()).then(() => store.notify('Link copied')),
      },
    ]
    // A file (a resume, a photo) is moved and deleted with the note that links it, not from here
    if (isFilePath(path)) return copyLink
    // Agent sessions and plugin views aren't notes: the link and the side panels, which still apply
    if (isSessions(path) || isPluginView(path)) return [...copyLink, ...(copyLink.length && panelItems().length ? ['separator' as const] : []), ...panelItems()]
    const md = path.endsWith('.md')
    const history = panels.some((p) => `${p.pluginId}:${p.id}` === HISTORY_PANEL)
    // The phone app keeps the icon, cover and property buttons off the page, so the note starts at the top: they're here
    const fm = store.state.vault?.get(path)?.frontmatter ?? {}
    const header = (what: 'icon' | 'cover' | 'property') => () => dispatchEvent(new CustomEvent('hatch:page-header', { detail: what }))
    const pageItems: MenuEntry[] =
      md && !locked && store.platform.kind === 'mobile'
        ? [
            { label: fm.icon ? 'Change icon' : 'Add icon', icon: 'smile', keywords: 'emoji picture remove', onSelect: header('icon') },
            { label: fm.cover || fm.banner ? 'Change cover' : 'Add cover', icon: 'image', keywords: 'banner picture header photo', onSelect: header('cover') },
            ...(fm.cover || fm.banner
              ? [{ label: 'Remove cover', icon: 'x' as const, keywords: 'banner picture header photo delete', onSelect: () => void store.setNoteProperty(path, fm.cover ? 'cover' : 'banner', undefined).then(() => store.setNoteProperty(path, 'cover_y', undefined)) }]
              : []),
            { label: 'Add a property', icon: 'plus', keywords: 'frontmatter field tag date', onSelect: header('property') },
            'separator',
          ]
        : []
    return [
      ...pageItems,
      // On the web the page's address, in the apps a hatch://open link that opens the note there
      ...copyLink,
      { label: 'Copy as Markdown', icon: 'copy', keywords: 'contents text', onSelect: () => void store.plugins.run('utilities:copy-markdown') },
      ...(md && store.state.features.ai ? [{ label: 'Send to AI', icon: 'send' as const, keywords: 'claude chatgpt codex cursor assistant agent discuss', hotkey: hotkeyOf(store.state.prefs.hotkeys, 'note:send-to-ai', 'Mod-Shift-j'), onSelect: () => openSendTo(store) }] : []),
      { label: 'Duplicate', icon: 'copy', keywords: 'copy clone', onSelect: () => void store.duplicateNote(path) },
      { label: 'Move to', icon: 'folder', keywords: 'folder file', onSelect: () => setMoving(path) },
      favoriteItem(store, path),
      ...(history ? [{ label: 'Version history', icon: 'history' as const, keywords: 'restore older changes', onSelect: () => showHistory(store) }] : []),
      {
        rare: true,
        label: 'Reveal in sidebar',
        icon: 'folder',
        keywords: 'tree find',
        hotkey: hotkeyOf(store.state.prefs.hotkeys, 'app:focus-tree', 'Mod-Shift-e'),
        onSelect: () => dispatchEvent(new Event('hatch:focus-tree')),
      },
      ...(md
        ? [
            'separator' as const,
            // A deck presents and goes out as slides: PowerPoint (which Keynote opens too), and a PDF with a slide on each page.
            // Any other note can become one
            ...(!slides
              ? []
              : deck
                ? [
                    { rare: true, label: 'Present', icon: 'presentation' as const, keywords: 'deck slides slideshow', onSelect: () => void presentNote(store) },
                    { rare: true, label: 'Export as PowerPoint', icon: 'file' as const, keywords: 'pptx keynote slides download', onSelect: () => void exportDeck(store, 'pptx') },
                    { rare: true, label: 'Export slides as PDF', icon: 'open' as const, keywords: 'deck print download', onSelect: () => void exportDeck(store, 'pdf') },
                  ]
                : [{ rare: true, label: 'Turn into slides', icon: 'presentation' as const, keywords: 'deck presentation slideshow present', onSelect: () => void makeDeck(store, path) }]),
            { rare: true, label: 'Export as Word', icon: 'file' as const, keywords: 'docx download', onSelect: () => void exportNote(store, 'docx') },
            { rare: true, label: 'Export as PDF', icon: 'open' as const, keywords: 'print download', onSelect: () => void exportNote(store, 'pdf') },
          ]
        : []),
      ...(panels.length > (history ? 1 : 0) ? ['separator' as const] : []),
      ...panelItems(),
      'separator',
      ...(md
        ? [
            { label: 'Lock page', icon: 'lock' as const, keywords: 'read only protect edit', checked: locked, onSelect: () => void store.setLocked(path, !locked) },
            // Drafts and scratch notes out of every agent's reach: search, lists and reads skip it (agents: false)
            hideFromAgentsItem(store, path),
          ]
        : []),
      { label: 'Delete note', icon: 'trash', keywords: 'remove trash', danger: true, onSelect: () => (path && store.undoableDelete(path) ? void store.deleteNote(path) : setConfirmDelete(true)) },
    ]
  }
  const noteFooter = () => <NoteFacts path={path} />

  return (
    <header className="h-topbar drag">
      <div className="h-topbar-left no-drag">
        <IconButton
          icon="sidebar"
          className="h-sidebar-toggle"
          onClick={() => store.toggleSidebar()}
          label="Sidebar"
          tooltip={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
          hotkey={hotkeyOf(hotkeys, 'app:sidebar', sidebarHotkey(store))}
          aria-expanded={sidebarOpen}
          aria-controls="h-sidebar"
        />
        {/* The sidebar's header holds it while the sidebar is showing */}
        {!sidebarOpen && <SitesButton />}
        <IconButton icon="back" className="h-nav-btn" disabled={!canBack} onClick={() => store.goBack()} label="Back" hotkey={hotkeyOf(hotkeys, 'app:back', 'Mod-Alt-ArrowLeft')} />
        <IconButton icon="forward" className="h-nav-btn" disabled={!canForward} onClick={() => store.goForward()} label="Forward" hotkey={hotkeyOf(hotkeys, 'app:forward', 'Mod-Alt-ArrowRight')} />
      </div>
      <nav className="h-topbar-title no-drag" aria-label="Where you are">
        {crumbs.map((c) => (
          <span key={c} className="h-crumb-wrap">
            <span className="h-crumb" data-tip-cut>
              {c}
            </span>
            <span className="h-crumb-sep" aria-hidden="true">
              /
            </span>
          </span>
        ))}
        {icon && <span className="h-emoji">{icon}</span>}
        <span className="h-topbar-name" aria-current="page" data-tip-cut>
          {title}
        </span>
      </nav>
      <div className="h-topbar-right no-drag">
        <span className={`h-save ${saveState}`} aria-hidden>
          {saveState === 'saving' ? 'Saving' : saveState === 'saved' ? 'Saved' : saveState === 'error' ? 'Not saved' : ''}
        </span>
        <SaveAnnouncer state={saveState} />
        {locked && path && <LockedButton path={path} />}
        <IconButton icon="search" className="h-mobile-search" onClick={() => store.openPalette()} label="Search" hotkey={hotkeyOf(hotkeys, 'app:search', 'Mod-k')} />
        {panels.length > 0 && (
          <IconButton
            icon="panel"
            className={`h-panel-toggle ${panel ? 'on' : ''}`}
            onClick={() => store.togglePanel(panel ?? `${panels[0]!.pluginId}:${panels[0]!.id}`)}
            label={panel ? 'Hide side panel' : 'Show side panel'}
            aria-pressed={!!panel}
          />
        )}
        {deck && slides && <IconButton icon="presentation" className="h-present-open" onClick={() => void presentNote(store)} label="Present" />}
        {path &&
          (isSessions(path) ? (
            <MenuButton label="Page actions" items={noteMenu} search="Search actions" />
          ) : (
            <MenuButton label="Note actions" items={noteMenu} search="Search actions" footer={noteFooter} />
          ))}
      </div>
      <MovePicker path={moving} onClose={() => setMoving(null)} />
      <Confirm
        open={confirmDelete}
        title="Delete note?"
        body={`“${title}” will be deleted from your vault. This can't be undone from Hatch.`}
        action="Delete"
        onResult={(ok) => {
          setConfirmDelete(false)
          if (ok && path) void store.deleteNote(path)
        }}
      />
    </header>
  )
}

/** When the note was last changed, and how long it is, under the note's actions */
function NoteFacts({ path }: { path: string | null }) {
  const store = useStore()
  const meta = useAppState((s) => (path ? s.vault?.get(path) : undefined))
  // Read once, when the menu opens: the footer doesn't tick while it's open
  const [now] = useState(() => new Date())
  if (!meta) return null
  // The open note is counted from the editor, as the status bar counts it, so the two agree
  const doc = path && path === store.state.activePath ? store.editor?.view.state.doc : undefined
  const words = path?.endsWith('.md') ? (doc ? countWords(doc) : countTextWords(markdownToText(meta.text))) : null
  const when = new Date(meta.mtime)
  const today = now.toDateString() === when.toDateString()
  const time = when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return (
    <>
      <span>
        Edited {today ? `today at ${time}` : `${when.toLocaleDateString([], { month: 'short', day: 'numeric', year: when.getFullYear() === now.getFullYear() ? undefined : 'numeric' })} at ${time}`}
      </span>
      {words !== null && <span>{`${words.toLocaleString()} ${words === 1 ? 'word' : 'words'}`}</span>}
    </>
  )
}

// -- Status bar ------------------------------------------------------------------------

/**
 * Goes up when status item text may have changed: plugins or items changed, or the note did.
 * Edits count at most every 300ms, never on every keystroke. The first one counts at once, so
 * a note opens with its word count, not 0 then the count. It listens from the first status bar
 * render on, so the note the app opens with (loaded before the bar's effects run) is counted too.
 */
class StatusTicks {
  private n = 0
  private listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private again = false
  constructor(store: Store) {
    store.plugins.subscribe(this.bump)
    store.plugins.statusItems.subscribe(this.soon)
    store.plugins.onEditorChange(this.soon)
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  get = () => this.n
  private bump = () => {
    this.n++
    for (const fn of this.listeners) fn()
  }
  private soon = () => {
    if (this.timer) {
      this.again = true
      return
    }
    this.bump()
    this.timer = setTimeout(() => {
      this.timer = undefined
      if (!this.again) return
      this.again = false
      this.soon()
    }, 300)
  }
}
const statusTicksOf = new WeakMap<Store, StatusTicks>()
function statusTicks(store: Store) {
  let t = statusTicksOf.get(store)
  if (!t) statusTicksOf.set(store, (t = new StatusTicks(store)))
  return t
}

/** Slide the bar away, out of reach of a tap and of VoiceOver too, or bring it back */
function away(nav: HTMLElement, gone: boolean) {
  if (gone === 'away' in nav.dataset) return
  if (gone) nav.dataset.away = ''
  else delete nav.dataset.away
  nav.inert = gone
}

/**
 * The phone app's bar along the bottom, in reach of a thumb: back, forward, search and a new note.
 * It slides away while you scroll down through a note or type, and comes back as soon as you scroll up.
 */
export function PhoneBar() {
  const store = useStore()
  const canBack = useAppState((s) => s.back.length > 0)
  const canForward = useAppState((s) => s.forward.length > 0)
  const path = useAppState((s) => s.activePath)
  const bar = useRef<HTMLElement>(null)
  // Another note opens at its top, without a scroll: the bar comes back and the top bar drops the name
  useEffect(() => {
    const nav = bar.current
    if (nav) away(nav, false)
    const main = document.getElementById('h-main')
    if (main) delete main.dataset.scrolled
  }, [path])
  useEffect(() => {
    let last = new WeakMap<Element, number>()
    const onScroll = (e: Event) => {
      const el = e.target
      const nav = bar.current
      if (!nav || !(el instanceof HTMLElement) || !el.classList.contains('h-scroll')) return
      // iOS bounces past either end: count those as the end, so the bar doesn't flicker
      const y = Math.min(Math.max(el.scrollTop, 0), el.scrollHeight - el.clientHeight)
      const was = last.get(el) ?? y
      last.set(el, y)
      // Past the note's own title, the top bar names the note
      const main = el.closest<HTMLElement>('.h-main')
      if (main && (y > 48) !== ('scrolled' in main.dataset)) {
        if (y > 48) main.dataset.scrolled = ''
        else delete main.dataset.scrolled
      }
      const atEnd = y + el.clientHeight >= el.scrollHeight - 4
      if (y < 24 || atEnd || y < was - 6) away(nav, false)
      else if (y > was + 6) away(nav, true)
    }
    addEventListener('scroll', onScroll, true)
    return () => {
      removeEventListener('scroll', onScroll, true)
      last = new WeakMap()
    }
  }, [])
  return (
    <nav ref={bar} className="h-phonebar" aria-label="Go to">
      <div className="h-toolbar h-phonebar-tools">
        <IconButton icon="back" iconSize={20} disabled={!canBack} onClick={() => store.goBack()} label="Back" />
        <IconButton icon="forward" iconSize={20} disabled={!canForward} onClick={() => store.goForward()} label="Forward" />
        <IconButton icon="search" iconSize={20} className="h-phonebar-search" onClick={() => store.openPalette()} label="Search" />
        <IconButton icon="plus" iconSize={20} onClick={() => void store.newNote()} label="New note" />
      </div>
    </nav>
  )
}

export function StatusBar() {
  const store = useStore()
  const items = useExternal(store.plugins.statusItems, store.plugins.statusItems.all)
  const show = useAppState((s) => s.prefs.statusBar)
  const path = useAppState((s) => s.activePath)
  const indexVersion = useAppState((s) => s.indexVersion)
  const vault = useAppState((s) => s.vault)
  const backlinks = useMemo(() => (path && vault ? vault.backlinks(path).length : 0), [path, vault, indexVersion])
  const account = useAppState((s) => s.account)
  const cloud = useAppState((s) => s.cloud)
  const sidebarOpen = useAppState((s) => s.sidebarOpen)
  // Item text is read while rendering. Read it again when it may have changed
  const status = statusTicks(store)
  useSyncExternalStore(status.subscribe, status.get)

  if (!show) return null
  const sorted = [...items].sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100))
  const sync = syncLabel(account.user ? cloud : null)
  return (
    <footer className="h-statusbar" aria-label="Status">
      {(!sidebarOpen || cloud.status === 'held' || cloud.status === 'error') && (
        <button type="button" className="h-ghost-btn" onClick={() => store.openSettings('account')} aria-label={`Sync: ${sync.text}. Open sync settings`}>
          <span className={`h-status-dot ${sync.dot}`} aria-hidden />
          {sync.text}
        </button>
      )}
      <span className="h-status-spacer" />
      {path && backlinks > 0 && (
        <button type="button" className="h-ghost-btn" onClick={() => document.getElementById('h-backlinks')?.scrollIntoView({ behavior: 'smooth' })}>
          {backlinks} {backlinks === 1 ? 'backlink' : 'backlinks'}
        </button>
      )}
      {path &&
        sorted.map((it) => {
          let text = ''
          try {
            text = it.text()
          } catch {
            text = ''
          }
          if (!text) return null
          return it.onClick ? (
            <button type="button" key={`${it.pluginId}:${it.id}`} className="h-ghost-btn" data-tip={it.title} onClick={it.onClick}>
              {text}
            </button>
          ) : (
            <span key={`${it.pluginId}:${it.id}`} className="h-status-item" data-tip={it.title} data-tip-cut={it.title ? undefined : ''}>
              {text}
            </span>
          )
        })}
    </footer>
  )
}

// -- Right panel -------------------------------------------------------------------------

export function RightPanel() {
  const store = useStore()
  const panel = useAppState((s) => s.panel)
  const all = useExternal(store.plugins.panels, store.plugins.panels.all)
  // Panels that only mean something for some notes (Slides, for a deck) show their tab only then
  const hidden = useAppState(() =>
    all
      .filter((p) => p.when && !p.when())
      .map((p) => `${p.pluginId}:${p.id}`)
      .join(' '),
  )
  const panels = useMemo(() => all.filter((p) => !hidden.split(' ').includes(`${p.pluginId}:${p.id}`)), [all, hidden])
  const extensionsVersion = useAppState((s) => s.extensionsVersion)
  // Tab tooltips show each panel's shortcut as the person set it
  useAppState((s) => s.prefs.hotkeys)
  const idOf = (p: { pluginId: string; id: string }) => `${p.pluginId}:${p.id}`
  // The open panel stopped applying (another note opened): the first one that does shows in the same
  // frame, so the panel never closes and opens again. The choice is kept for when it applies again
  const current = panels.find((p) => idOf(p) === panel) ?? (panel && all.some((p) => idOf(p) === panel) ? panels[0] : undefined)
  if (!panel || !current) return null
  const shown = idOf(current)
  return (
    <aside className="h-rightpanel" aria-label={current.title}>
      <ResizeHandle side={PANEL_SIZE} />
      <div className="h-rightpanel-head">
        <h2 className="h-rightpanel-title">{current.title}</h2>
        <div className="h-rightpanel-tools">
          <div
            className="h-rightpanel-tabs"
            role="tablist"
            aria-label="Panels"
            tabIndex={-1}
            onKeyDown={(e) => {
              const ids = panels.map((p) => `${p.pluginId}:${p.id}`)
              const i = ids.indexOf(shown)
              const next =
                e.key === 'ArrowRight' || e.key === 'ArrowDown'
                  ? ids[(i + 1) % ids.length]
                  : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
                    ? ids[(i - 1 + ids.length) % ids.length]
                    : e.key === 'Home'
                      ? ids[0]
                      : e.key === 'End'
                        ? ids[ids.length - 1]
                        : null
              if (!next) return
              e.preventDefault()
              if (next !== shown) store.togglePanel(next)
              const list = e.currentTarget
              requestAnimationFrame(() => list.querySelector<HTMLElement>('[aria-selected="true"]')?.focus())
            }}
          >
            {panels.map((p) => {
              const id = `${p.pluginId}:${p.id}`
              return (
                <button
                  type="button"
                  key={id}
                  id={`h-tab-${id.replace(/[^a-z0-9-]/gi, '-')}`}
                  role="tab"
                  aria-selected={id === shown}
                  tabIndex={id === shown ? 0 : -1}
                  aria-controls="h-panel-body"
                  aria-label={p.title}
                  {...tipProps(undefined, panelHotkey(store, p))}
                  className="h-icon-btn h-rightpanel-tab"
                  onClick={() => id !== shown && store.togglePanel(id)}
                >
                  <Icon name={p.icon ?? 'panel'} size={15} />
                </button>
              )
            })}
          </div>
          <IconButton
            icon="x"
            iconSize={14}
            label="Close panel"
            onClick={() => {
              store.togglePanel(panel)
              // Back to the button that opens it
              requestAnimationFrame(() => document.querySelector<HTMLElement>('.h-panel-toggle')?.focus())
            }}
          />
        </div>
      </div>
      <div id="h-panel-body" role="tabpanel" aria-labelledby={`h-tab-${shown.replace(/[^a-z0-9-]/gi, '-')}`} className="h-rightpanel-body">
        <DomSlot key={shown} render={current.render} deps={[shown, extensionsVersion]} className="h-panel" />
      </div>
    </aside>
  )
}

// -- Toasts ---------------------------------------------------------------------------------

export function Toasts() {
  const store = useStore()
  const toasts = useAppState((s) => s.toasts)
  const item = (t: (typeof toasts)[number]) => (
    <div key={t.id} className={`h-toast ${t.kind}`}>
      {t.kind !== 'info' && <Icon name="alert" size={14} />}
      <span className="h-toast-text">{t.message}</span>
      {t.action && (
        <button
          type="button"
          className="h-toast-action"
          onClick={() => {
            t.action!.run()
            store.dismissToast(t.id)
          }}
        >
          {t.action.label}
        </button>
      )}
      {t.sticky && (
        <button type="button" className="h-icon-btn h-toast-close" aria-label="Dismiss" onClick={() => store.dismissToast(t.id)}>
          <Icon name="x" size={12} />
        </button>
      )}
    </div>
  )
  // Two live regions that always exist, so screen readers announce what lands in them
  return (
    <div className="h-toasts">
      <div role="status" aria-live="polite" className="h-toast-stack">
        {toasts.filter((t) => t.kind !== 'error').map(item)}
      </div>
      <div role="alert" aria-live="assertive" className="h-toast-stack">
        {toasts.filter((t) => t.kind === 'error').map(item)}
      </div>
    </div>
  )
}

/** Tells screen readers when saving fails, and when it recovers. Quiet otherwise. */
function SaveAnnouncer({ state }: { state: string }) {
  const [text, setText] = useState('')
  // Follows the save state while rendering, so the message comes in the same frame as the change
  const [prev, setPrev] = useState(state)
  if (state !== prev) {
    setPrev(state)
    if (state === 'error') setText('Not saved. Hatch keeps trying.')
    else if (state === 'saved' && prev === 'error') setText('Saved')
  }
  return (
    <span className="sr-only" role="status" aria-live="polite">
      {text}
    </span>
  )
}

/**
 * Shows a locked note is locked, and unlocks it. Typing into the note makes it blink once, so
 * the keys that did nothing have an answer, without a message in the way.
 */
function LockedButton({ path }: { path: string }) {
  const store = useStore()
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = ref.current
      const t = e.target instanceof Element ? e.target : null
      const typing = (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Enter') && !e.metaKey && !e.ctrlKey && !e.altKey
      if (!el || !typing || !(t === document.body || t?.closest('.h-note .h-editor'))) return
      // Off, then on in the next frame, so the blink starts over on every key
      el.classList.remove('nudge')
      requestAnimationFrame(() => el.classList.add('nudge'))
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [])
  return (
    <button
      ref={ref}
      type="button"
      className="h-ghost-btn h-locked"
      aria-label="Locked. Unlock to edit"
      data-tip="Unlock to edit"
      onClick={() => void store.setLocked(path, false)}
      onAnimationEnd={(e) => e.currentTarget.classList.remove('nudge')}
    >
      <Icon name="lock" size={13} /> Locked
    </button>
  )
}
