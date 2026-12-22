import { warmGraph } from '@hatch/plugins'
import { createElement, type ReactNode, useEffect, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import type { ExportKind } from './export/index.ts'
import { ALL_ON, type Features } from './features.ts'
import { preloadPickers } from './pickers.tsx'
import { withStyles } from './preloadable.ts'
import type { Store } from './store.ts'

/**
 * Code that most sessions never run loads after the app is on screen, so the
 * first paint waits on less. Once the app is up, each part is fetched while the
 * browser is idle, so it's ready by the time someone asks for it.
 */
export function deferred<T>(load: () => Promise<T>) {
  let mod: T | undefined
  let loading: Promise<T> | undefined
  const listeners = new Set<() => void>()
  return {
    /** Load it, once */
    get: () =>
      (loading ??= load().then(
        (m) => {
          mod = m
          for (const fn of listeners) fn()
          return m
        },
        (e: unknown) => {
          // Offline before it was ever fetched: the next get tries again
          loading = undefined
          throw e
        },
      )),
    /** Already loaded, or undefined */
    now: () => mod,
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
  }
}

/** The sync client, only for a vault that syncs with an account */
export const cloudCode = deferred(() => import('./cloudClient.ts'))
/** Word and PDF export, with KaTeX and the docx writer behind it */
const exportCode = deferred(() => import('./export/index.ts'))
/** Publishing settings, with the site builder behind them */
export const publishCode = deferred(() => withStyles(import('./components/Publish.tsx'), Promise.all([import('./styles/views/theme-studio.css'), import('./styles/views/publish.css')])))
/** The settings screen, with the theme studio and vault sharing behind it */
export const settingsCode = deferred(() => withStyles(import('./components/Settings.tsx'), import('./styles/views/theme-studio.css')))
/** The import dialog, with the Notion and Markdown readers behind it */
export const importCode = deferred(() => import('./components/Import.tsx'))
/** The CSV grid, with the spreadsheet readers behind it */
export const csvGridCode = deferred(() => withStyles(import('./components/CsvGrid.tsx'), import('./styles/views/csv.css')))

/** Presenting a deck full screen */
export const presentCode = deferred(() => withStyles(import('./components/Present.tsx'), import('./styles/views/present.css')))
/** The Slides panel's screen, shown for decks only */
export const slidesCode = deferred(() => withStyles(import('./slidesView.tsx'), import('./styles/views/present.css')))
/** The template gallery, with every item in it */
export const galleryCode = deferred(() => import('./components/TemplateGallery.tsx'))
/** The list of templates to start a note from, or insert */
export const templatePickerCode = deferred(() => import('./components/TemplatePicker.tsx'))
/** The Site panel's live page, with the site builder behind it */
export const sitePageCode = deferred(() => withStyles(import('./components/SitePage.tsx'), import('./styles/views/publish.css')))
/** The Sites button's panel, with the hosted site client behind it */
export const sitesCode = deferred(() => withStyles(import('./components/Sites.tsx'), import('./styles/views/publish.css')))
/** The chat panel's screen, with its message and diff views behind it */
export const chatCode = deferred(() => import('./ai/ChatPanel.tsx'))
/** The History panel's screen, with the diff view behind it */
export const historyCode = deferred(() => import('./historyView.tsx'))
/** The Comments panel's screen */
export const commentsCode = deferred(() => import('./commentsView.tsx'))
/** The Attention panel's screen */
export const attentionCode = deferred(() => withStyles(import('./attention/AttentionView.tsx'), import('./styles/views/attention.css')))
/** Git backup's settings tab and its list of a note's backups */
export const gitBackupCode = deferred(() => import('./gitBackupView.tsx'))

type Deferred<T> = ReturnType<typeof deferred<T>>

/**
 * The deferred screen of a side panel open as the app starts, loaded before the app's first
 * paint, so the panel draws complete with everything else instead of a moment later. Null when
 * no such panel is open. `panel` is a full panel id, or the short one an address carries
 */
export function panelCodeAtStart(panel: string | null): Promise<unknown> | null {
  const id = panel && !panel.includes(':') ? `${panel}:${panel}` : panel
  // The History panel shows Git backup's list of the note's backups too
  const codes =
    id === 'comments:comments' ? [commentsCode] : id === 'attention:attention' ? [attentionCode] : id === 'history:history' ? [historyCode, gitBackupCode] : id === 'slides:slides' ? [slidesCode] : []
  const loads = codes.filter((c) => !c.now()).map((c) => c.get())
  return loads.length ? Promise.all(loads) : null
}

/** Draws `draw(module)` once the module is in, nothing before */
export function Later<T>({ code, draw }: { code: Deferred<T>; draw: (m: T) => ReactNode }) {
  const mod = useDeferred(code, true)
  return mod ? draw(mod) : null
}

/**
 * Mounts a side panel whose screen is deferred code, in a box with its own React
 * root. The box lets the host clear the slot while the root unmounts a moment
 * later (React can't unmount a root mid-commit). The code is normally in long
 * before the panel opens (warmDeferred). A panel open as the app starts gets it
 * from the cache while the last frame still covers the page.
 */
export function mountLater<T>(el: HTMLElement, code: Deferred<T>, draw: (m: T) => ReactNode, className?: string): () => void {
  const box = document.createElement('div')
  if (className) box.className = className
  el.append(box)
  const root = createRoot(box)
  root.render(createElement(Later<T>, { code, draw }))
  return () => void setTimeout(() => root.unmount())
}

/**
 * The module once it's loaded. Normally it already is, long before anyone opens what it draws.
 * `load` asks for it now, for something on screen that needs it.
 */
export function useDeferred<T>(code: Deferred<T>, load = false): T | undefined {
  const mod = useSyncExternalStore(code.subscribe, code.now)
  useEffect(() => {
    if (load) void code.get()
  }, [code, load])
  return mod
}

export const exportNote = (store: Store, kind: ExportKind) => exportCode.get().then((m) => m.exportNote(store, kind))
/** Present the open note as slides */
export const presentNote = (store: Store, start?: number) => exportCode.get().then((m) => m.presentNote(store, start))
/** Export the open note's slides as PowerPoint or PDF */
export const exportDeck = (store: Store, kind: 'pptx' | 'pdf') => exportCode.get().then((m) => m.exportDeck(store, kind))
/** Bring form responses and job applications from hosted sites into the vault (inbox.ts, with the server clients behind it) */
export const pullInbox = (store: Store) => import('./inbox.ts').then((m) => m.pullInbox(store))
/** The open note's slides, for the Slides panel */
export const noteDeck = (store: Store) => exportCode.get().then((m) => m.noteDeck(store))

/**
 * Fetch the deferred parts in the background, after the first paint. The code of a feature turned
 * off (Settings, Features) is never fetched
 */
export function warmDeferred(features: Features = ALL_ON) {
  const go = () => {
    void exportCode.get()
    if (features.publish) void publishCode.get()
    if (features.publish) void sitesCode.get()
    void importCode.get()
    void csvGridCode.get()
    void settingsCode.get()
    if (features.ai) void chatCode.get()
    void historyCode.get()
    void gitBackupCode.get()
    void commentsCode.get()
    void attentionCode.get()
    if (features.slides) void presentCode.get()
    if (features.slides) void slidesCode.get()
    void galleryCode.get()
    void templatePickerCode.get()
    void preloadPickers()
    void warmGraph()
  }
  if (typeof requestIdleCallback === 'function') requestIdleCallback(go, { timeout: 3000 })
  else setTimeout(go, 1000)
}

/** Index the vault for search in idle moments. Returns a function that stops it */
export function warmSearch(vault: { warmSearch(count?: number): boolean }): () => void {
  let stopped = false
  let handle = 0
  const later = (fn: () => void) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 2000 }) : window.setTimeout(fn, 50))
  const step = () => {
    if (stopped || vault.warmSearch(300)) return
    handle = later(step)
  }
  handle = later(step)
  return () => {
    stopped = true
    if (typeof cancelIdleCallback === 'function') cancelIdleCallback(handle)
    else clearTimeout(handle)
  }
}
