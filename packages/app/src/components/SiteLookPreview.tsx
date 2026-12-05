import { renderMermaidSvg } from '@hatch/editor'
import { pluginSite } from '../pluginSite.ts'
import { buildSite, createBuildCache, previewPage, previewPagePath, type PreviewPart, type SiteConfig } from '@hatch/publish'
import type { Theme } from '@hatch/theme'
import type { Vault } from '@hatch/vault'
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store.ts'
import { IconButton, Segmented } from './ui.tsx'

/** The preview's host page, next to index.html: sandboxed, with its own policy (packages/plugin-api/src/frame/site-preview.html) */
const HOST = `${import.meta.env.BASE_URL}site-preview.html`
/** Redraw this long after the last change, so a slider doesn't rebuild on every step */
const SETTLE = 120
/** Desktop pages are drawn this wide and scaled to fit, so the panel shows the desktop look */
const PAGE_WIDTH = 1100
/** The panel's shape: a desktop page's first screen */
const PAGE_HEIGHT = 640
/** A phone page is drawn at a phone's width, at its own size where the panel has room */
const PHONE_WIDTH = 390

type Width = 'desktop' | 'phone'
const PARTS: readonly unknown[] = ['header', 'posts', 'footer', 'text'] satisfies PreviewPart[]
const isPart = (p: unknown): p is PreviewPart => PARTS.includes(p)

/**
 * A page as it looks with the current settings, redrawn as they change: the home
 * page first, and any page of the site a link in it opens, at desktop or phone width.
 * Only the shown page is written after the first build. Two frames take turns, so
 * a new version swaps in once it's drawn, at the same scroll position, with no flash.
 * A click outside links names the part of the page (`onPick`), so its settings show.
 */
export function SiteLookPreview({ vault, config, themes, onPick }: { vault: Vault; config: SiteConfig; themes: Theme[]; onPick?(part: PreviewPart): void }) {
  const store = useStore()
  const [doc, setDoc] = useState<string | null>(null)
  // Rebuilds reuse the pages of notes that didn't change
  const [cache] = useState(createBuildCache)
  const [front, setFront] = useState(0)
  const [stageWidth, setStageWidth] = useState(PAGE_WIDTH / 2)
  const [width, setWidth] = useState<Width>('desktop')
  // The shown page's address on the site, '' for home
  const [at, setAt] = useState('')
  const pick = useRef(onPick)
  pick.current = onPick
  const stage = useRef<HTMLDivElement>(null)
  const frames = [useRef<HTMLIFrameElement>(null), useRef<HTMLIFrameElement>(null)]
  const pending = useRef<[string | null, string | null]>([null, null])
  const waiting = useRef([false, false])
  const frontRef = useRef(0)
  const scrollY = useRef(0)
  // Each page's note, by its address, from the first build; undefined until then
  const notes = useRef<Map<string, string> | undefined>(undefined)
  // Themes come as a new list on each render; rebuild only when the list itself changes
  const themeList = useRef(themes)
  themeList.current = themes
  const themeKey = themes.map((t) => t.id).join()
  const atRef = useRef(at)
  atRef.current = at
  // The last build's files, to tell a page from other files a link opens
  const files = useRef<ReadonlyMap<string, Uint8Array> | null>(null)

  // Build after the settings settle. The first build finds each page's note; later ones write only
  // the shown page. A page no note makes (a post list, tags) is written by a whole build, kept quick by the cache
  const pages = useRef('')
  const pagesVault = useRef(vault)
  useEffect(() => {
    let live = true
    // Another vault, folders or kind can mean different pages
    const which = JSON.stringify([config.kind, config.folders, config.home])
    if (which !== pages.current || vault !== pagesVault.current) notes.current = undefined
    pages.current = which
    pagesVault.current = vault
    const build = async () => {
      try {
        const note = notes.current?.get(at)
        const only = note === undefined ? undefined : new Set([note])
        const site = await buildSite(vault, config, { themes: themeList.current, mermaid: renderMermaidSvg, ...pluginSite(store.plugins), only, cache })
        if (!live) return
        if (!only) {
          notes.current = new Map(site.pages.map((p) => [p.url, p.path]))
          files.current = site.files
        }
        const file = previewPagePath(site.files, at)
        if (file) setDoc(previewPage(site.files, file, { pick: true }))
        // A page that's gone (its note moved out of the site) leaves home in its place
        else if (at) setAt('')
      } catch {
        // A site that can't build yet keeps the last picture; Publish says what's wrong
      }
    }
    const timer = setTimeout(() => void build(), SETTLE)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [vault, config, themeKey, cache, at])

  // The page is drawn at its width and scaled to the panel
  useEffect(() => {
    const el = stage.current
    if (!el) return
    const ro = new ResizeObserver(() => setStageWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // A new version goes to the frame behind; it swaps in once drawn
  useEffect(() => {
    if (doc === null) return
    const target = pending.current[frontRef.current] === null ? frontRef.current : 1 - frontRef.current
    pending.current[target] = doc
    const win = frames[target]!.current?.contentWindow
    if (waiting.current[target] && win) {
      waiting.current[target] = false
      win.postMessage({ hatchPreviewDoc: doc, hatchScrollY: scrollY.current }, '*')
    } else if (frames[target]!.current) frames[target]!.current.src = HOST
  }, [doc])

  useEffect(() => {
    const onMessage = (e: MessageEvent<{ hatchPreview?: string; y?: unknown; path?: unknown; part?: unknown }>) => {
      const i = frames.findIndex((f) => f.current?.contentWindow === e.source)
      const win = frames[i]?.current?.contentWindow
      if (!win || !e.data || typeof e.data !== 'object') return
      const m = e.data
      if (m.hatchPreview === 'ready') {
        const d = pending.current[i]
        if (d === null || d === undefined) waiting.current[i] = true
        else win.postMessage({ hatchPreviewDoc: d, hatchScrollY: scrollY.current }, '*')
      } else if (m.hatchPreview === 'shown') {
        frontRef.current = i
        setFront(i)
        // From here on, only the shown page speaks for the reader
      } else if (i !== frontRef.current) return
      else if (m.hatchPreview === 'scroll' && typeof m.y === 'number') scrollY.current = m.y
      else if (m.hatchPreview === 'open' && typeof m.path === 'string') {
        // Addresses are directories on the site: blog/post/ for blog/post/index.html. A file that
        // isn't a page (the feed) opens on the published site only
        const next = m.path.replace(/(^|\/)index\.html$/, '$1')
        if (next !== atRef.current && files.current && previewPagePath(files.current, next)) {
          scrollY.current = 0
          setAt(next)
        }
      } else if (m.hatchPreview === 'pick' && isPart(m.part)) pick.current?.(m.part)
    }
    addEventListener('message', onMessage)
    return () => removeEventListener('message', onMessage)
  }, [])

  // Desktop: the whole width, scaled down. Phone: a phone's width, at its own size where it fits, as tall as the panel
  const pageWidth = width === 'phone' ? PHONE_WIDTH : PAGE_WIDTH
  const scale = Math.min(1, stageWidth / pageWidth)
  const frameHeight = width === 'phone' ? (stageWidth * PAGE_HEIGHT) / PAGE_WIDTH / scale : PAGE_HEIGHT
  const address = at ? `/${at}` : 'Home'
  return (
    <div className="h-publish-look-view">
      <div className="h-publish-look-bar">
        {at && (
          <IconButton
            icon="back"
            size="sm"
            label="Back to the home page"
            onClick={() => {
              scrollY.current = 0
              setAt('')
            }}
          />
        )}
        <span className="h-publish-look-address" aria-live="polite">
          {address}
        </span>
        <Segmented<Width>
          label="Preview width"
          value={width}
          options={[
            { value: 'desktop', label: 'Desktop' },
            { value: 'phone', label: 'Phone' },
          ]}
          onChange={setWidth}
        />
      </div>
      <div
        ref={stage}
        className="h-publish-look-preview"
        data-width={width}
        style={{ '--h-look-scale': scale, '--h-look-w': `${pageWidth}px`, '--h-look-h': `${frameHeight}px` } as React.CSSProperties}
      >
        {[0, 1].map((i) => (
          <iframe
            key={i}
            ref={frames[i]}
            className="h-publish-look-frame"
            data-front={i === front ? '' : undefined}
            aria-hidden={i === front ? undefined : true}
            tabIndex={-1}
            title={i === front ? `Preview of ${at ? address : 'the home page'} with these settings` : ''}
            // Scripts run, with no access to the app: no same-origin, no top navigation, no popups
            sandbox="allow-scripts"
            src={HOST}
          />
        ))}
      </div>
    </div>
  )
}
