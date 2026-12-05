import { renderMermaidSvg } from '@hatch/editor'
import { pluginSite } from '../pluginSite.ts'
import { buildSite, createBuildCache, previewPage, type PreviewMessage, type SiteConfig } from '@hatch/publish'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Store } from '../store.ts'

/** The preview's host page, next to index.html: sandboxed, with its own policy (packages/plugin-api/src/frame/site-preview.html) */
const HOST = `${import.meta.env.BASE_URL}site-preview.html`
/** Rebuild this long after the last change, so typing doesn't rebuild on every save */
const SETTLE = 250

type Message = PreviewMessage | { hatchPreview: 'ready' } | { hatchPreview: 'shown' }
type Built = { doc: string; address: string; urls: Map<string, string> }

/**
 * The Site panel's content: the open note as a page of the vault's site,
 * built on this device and kept up to date as the note changes. Only that
 * page is written on each change (the rest of the site is read for its
 * navigation and search), and the new version takes the old one's place at
 * the same scroll position, so the page doesn't jump or flash.
 *
 * Two frames take turns: the new version loads in the hidden one and
 * swaps in when it's drawn.
 */
export function SitePage({ store, config }: { store: Store; config: SiteConfig }) {
  const path = useSyncExternalStore(store.subscribe, () => store.activeFile())
  const vault = useSyncExternalStore(store.subscribe, () => store.state.vault)
  const [built, setBuilt] = useState<Built | null>(null)
  const [problem, setProblem] = useState('')
  const [note, setNote] = useState('')
  const [front, setFront] = useState(0)
  const frames = [useRef<HTMLIFrameElement>(null), useRef<HTMLIFrameElement>(null)]
  // What each frame should show, and whether its host page is loaded and still waiting for a page
  const pending = useRef<[string | null, string | null]>([null, null])
  const waiting = useRef([false, false])
  const frontRef = useRef(0)
  const scrollY = useRef(0)
  const lastPath = useRef<string | null>(null)
  const urls = useRef(new Map<string, string>())
  // Rebuilds as you type reuse the pages of notes that didn't change
  const [cache] = useState(createBuildCache)

  // Build the page now, then again a moment after anything in the vault changes
  useEffect(() => {
    if (!vault || !path) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let running = false
    let again = false
    const build = async () => {
      if (running) return void (again = true)
      running = true
      try {
        const site = await buildSite(vault, config, { themes: store.allThemes(), mermaid: renderMermaidSvg, ...pluginSite(store.plugins), only: new Set([path]), cache })
        const page = site.pages.find((p) => p.path === path)
        if (!live) return
        if (!page) return setProblem('This note isn’t on the site.')
        const urls = new Map(site.pages.map((p) => [p.url, p.path]))
        setBuilt({ doc: previewPage(site.files, `${page.url}index.html`), address: page.url ? `/${page.url}` : 'Home', urls })
        setProblem('')
        setNote('')
      } catch (e) {
        if (live) setProblem(e instanceof Error ? e.message : 'The page couldn’t be built.')
      } finally {
        running = false
        if (again && live) {
          again = false
          void build()
        }
      }
    }
    void build()
    const off = vault.on(() => {
      clearTimeout(timer)
      timer = setTimeout(() => void build(), SETTLE)
    })
    return () => {
      live = false
      clearTimeout(timer)
      off()
    }
  }, [store, vault, path, config, cache])

  // A new version goes into the hidden frame and takes the front once it's drawn. Another note starts at its top
  useEffect(() => {
    if (!built) return
    urls.current = built.urls
    if (lastPath.current !== path) scrollY.current = 0
    lastPath.current = path
    const back = 1 - frontRef.current
    const target = pending.current[frontRef.current] === null ? frontRef.current : back
    pending.current[target] = built.doc
    const win = frames[target]!.current?.contentWindow
    if (waiting.current[target] && win) {
      waiting.current[target] = false
      win.postMessage({ hatchPreviewDoc: built.doc, hatchScrollY: scrollY.current }, '*')
    } else if (frames[target]!.current) {
      // Its host page already wrote a page in, so it loads again and asks for this one
      frames[target]!.current.src = HOST
    }
  }, [built])

  useEffect(() => {
    const onMessage = (e: MessageEvent<Message>) => {
      const i = frames.findIndex((f) => f.current?.contentWindow === e.source)
      const win = frames[i]?.current?.contentWindow
      if (!win || !e.data || typeof e.data !== 'object') return
      const m = e.data
      if (m.hatchPreview === 'ready') {
        const doc = pending.current[i]
        if (doc === null || doc === undefined) waiting.current[i] = true
        else win.postMessage({ hatchPreviewDoc: doc, hatchScrollY: scrollY.current }, '*')
      } else if (m.hatchPreview === 'shown') {
        // Focus in the frame going behind moves to the new one, so the keyboard keeps its place
        const had = document.activeElement === frames[frontRef.current]?.current
        frontRef.current = i
        setFront(i)
        if (had) frames[i]!.current?.focus()
      } else if (m.hatchPreview === 'scroll') {
        if (i === frontRef.current && typeof m.y === 'number') scrollY.current = m.y
      } else if (m.hatchPreview === 'open') {
        // A link to another page of the site opens that note
        const target = typeof m.path === 'string' ? urls.current.get(m.path.replace(/^\/+/, '').replace(/(^|\/)index\.html$/, '$1')) : undefined
        const hash = typeof m.hash === 'string' && m.hash.startsWith('#') ? m.hash : ''
        if (!target) setNote('That file opens on the published site.')
        else if (target !== store.activeFile()) store.open(target, hash ? { heading: hash.slice(1) } : {})
        else if (hash) win.postMessage({ hatchScroll: hash }, '*')
      } else if (m.hatchPreview === 'external') {
        if (typeof m.href === 'string' && /^https?:\/\//.test(m.href)) window.open(m.href, '_blank', 'noopener,noreferrer')
      } else if (m.hatchPreview === 'form') {
        setNote('Forms send once the site is published.')
      }
    }
    addEventListener('message', onMessage)
    return () => removeEventListener('message', onMessage)
  }, [store])

  if (problem && !built) return <p className="h-panel-empty">{problem}</p>
  return (
    <div className="h-site-page">
      <p className="h-site-page-address">{built?.address ?? ''}</p>
      <p className="h-site-page-problem" role="status">
        {problem || note}
      </p>
      <div className="h-site-page-stage">
        {[0, 1].map((i) => (
          <iframe
            key={i}
            ref={frames[i]}
            className="h-site-page-frame"
            data-front={i === front ? '' : undefined}
            aria-hidden={i === front ? undefined : true}
            tabIndex={i === front ? undefined : -1}
            title={i === front ? `Preview of ${built?.address === 'Home' ? 'the home page' : (built?.address ?? 'the page')}` : ''}
            // Scripts run, with no access to the app: no same-origin, no top navigation, no popups
            sandbox="allow-scripts"
            src={HOST}
          />
        ))}
      </div>
    </div>
  )
}
