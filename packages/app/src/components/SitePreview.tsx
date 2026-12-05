import { previewPage, previewPagePath, type PreviewMessage } from '@hatch/publish'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Dialog, IconButton, Segmented } from './ui.tsx'

/** The preview's host page, next to index.html: sandboxed, with its own policy (packages/plugin-api/src/frame/site-preview.html) */
const HOST = `${import.meta.env.BASE_URL}site-preview.html`

type Message = PreviewMessage | { hatchPreview: 'ready' }

/**
 * The site as visitors will see it, before it goes live: built on this device
 * and shown in a sandboxed frame. Links move between its pages here, links off
 * the site open in the browser, and forms don't send. Nothing is uploaded until
 * Publish.
 */
export function SitePreview({ files, onClose, publish }: { files: ReadonlyMap<string, Uint8Array>; onClose(): void; publish?: { label: string; run(): void } }) {
  const [history, setHistory] = useState<string[]>(() => [previewPagePath(files, '') ?? [...files.keys()].find((p) => p.endsWith('.html')) ?? 'index.html'])
  const [width, setWidth] = useState<'desktop' | 'phone'>('desktop')
  const [note, setNote] = useState('')
  const frame = useRef<HTMLIFrameElement>(null)
  const page = history.at(-1)!
  // Each page is made once, so Back and links between pages stay quick
  const made = useMemo(() => new Map<string, string>(), [files])
  const hash = useRef('')
  // Focus goes into the frame after a link inside it, so the keyboard keeps its place
  const refocus = useRef(false)

  useEffect(() => {
    const onMessage = (e: MessageEvent<Message>) => {
      // Only this frame speaks here
      const win = frame.current?.contentWindow
      if (!win || e.source !== win || !e.data || typeof e.data !== 'object') return
      const m = e.data
      if (m.hatchPreview === 'ready') {
        let doc = made.get(page)
        if (doc === undefined) made.set(page, (doc = files.has(page) ? previewPage(files, page) : ''))
        win.postMessage({ hatchPreviewDoc: doc }, '*')
        const h = hash.current
        hash.current = ''
        if (h) setTimeout(() => win.postMessage({ hatchScroll: h }, '*'))
        if (refocus.current) frame.current?.focus()
        refocus.current = false
      } else if (m.hatchPreview === 'open') {
        const next = typeof m.path === 'string' ? previewPagePath(files, m.path) : null
        if (!next) return setNote('That file opens on the published site.')
        setNote('')
        if (next !== page) {
          refocus.current = true
          hash.current = typeof m.hash === 'string' ? m.hash : ''
          setHistory((h) => [...h, next])
        } else if (m.hash) win.postMessage({ hatchScroll: m.hash }, '*')
      } else if (m.hatchPreview === 'external') {
        if (typeof m.href === 'string' && /^https?:\/\//.test(m.href)) window.open(m.href, '_blank', 'noopener,noreferrer')
      } else if (m.hatchPreview === 'form') {
        setNote('Forms send once the site is published.')
      }
    }
    addEventListener('message', onMessage)
    return () => removeEventListener('message', onMessage)
  }, [files, page, made])

  const address = page.replace(/(^|\/)index\.html$/, '$1') || '/'
  return (
    <Dialog open onClose={onClose} title="Preview" hideTitle className="h-site-preview">
      <div className="h-site-preview-bar">
        <IconButton icon="back" size="sm" label="Back" disabled={history.length < 2} onClick={() => setHistory((h) => (h.length > 1 ? h.slice(0, -1) : h))} />
        <span className="h-site-preview-address" aria-live="polite">
          {address === '/' ? 'Home' : `/${address}`}
        </span>
        <Segmented
          label="Preview width"
          value={width}
          options={[
            { value: 'desktop' as const, label: 'Desktop' },
            { value: 'phone' as const, label: 'Phone' },
          ]}
          onChange={(v) => setWidth(v === 'phone' ? 'phone' : 'desktop')}
        />
        {publish && (
          <Button variant="primary" size="sm" onClick={publish.run}>
            {publish.label}
          </Button>
        )}
        <IconButton icon="x" size="sm" label="Close preview" onClick={onClose} />
        <span className="h-site-preview-note" role="status">
          {note}
        </span>
      </div>
      <div className="h-site-preview-stage">
        <iframe
          ref={frame}
          key={page}
          className={`h-site-preview-frame ${width}`}
          title={`Preview of ${address === '/' ? 'the home page' : address}`}
          // Scripts run, with no access to the app: no same-origin, no top navigation, no popups
          sandbox="allow-scripts"
          src={HOST}
        />
      </div>
    </Dialog>
  )
}
