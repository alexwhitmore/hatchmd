import type { EmbedRenderer } from '@hatch/editor'
import { parseDocument } from '@hatch/markdown'
import { esc, renderBlocks, sectionOf } from '@hatch/text'
import { basename } from '@hatch/vault'
import { Suspense, useEffect, useState } from 'react'
import { Icon } from './components/Icon.tsx'
import { Spinner } from './components/ui.tsx'
import { createRoot } from 'react-dom/client'
import { type Store, StoreContext, useAppState, useStore } from './store.ts'
// Collections load with their own code, the first time a note has one
import { CollectionEmbed, CollectionFileEmbed } from './screens.ts'

/** Blocks the app draws inside notes. Today: ```base, a collection */
export function embedFor(store: Store, notePath: () => string | null): (lang: string) => EmbedRenderer | null {
  return (lang) => {
    // Collections turned off (Settings, Features): the block shows as its source
    if (lang !== 'base' || !store.state.features.collections) return null
    return (el, src, api) => {
      // Our own child element, so React never fights the editor over `el`
      const host = el.appendChild(document.createElement('div'))
      const root = createRoot(host)
      let current = src
      const draw = () =>
        root.render(
          <StoreContext.Provider value={store}>
            <Suspense
              fallback={
                <div className="h-base-embed h-base-embed-loading h-wait">
                  <Spinner /> Loading collection
                </div>
              }
            >
              <CollectionEmbed src={current} notePath={notePath() ?? ''} onEditSource={api.editSource} />
            </Suspense>
          </StoreContext.Provider>,
        )
      draw()
      return {
        update(next) {
          if (next === current) return
          current = next
          draw()
        },
        // React doesn't like unmounting during another render: wait a tick (AGENTS.md)
        destroy: () => setTimeout(() => root.unmount()),
      }
    }
  }
}

/** ![[embeds]] the app draws inside notes: collection files, and other notes or their sections */
export function fileEmbedFor(store: Store, notePath: () => string | null): (target: string) => EmbedRenderer | null {
  return (target) => {
    const isBase = /\.base(#|\||$)/i.test(target)
    if (isBase && !store.state.features.collections) return null
    if (!isBase) {
      const v = store.state.vault
      const file = target.split('|')[0]!.split('#')[0]!.trim()
      const path = v && file ? v.resolveLink(file, notePath() ?? '') : null
      if (!path?.endsWith('.md') || path === notePath()) return null
    }
    return (el) => {
      const host = el.appendChild(document.createElement('span'))
      host.className = 'h-embed-host'
      const root = createRoot(host)
      root.render(
        <StoreContext.Provider value={store}>
          {isBase ? (
            <Suspense
              fallback={
                <span className="h-base-embed h-base-embed-loading h-wait">
                  <Spinner /> Loading collection
                </span>
              }
            >
              <CollectionFileEmbed target={target} notePath={notePath() ?? ''} />
            </Suspense>
          ) : (
            <NoteEmbed target={target} from={notePath() ?? ''} />
          )}
        </StoreContext.Provider>,
      )
      return { update() {}, destroy: () => setTimeout(() => root.unmount()) }
    }
  }
}

const LINK = '#hb-link:'

/**
 * A note, or one of its sections, drawn read-only as HTML: null while it loads, '' when there's
 * nothing to show. `limit` keeps only the first blocks, for a preview.
 */
export function useNoteHtml(target: string, from: string, limit?: number, dropTitle = false) {
  const vault = useAppState((s) => s.vault)
  useAppState((s) => s.indexVersion)
  // A vault path is taken as it is: a name may hold # or |
  const exact = vault?.get(target) ? target : null
  const [file, ...rest] = exact ? [exact] : target.split('|')[0]!.split('#')
  const hash = rest.length ? rest.join('#') : undefined
  const path = exact ?? vault?.resolveLink(file!.trim(), from) ?? null
  // Re-read only when that note changes, not on every change in the vault
  const mtime = path ? (vault?.entries().find((e) => e.path === path)?.mtime ?? 0) : 0
  const [html, setHtml] = useState<string | null>(null)
  useEffect(() => {
    if (!vault || !path) return
    let live = true
    void vault.read(path).then(
      (text) => {
        if (!live) return
        const part = sectionOf(
          parseDocument(text).blocks.map((b) => b.block),
          hash,
        )
        // A preview names the note above it, so a first heading that repeats it goes
        const body = part && dropTitle && part[0]?.type === 'heading' && part[0].level === 1 ? part.slice(1) : part
        const shown = body && limit ? body.slice(0, limit) : body
        // Inside an embed, embeds and links stay links: no loops, no surprises
        setHtml(shown ? renderBlocks(shown, { link: (t) => LINK + encodeURIComponent(t), asset: () => null, math: (tex) => esc(tex), webEmbeds: 'link' }).trim() : '')
      },
      () => live && setHtml(''),
    )
    return () => {
      live = false
    }
  }, [vault, path, hash, mtime, limit, dropTitle])
  return { path, hash, html }
}

/** Links inside drawn note HTML open the note (or the page) instead of navigating */
export function followEmbedLink(store: Store, e: { target: EventTarget | null; altKey?: boolean; preventDefault(): void }, opts: { from?: string; beforeNote?(): Promise<void> } = {}) {
  const a = (e.target as HTMLElement).closest('a')
  if (!a) return
  e.preventDefault()
  const href = a.getAttribute('href') ?? ''
  if (href.startsWith(LINK)) {
    const target = decodeURIComponent(href.slice(LINK.length))
    // Option/Alt+click shows it in the side panel instead
    if (e.altKey && store.peekLink(target, opts.from)) return
    void (opts.beforeNote?.() ?? Promise.resolve()).then(() => store.openLink(target, opts.from))
  } else if (/^(https?:|mailto:)/i.test(href)) window.open(href, '_blank', 'noopener')
}

/** Another note, or one of its sections, read-only inside this one */
function NoteEmbed({ target, from }: { target: string; from: string }) {
  const store = useStore()
  const { path, hash, html } = useNoteHtml(target, from)
  if (!path) return null
  const name = basename(path).replace(/\.md$/, '')
  const title = hash ? `${name} › ${hash.replace(/^\^/, '')}` : name
  return (
    <span className="h-note-embed">
      <button type="button" className="h-note-embed-title" onClick={() => void store.openLink(target)} data-tip="Open the note">
        <Icon name="file" size={13} /> {title}
      </button>
      {html === null ? (
        <span className="h-note-embed-empty h-wait">
          <Spinner /> Loading
        </span>
      ) : html ? (
        <span className="h-note-embed-body" onClick={(e) => followEmbedLink(store, e)} dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <span className="h-note-embed-empty">{hash ? `${name} has no section called ${hash}` : 'This note is empty'}</span>
      )}
    </span>
  )
}
