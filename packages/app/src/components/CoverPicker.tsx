import { isImagePath } from '@hatch/vault'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { swallowClick, useFloating } from './ui.tsx'
import { COVER_GRADIENTS } from '../covers.ts'
import { useAppState, useStore } from '../store.ts'
import { assetUrl, stamp } from '../assets.ts'
import { visibleViewport } from '@hatch/ui-dom'

interface Props {
  anchor: HTMLElement
  path: string
  onClose(): void
}

/** Pick a gradient, upload an image, or reuse one already in the vault. */
export function CoverPicker({ anchor, path, onClose }: Props) {
  const store = useStore()
  const vault = useAppState((s) => s.vault)!
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const [thumbs, setThumbs] = useState<{ path: string; url: string }[]>([])

  const place = () => {
    const r = anchor.getBoundingClientRect()
    const el = ref.current
    if (!el) return
    const v = visibleViewport()
    let left = r.left
    let top = r.bottom + 8
    if (left + el.offsetWidth > v.right - 8) left = v.right - el.offsetWidth - 8
    if (top + el.offsetHeight > v.bottom - 8) top = Math.max(v.top + 8, r.top - el.offsetHeight - 8)
    setPos({ left: Math.max(v.left + 8, left), top })
  }
  // Runs on these dependencies only, on purpose
  useLayoutEffect(place, [anchor])
  // The page holds still while this is open, and it follows its button when the window changes
  useFloating(ref, place)

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    const down = (e: PointerEvent) => {
      const t = e.target as Node
      if (ref.current?.contains(t)) return
      onClose()
      // A press on its own button closes it, without that click opening it again
      if (anchor.contains(t)) swallowClick(anchor)
    }
    addEventListener('pointerdown', down, true)
    ref.current?.querySelector<HTMLElement>('button')?.focus()
    return () => {
      removeEventListener('pointerdown', down, true)
      prev?.focus?.()
    }
  }, [onClose])

  // Images already in the vault, newest first, up to 12
  useEffect(() => {
    let live = true
    void vault.fs.list().then(async (entries) => {
      const imgs = entries
        .filter((e) => e.kind === 'file' && isImagePath(e.path) && !e.path.startsWith('.'))
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, 12)
      const out = await Promise.all(imgs.map(async (e) => ({ path: e.path, url: (await assetUrl(vault, e.path)) ?? '' })))
      if (live) setThumbs(out.filter((t) => t.url))
    })
    return () => {
      live = false
    }
  }, [vault])

  const set = (value: string) =>
    store.attempt(async () => {
      await store.setNoteProperty(path, 'cover', value)
      onClose()
    }, 'The cover could not be changed.')
  const relative = (p: string) => {
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : ''
    return dir && p.startsWith(dir) ? p.slice(dir.length) : p
  }

  return createPortal(
    <div
      ref={ref}
      className="h-popover h-cover-picker"
      role="dialog"
      aria-label="Choose a cover"
      style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}
      onKeyDown={(e) => e.key === 'Escape' && (e.preventDefault(), onClose())}
    >
      <h3 className="h-popover-title">Gradients</h3>
      <div className="h-cover-grid">
        {Object.entries(COVER_GRADIENTS).map(([name, css]) => (
          <button type="button" key={name} className="h-cover-swatch" style={{ background: css }} aria-label={`${name} gradient`} onClick={() => set(`gradient:${name}`)} />
        ))}
      </div>
      <h3 className="h-popover-title">Images</h3>
      <div className="h-cover-grid">
        <label className="h-cover-upload">
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (!f) return
              const ext = f.name.includes('.') ? '' : '.png'
              store.attempt(async () => {
                const saved = await vault.saveAttachment(path, f.name ? f.name + ext : `Cover ${stamp()}.png`, new Uint8Array(await f.arrayBuffer()))
                await store.setNoteProperty(path, 'cover', saved.link)
                onClose()
              }, 'That image could not be used as a cover.')
            }}
          />
          Upload
        </label>
        {thumbs.map((t) => (
          <button type="button" key={t.path} className="h-cover-swatch" aria-label={`Use ${t.path.split('/').pop()}`} onClick={() => set(relative(t.path))}>
            <img src={t.url} alt="" />
          </button>
        ))}
      </div>
    </div>,
    document.body,
  )
}
