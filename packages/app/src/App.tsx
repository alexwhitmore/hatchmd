import { MemoryFileSystem } from '@hatch/vault'
import { UrlStateProvider } from '@hatch/url-state/react'
import { installInputModality, installKeyboardWatch, installTooltips, matchHotkey } from '@hatch/ui-dom'
import type { Platform } from '@hatch/platform'
import { hasWebMcp } from '@hatch/webmcp'
import { type CSSProperties, Suspense, useEffect, useState } from 'react'
import { appCommands } from './commands.ts'
import { withHotkeys } from './hotkeys.ts'
import { useResetOn } from './hooks.ts'
import { runBack } from './back.ts'
import { watchNarrow } from './narrow.ts'
import { SendToMenu } from './components/SendToMenu.tsx'
import { Peek } from './components/Peek.tsx'
import { Welcome } from './components/Welcome.tsx'
import { TagColorMenu } from './tagColorPicker.tsx'
import { PhoneBar, RightPanel, StatusBar, Toasts, TopBar } from './components/Chrome.tsx'
import { CommandPalette } from './components/CommandPalette.tsx'
import { NoteView } from './components/NoteView.tsx'
import { PluginActionConfirm } from './components/PluginAction.tsx'
import { Sidebar } from './components/Sidebar.tsx'
import { type AccountClient, Store, StoreContext, useAppState, useStore } from './store.ts'

import { FileView, isFilePath } from './components/FileView.tsx'
import { BOARD as BOARD_PREFIX, isPluginView, isSessions, isView, pageTitle, SESSIONS } from './views.ts'
import { PluginView, usePluginViewTitle } from './components/PluginView.tsx'
import { galleryCode, importCode, presentCode, pullInbox, settingsCode, templatePickerCode, useDeferred, warmDeferred, warmSearch } from './deferred.ts'
import { watchIntent } from './intent.ts'
import { featureOfView } from './features.ts'
import { FeatureOff } from './components/FeatureOff.tsx'
import { BasesView, BoardView, CanvasView, DeleteCandidates, EmailCandidate, Sessions, SignIn } from './screens.ts'

export function HatchApp({ platform, account, store: given }: { platform: Platform; account?: AccountClient; store?: Store }) {
  const [store] = useState(() => given ?? new Store(platform, account ?? null))
  // Test hook: end-to-end checks drive the app through the store
  if (typeof location !== 'undefined' && location.search.includes('e2e')) Object.assign(globalThis, { __hatch: store, __hatchMemoryFS: MemoryFileSystem })
  useEffect(() => {
    void store.init()
  }, [store])
  return (
    <StoreContext.Provider value={store}>
      <UrlStateProvider value={store.url}>
        <Shell />
      </UrlStateProvider>
    </StoreContext.Provider>
  )
}

/** A link or a history entry named a note this vault doesn't have */
function NotFound({ path }: { path: string }) {
  const store = useStore()
  const vaultName = useAppState((s) => s.vaultName)
  const canBack = useAppState((s) => s.back.length > 0)
  const name = path.startsWith(BOARD_PREFIX) ? path.slice(BOARD_PREFIX.length) : path
  return (
    <div className="h-notfound" role="alert">
      <h1>This note isn’t in {vaultName || 'this vault'}</h1>
      <p>
        The link points to <span className="h-notfound-path">{name}</span>. It may have been moved, renamed or deleted, or it may be in another vault.
      </p>
      <div className="h-row-actions">
        <button
          type="button"
          className="h-btn primary"
          onClick={() =>
            store.openPalette(
              name
                .split('/')
                .pop()!
                .replace(/\.(md|canvas|base)$/, ''),
            )
          }
        >
          Search this vault
        </button>
        {canBack && (
          <button type="button" className="h-btn" onClick={() => store.goBack()}>
            Go back
          </button>
        )}
        {store.platform.pickVault && (
          <button type="button" className="h-btn" onClick={() => void store.pickVault()}>
            Open another vault
          </button>
        )}
      </div>
    </div>
  )
}

const WIDTHS = { narrow: '600px', default: '680px', wide: '820px', full: '100%' } as const
const FONTS = { theme: undefined, sans: 'var(--h-font-ui)', serif: 'var(--h-font-serif)', mono: 'var(--h-font-mono)' } as const

function Shell() {
  const store = useStore()
  const ready = useAppState((s) => s.ready)
  const vault = useAppState((s) => s.vault)
  const error = useAppState((s) => s.error)
  const sidebarOpen = useAppState((s) => s.sidebarOpen)
  const panel = useAppState((s) => s.panel)
  const prefs = useAppState((s) => s.prefs)
  const account = useAppState((s) => s.account)
  const user = useAppState((s) => s.account.user)
  // Opening from the saved index takes a moment: show the loading state only if it runs long, so it never flashes
  const [slow, setSlow] = useState(false)
  useResetOn(ready, () => setSlow(false))
  useEffect(() => {
    if (ready) return
    const t = setTimeout(() => setSlow(true), 400)
    return () => clearTimeout(t)
  }, [ready])
  // Code for export, publishing, import and settings loads once the app is on screen
  const importer = useDeferred(importCode)
  const templates = useDeferred(templatePickerCode, !!useAppState((s) => s.templatePicker))
  const settingsOpen = useAppState((s) => s.settingsOpen)
  const settings = useDeferred(settingsCode, settingsOpen)
  // Presenting and the gallery are deferred too, drawn once their code is in (closed until asked for)
  const present = useDeferred(
    presentCode,
    useAppState((s) => !!s.presenting),
  )
  const gallery = useDeferred(
    galleryCode,
    useAppState((s) => !!s.galleryOpen),
  )
  useEffect(() => {
    if (ready) warmDeferred(store.state.features)
  }, [ready, store])
  // Build the search index a little at a time while nothing else runs, so the first search is instant
  useEffect(() => (ready && vault ? warmSearch(vault) : undefined), [ready, vault])
  // Notes start loading when the pointer rests on them, before the click
  useEffect(() => watchIntent(store), [store])
  // The AI built into the browser gets Hatch's tools (WebMCP), in browsers that have it. Their code loads only there
  useEffect(() => {
    if (!ready || !vault || !hasWebMcp()) return
    let stop: (() => void) | undefined
    let live = true
    void import('./ai/webmcp.ts').then((m) => live && (stop = m.startWebMcp(store)))
    return () => {
      live = false
      stop?.()
    }
  }, [ready, vault, store])
  // The tab's title names what's open, so tabs, history and bookmarks can be told apart
  const titled = useAppState((s) => s.activePath)
  const viewTitle = usePluginViewTitle(titled)
  useEffect(() => {
    document.title = pageTitle(settingsOpen, titled, viewTitle)
  }, [settingsOpen, titled, viewTitle])
  // Something new opened while focus had nowhere to be (the dialog that made it closed, say):
  // focus goes to the start of what opened, not the page itself
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body) return
      const main = document.getElementById('h-main')
      const target = main?.querySelector<HTMLElement>('.ProseMirror[contenteditable="true"], h1') ?? main
      if (!target) return
      if (!target.matches('.ProseMirror') && target.tabIndex < 0) target.setAttribute('tabindex', '-1')
      target.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(id)
  }, [titled])
  // Hatch's own tooltips on icon buttons, for the whole page
  useEffect(() => installTooltips(), [])
  // Opened from the keyboard, things appear at once (see modality.ts)
  useEffect(() => installInputModality(), [])
  // A phone's on-screen keyboard: menus stay above it, the status bar steps aside (see ui-dom viewport.ts)
  useEffect(() => installKeyboardWatch(), [])
  // Android back and the left-edge swipe close the open sheet before they leave the page
  useEffect(() => {
    if (store.platform.kind !== 'mobile') return
    const onBack = (e: Event) => {
      if (runBack(store, document)) e.preventDefault()
    }
    window.addEventListener('hatch:back', onBack)
    return () => window.removeEventListener('hatch:back', onBack)
  }, [store])
  // A window made narrow: the sidebar and side panel stop covering the note
  useEffect(() => watchNarrow(store), [store])
  // Hosted sites: bring form responses and job applications into the vault now and then
  // Again once sync links the vault: that makes a hiring team, and lets teammates pull
  const remoteId = useAppState((s) => s.cloud.remote?.id)
  // Not while Publishing is turned off (Settings, Features)
  const publish = useAppState((s) => s.features.publish)
  useEffect(() => {
    if (!ready || !vault || !user || !publish) return
    const pull = () => void pullInbox(store).catch(() => {})
    pull()
    const t = setInterval(pull, 10 * 60_000)
    return () => clearInterval(t)
  }, [ready, vault, user, store, remoteId, publish])
  const activePath = useAppState((s) => s.activePath)
  // Mounted from the first time it's asked for, so closing it hands focus back
  const [emailing, setEmailing] = useState(false)
  const emailCandidate = useAppState((s) => s.emailCandidate)
  if (emailCandidate && !emailing) setEmailing(true)
  const deleting = useAppState((s) => !!s.deleteCandidates?.length)
  const notFound = useAppState((s) => s.notFound)
  const vaultId = useAppState((s) => s.vaultId)
  // A canvas, collection or agent sessions while that feature is off: a page that says so, never the screen's code
  const offView = useAppState((s) => ((f) => (f && !s.features[f] ? f : null))(featureOfView(s.activePath)))
  const { kind, os } = store.platform
  const isMac = os === 'mac' || os === 'ios'

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Already handled (Cmd+K on selected text adds a link, for one)
      if (e.defaultPrevented) return
      // Dialogs own their keys, except the few commands that work anywhere (search, the sidebar)
      const inDialog = !!document.querySelector('dialog[open]') && e.key !== 'Escape'
      // Each with the shortcut it has now (Settings, Hotkeys)
      const all = withHotkeys(
        [
          ...appCommands(store),
          ...store.plugins.commands
            .all()
            .filter((c) => !c.when || c.when())
            .map((c) => ({ id: `${c.pluginId}:${c.id}`, hotkey: c.hotkey, anywhere: false, run: () => void c.run() })),
        ],
        store.state.prefs.hotkeys,
      )
      for (const c of all) {
        if (c.hotkey && (!inDialog || c.anywhere) && matchHotkey(c.hotkey, e, isMac)) {
          e.preventDefault()
          c.run()
          return
        }
      }
      if (inDialog) return
      // Cmd+Z outside a text field takes back the last rename, move or delete (the editor and canvas keep their own)
      if (
        (isMac ? e.metaKey : e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'z' &&
        !(e.target as HTMLElement | null)?.closest?.('input,textarea,select,[contenteditable="true"],.cm-editor,.ProseMirror')
      ) {
        if (store.files.undoLast()) e.preventDefault()
        return
      }
      // Ctrl+P and Ctrl+O also open search, like other editors
      if ((isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && (e.key === 'p' || e.key === 'o')) {
        e.preventDefault()
        store.openPalette()
      }
      if ((isMac ? e.metaKey : e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault()
        store.openPalette('>')
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [store, isMac])

  const style = {
    '--h-measure': WIDTHS[prefs.width],
    '--h-editor-size': `${prefs.fontSize}px`,
    ...(FONTS[prefs.font] ? { '--h-font-text': FONTS[prefs.font] } : {}),
  } as CSSProperties

  // Accounts are optional. Only a build that sets `required` gates the app.
  const gate = account.available && account.required && account.checked && !account.user
  useEffect(() => {
    if (account.required && !account.user) void SignIn.preload().catch(() => {})
  }, [account.required, account.user])

  return (
    <div className={`h-app is-${kind} os-${os} ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'} ${panel ? 'panel-open' : ''}`} style={style}>
      <a
        href="#h-main"
        className="h-skip"
        onClick={(e) => {
          e.preventDefault()
          store.editor?.focus()
        }}
      >
        Skip to note
      </a>
      {gate ? (
        <main className="h-gate">
          <Suspense fallback={null}>
            <SignIn />
          </Suspense>
        </main>
      ) : (
        <>
          {ready && vault && <Sidebar />}
          <main className="h-main" id="h-main" aria-busy={!ready}>
            {/* Nothing shows until the vault is open, so the first frame is the whole app, never parts of it */}
            {(ready || slow) && <TopBar />}
            {!ready && slow && <div className="h-loading" aria-label="Loading vault" />}
            {ready && error && !vault && (
              <div className="h-error" role="alert">
                {error}
              </div>
            )}
            {ready &&
              vault &&
              (notFound ? (
                <NotFound path={notFound} />
              ) : offView ? (
                <FeatureOff feature={offView} />
              ) : isPluginView(activePath) ? (
                <PluginView key={activePath} path={activePath!} />
              ) : isSessions(activePath) ? (
                <Suspense fallback={<div className="h-sessions" aria-busy="true" />}>
                  <Sessions path={activePath ?? SESSIONS} />
                </Suspense>
              ) : activePath?.startsWith(BOARD_PREFIX) ? (
                <Suspense fallback={<div className="h-board" aria-busy="true" />}>
                  <BoardView key={activePath} folder={activePath.slice(BOARD_PREFIX.length)} />
                </Suspense>
              ) : activePath && isFilePath(activePath) ? (
                <FileView key={activePath} path={activePath} />
              ) : activePath?.endsWith('.canvas') ? (
                <Suspense fallback={<div className="h-canvas" aria-busy="true" />}>
                  <CanvasView key={`c${vaultId}`} />
                </Suspense>
              ) : activePath?.endsWith('.base') ? (
                <Suspense fallback={<div className="h-base" aria-busy="true" />}>
                  <BasesView key={`b${vaultId}`} />
                </Suspense>
              ) : (
                <NoteView key={vaultId} />
              ))}
            {ready && vault && kind === 'mobile' && <PhoneBar />}
            {ready && vault && kind !== 'mobile' && !notFound && !/\.(canvas|base)$/.test(activePath ?? '') && !isView(activePath) && !isFilePath(activePath) && <StatusBar />}
          </main>
          {ready && vault && <RightPanel />}
          {ready && vault && <Peek />}
          <CommandPalette />
          <PluginActionConfirm />
          {settings && <settings.Settings />}
          {importer && <importer.ImportDialog />}
          {emailing && (
            <Suspense fallback={null}>
              <EmailCandidate />
            </Suspense>
          )}
          {deleting && (
            <Suspense fallback={null}>
              <DeleteCandidates />
            </Suspense>
          )}
          {ready && vault && <SendToMenu />}
          {templates && <templates.TemplatePicker />}
          {gallery && <gallery.TemplateGallery />}
          {present && <present.Present />}
          <Welcome />
          <TagColorMenu store={store} />
        </>
      )}
      <Toasts />
    </div>
  )
}
