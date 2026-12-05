import type { CanvasNode, Side } from '@hatch/canvas'
import { renderMath, renderMermaid } from '@hatch/editor'
import { parseDocument } from '@hatch/markdown'
import { esc, renderBlocks, type RenderHooks, safeUrl } from '@hatch/text'
import { basename, isImagePath, stripExt, type Vault } from '@hatch/vault'
import { isImeKey } from '@hatch/ui-dom'
import { memo, type CSSProperties, type PointerEvent as ReactPointerEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useAssetUrl } from '../../assets.ts'
import { useListbox } from '../../listbox.ts'
import { Icon } from '../Icon.tsx'
import { colorOf, SIDES } from './geometry.ts'

/** The nodes on a canvas: cards, notes, files, links and groups, and the file picker. Part of CanvasView.tsx. */

/** Markdown in a text card, rendered with the publishing renderer (sanitized). */
function cardHtml(text: string, vault: Vault, from: string): string {
  const hooks: RenderHooks = {
    link: (target) => {
      if (/^[a-z][\w+.-]*:/i.test(target.replace(/[\x00-\x20\x7f]+/g, ''))) return safeUrl(target) ? target : null
      let t = target.split('#')[0]!.replace(/^\.\//, '')
      try {
        t = decodeURIComponent(t)
      } catch {}
      return vault.resolveLink(t, from) || vault.resolveLink(stripExt(t), from) ? `#hatch-link:${encodeURIComponent(t)}` : null
    },
    asset: () => null,
    // Drawn after the card is on screen (drawRendered), like in the editor
    math: (tex, display) => `<span class="h-canvas-tex" data-tex="${esc(tex)}"${display ? ' data-display' : ''}></span>`,
    mermaid: (src) => `<div class="h-canvas-diagram" data-diagram="${esc(src)}"></div>`,
  }
  try {
    return renderBlocks(
      parseDocument(text).blocks.map((s) => s.block),
      hooks,
    )
  } catch {
    return `<p>${esc(text)}</p>`
  }
}

/** Draw the math and diagrams a card's HTML left as placeholders */
function drawRendered(el: HTMLElement | null) {
  if (!el) return
  for (const m of el.querySelectorAll<HTMLElement>('[data-tex]')) void renderMath(m, m.dataset.tex ?? '', m.hasAttribute('data-display'))
  for (const d of el.querySelectorAll<HTMLElement>('[data-diagram]')) void renderMermaid(d, d.dataset.diagram ?? '')
}

export function nodeLabel(n: CanvasNode): string {
  switch (n.type) {
    case 'text':
      return (
        n.text
          .split('\n')
          .find((l) => l.trim())
          ?.replace(/^#+\s*/, '')
          .slice(0, 80) || 'Empty card'
      )
    case 'file':
      return basename(stripExt(n.file))
    case 'link':
      return n.url
    case 'group':
      return n.label || 'Group'
  }
}

export function nodeKind(n: CanvasNode): string {
  return n.type === 'text' ? 'Card' : n.type === 'file' ? (isImagePath(n.file) ? 'Image' : 'Note') : n.type === 'link' ? 'Link' : 'Group'
}

export interface NodeHandlers {
  onDown(e: ReactPointerEvent, n: CanvasNode): void
  onResize(e: ReactPointerEvent, n: CanvasNode): void
  onHandle(e: ReactPointerEvent, n: CanvasNode, side: Side): void
  onOpen(n: CanvasNode): void
  onEdit(id: string, patch: Partial<CanvasNode>): void
  onDoneEditing(): void
  /** Undo was pressed in an empty card. True if the card was new and is now gone */
  onUndoNew(id: string): boolean
  onFocus(id: string): void
  onLink(target: string): void
}

export const NodeBox = memo(function NodeBox({
  n,
  vault,
  path,
  selected,
  editing,
  resizing,
  h,
}: {
  n: CanvasNode
  vault: Vault
  path: string
  selected: boolean
  editing: boolean
  resizing: boolean
  h: NodeHandlers
}) {
  const color = colorOf(n.color)
  // Sizes below the minimum are drawn bigger but saved as they were
  const style = { left: n.x, top: n.y, width: Math.max(40, n.width), height: Math.max(30, n.height), ...(color ? { '--node': color } : {}) } as CSSProperties
  const cls = `h-canvas-node is-${n.type}${selected ? ' is-selected' : ''}${editing ? ' is-editing' : ''}${resizing ? ' is-resizing' : ''}${color ? ' has-color' : ''}`
  return (
    <div
      className={cls}
      style={style}
      data-node={n.id}
      tabIndex={0}
      role="group"
      aria-roledescription={nodeKind(n).toLowerCase()}
      aria-label={selected ? `${nodeLabel(n)}, selected` : nodeLabel(n)}
      onPointerDown={(e) => h.onDown(e, n)}
      onDoubleClick={(e) => {
        e.stopPropagation()
        h.onOpen(n)
      }}
      onFocus={(e) => e.target === e.currentTarget && h.onFocus(n.id)}
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest('a')
        if (!a) return
        const href = a.getAttribute('href') ?? ''
        e.preventDefault()
        if (href.startsWith('#hatch-link:')) h.onLink(decodeURIComponent(href.slice(12)))
        else if (/^https?:\/\//i.test(href)) window.open(href, '_blank', 'noopener,noreferrer')
      }}
    >
      <NodeBody n={n} vault={vault} path={path} editing={editing} onEdit={(p) => h.onEdit(n.id, p)} onDone={h.onDoneEditing} onUndoNew={() => h.onUndoNew(n.id)} />
      {!editing && SIDES.map((sd) => <span key={sd} className={`h-canvas-handle is-${sd}`} aria-hidden="true" onPointerDown={(e) => h.onHandle(e, n, sd)} />)}
      {!editing && (
        <span className="h-canvas-resize" aria-hidden="true" data-tip="Drag to resize" aria-keyshortcuts="Alt+ArrowRight Alt+ArrowDown" onPointerDown={(e) => h.onResize(e, n)}>
          <svg className="h-canvas-resize-grip" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M8.5 2.5l-6 6M8.5 6.5l-2 2" />
          </svg>
        </span>
      )}
    </div>
  )
})

function CardText({ text, vault, path }: { text: string; vault: Vault; path: string }) {
  const html = useMemo(() => cardHtml(text, vault, path), [text, vault, path])
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => drawRendered(ref.current), [html])
  return <div ref={ref} className="h-canvas-node-scroll h-canvas-md" dangerouslySetInnerHTML={{ __html: html }} />
}

function NodeBody({
  n,
  vault,
  path,
  editing,
  onEdit,
  onDone,
  onUndoNew,
}: {
  n: CanvasNode
  vault: Vault
  path: string
  editing: boolean
  onEdit(p: Partial<CanvasNode>): void
  onDone(): void
  onUndoNew(): boolean
}) {
  if (n.type === 'text') {
    if (editing)
      return (
        <textarea
          className="h-canvas-textarea"
          defaultValue={n.text}
          aria-label="Card text"
          autoFocus
          onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
          onChange={(e) => onEdit({ text: e.currentTarget.value })}
          onBlur={onDone}
          onKeyDown={(e) => {
            if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
              e.preventDefault()
              onDone()
            } else if (e.key.toLowerCase() === 'z' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && !e.currentTarget.value && !n.text) {
              // The textarea has nothing of its own to undo. If the card is new, undo making it
              if (onUndoNew()) e.preventDefault()
            }
          }}
        />
      )
    return n.text.trim() ? <CardText text={n.text} vault={vault} path={path} /> : <div className="h-canvas-placeholder">Double-click to write</div>
  }
  if (n.type === 'group') {
    const label = n.label ?? ''
    return editing ? (
      <input
        className="h-canvas-group-input"
        defaultValue={label}
        aria-label="Group name"
        autoFocus
        onChange={(e) => onEdit({ label: e.currentTarget.value })}
        onBlur={onDone}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && !isImeKey(e) && onDone()}
      />
    ) : (
      <div className="h-canvas-group-label">{label || 'Group'}</div>
    )
  }
  if (n.type === 'link') {
    let host = n.url
    try {
      host = new URL(n.url).host
    } catch {}
    return (
      <div className="h-canvas-link">
        <Icon name="link" size={15} />
        <div>
          <div className="h-canvas-link-host">{host}</div>
          <a className="h-canvas-link-url" href={n.url} target="_blank" rel="noopener noreferrer" tabIndex={-1}>
            {n.url}
          </a>
        </div>
      </div>
    )
  }
  return <FileBody file={n.file} vault={vault} />
}

function FileBody({ file, vault }: { file: string; vault: Vault }) {
  const [html, setHtml] = useState<string | null>(null)
  const img = isImagePath(file)
  const exists = vault.has(file)
  const src = useAssetUrl(vault, img && exists ? file : null)
  useEffect(() => {
    let live = true
    if (!exists || img) return
    void vault
      .read(file)
      .then((t) => live && setHtml(cardHtml(t.replace(/^---\n[\s\S]*?\n---\n?/, '').slice(0, 4000), vault, file)))
      .catch(() => live && setHtml(null))
    return () => {
      live = false
    }
  }, [file, vault, img, exists])
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => drawRendered(ref.current), [html])
  if (!exists) return <div className="h-canvas-missing">“{basename(file)}” isn't in this vault</div>
  if (img) return src ? <img className="h-canvas-img" src={src} alt={basename(stripExt(file))} draggable={false} /> : null
  return (
    <>
      <div className="h-canvas-file-title">
        <Icon name="file" size={14} /> {basename(stripExt(file))}
      </div>
      <div ref={ref} className="h-canvas-node-scroll h-canvas-md" dangerouslySetInnerHTML={{ __html: html ?? '' }} />
    </>
  )
}

export function FilePicker({ vault, onPick, onClose }: { vault: Vault; onPick(path: string): void; onClose(): void }) {
  const [q, setQ] = useState('')
  const all = useMemo(() => {
    const notes = vault.allNotes().map((n) => n.path)
    const imgs = vault.allFiles().filter((p) => isImagePath(p))
    return [...notes, ...imgs]
  }, [vault])
  const ql = q.toLowerCase()
  const list = all.filter((p) => p.toLowerCase().includes(ql)).slice(0, 30)
  const pick = (p?: string) => p && onPick(p)
  const lb = useListbox(list, { onPick: (p) => pick(p), resetOn: q })
  return (
    <div className="h-canvas-picker" role="dialog" aria-label="Add a note or image">
      <input
        autoFocus
        className="h-input h-canvas-picker-input"
        placeholder="Find a note or image"
        value={q}
        {...lb.inputProps}
        onChange={(e) => setQ(e.currentTarget.value)}
        onBlur={(e) => !e.relatedTarget?.closest('.h-canvas-picker') && onClose()}
        onKeyDown={(e) => {
          if (isImeKey(e)) return
          if (e.key === 'Escape') onClose()
          else lb.onKeyDown(e)
        }}
      />
      <ul {...lb.listProps} aria-label="Notes and images" className="h-canvas-picker-list">
        {list.map((p, i) => (
          <li key={p} {...lb.optionProps(i, { click: false })} className={i === lb.index ? 'is-active' : ''} onPointerDown={(e) => (e.preventDefault(), pick(p))}>
            <Icon name={isImagePath(p) ? 'image' : 'file'} size={14} /> {stripExt(p)}
          </li>
        ))}
        {!list.length && <li className="h-canvas-picker-none">Nothing matches</li>}
      </ul>
    </div>
  )
}
