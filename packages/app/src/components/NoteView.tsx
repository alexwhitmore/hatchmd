import { codeHighlight, createEditor, type Editor, refreshBlocks } from '@hatch/editor'
import { parseBlocks, parseFrontmatter } from '@hatch/markdown'
import { esc, renderBlocks } from '@hatch/text'
import { isImagePath } from '@hatch/vault'
import { VIDEO_FILE } from '@hatch/blocks'
import { isImeKey } from '@hatch/ui-dom'
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { COVER_GRADIENTS } from '../emoji.ts'
import { useAppState, useExternal, useStore } from '../store.ts'
import { Button } from './ui.tsx'
import { Icon } from './Icon.tsx'
import { IconPicker } from './IconPicker.tsx'
import { NoteSync } from '../noteSync.ts'
import { embedFor, fileEmbedFor } from '../embeds.tsx'
import { useAutosize, useDraft } from '../hooks.ts'
import { collectionChartFor } from '../collectionCharts.ts'
import { liveData, onLiveData } from '../liveData.ts'
import { pluginActionTitle, runPluginAction } from './PluginAction.tsx'
import { pageTreeFor } from '../pageTrees.ts'
import { askAi } from '../ai/askAi.ts'
import { openSendTo } from '../ai/sendTo.ts'
import { createLinkedNote, linkCandidates, linkHeadings } from '../linkCandidates.ts'
import { assetUrl, assetUrlNow, imageSizes, rememberImageSize, stamp, useAssetUrl } from '../assets.ts'
import { tablePins } from '../tablePins.ts'
import type { LiveNote } from '@hatch/live'
import { LivePeerList } from './LivePeers.tsx'
import { CoverPicker } from './CoverPicker.tsx'
import { PageOutline } from './PageOutline.tsx'
import { LinkPreview } from './LinkPreview.tsx'
import { listedProp, pageWidth, Properties } from './Properties.tsx'

/** Code blocks are colored in every note */
const colorCode = codeHighlight()

export function NoteView() {
  const store = useStore()
  const vault = useAppState((s) => s.vault)!
  const path = useAppState((s) => s.activePath)
  const indexVersion = useAppState((s) => s.indexVersion)
  const extensionsVersion = useAppState((s) => s.extensionsVersion)
  const prefs = useAppState((s) => s.prefs)
  const host = useRef<HTMLDivElement>(null)
  const headerRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<Editor | null>(null)
  /** The open note's live room, when the vault syncs */
  const liveRef = useRef<LiveNote | null>(null)
  // Components with live data: redraw this note's blocks when their values arrive
  useEffect(() => onLiveData(() => editorRef.current && refreshBlocks(editorRef.current.view)), [])
  const remoteId = useAppState((s) => s.cloud.remote?.id ?? null)
  const cloudOn = useAppState((s) => s.cloud.status !== 'off' && s.cloud.status !== 'locked')
  const stopLive = () => {
    // Leaving never fails, and nothing waits for the last save here
    void liveRef.current?.stop()
    liveRef.current = null
  }
  const startLive = () => {
    const ed = editorRef.current
    const p = sync.path
    if (!ed || !p || liveRef.current || !sync.holds(p, ed)) return
    liveRef.current = store.startLive(p, ed)
  }
  const [frontmatter, setFrontmatter] = useState<Record<string, unknown>>({})
  const lastFm = useRef<string | null>(null)
  const lockedRef = useRef(false)
  const [getEditor] = useState(() => () => editorRef.current)
  const [getPath] = useState(() => () => store.state.activePath)
  const extensions = useExternal(store.plugins.extensions, store.plugins.extensions.all)
  // One sync controller per vault (NoteView is keyed by vault, see App)
  const [sync] = useState(
    () =>
      new NoteSync(vault, () => editorRef.current, {
        onState: (saveState, error) => store.set({ saveState, ...(error ? { error } : {}) }),
        onConflict: (copy) => store.notify('This note also changed somewhere else. Both versions are kept.', 'warning', { action: { label: 'Show copy', run: () => store.open(copy) } }),
        onExternalReload: () => editorRef.current && setFrontmatter(parseFrontmatter(editorRef.current.getFrontmatter())),
        onSaved: (p, text, prev) => {
          store.history.saved(p, text, prev)
          store.ownEdits.saved(p)
        },
        onReplaced: (p, prev) => void store.history.snapshot(p, prev),
      }),
  )

  // Let the store flush and retarget saves around renames, deletes and quits
  useEffect(() => {
    store.registerSync({
      flush: () => sync.flush(),
      retarget: (from, to) => sync.retarget(from, to),
      holds: (p) => sync.holds(p, editorRef.current),
      applyExternal: (p, t) => sync.applyExternal(p, t),
      fromDisk: (p) => sync.fromDisk(p),
      hold: () => sync.hold(),
      release: () => sync.release(),
    })
    sync.watch()
    return () => {
      sync.unwatch()
      store.registerSync(null)
    }
  }, [store, sync])

  // One editor per vault and extension set. Plugins that add editor
  // extensions cause a rebuild that keeps the open note.
  // A layout effect, so the editor is there before the first paint.
  useLayoutEffect(() => {
    if (!host.current) return
    // An image's file in the vault, from where the open note points at it
    const imagePath = (src: string, kind: 'path' | 'wikilink') => {
      const resolved = vault.resolveLink(kind === 'wikilink' ? src : src.replace(/^\.\//, ''), sync.path ?? undefined)
      return resolved && (isImagePath(resolved) || VIDEO_FILE.test(resolved)) ? resolved : null
    }
    const ed = createEditor({
      mount: host.current,
      extensions: [colorCode, ...extensions],
      placeholder: 'Start writing',
      onChange: (e) => {
        sync.changed()
        liveRef.current?.changed()
        // Only re-render the header when the properties actually changed
        const raw = e.getFrontmatter()
        if (raw !== lastFm.current) {
          lastFm.current = raw
          setFrontmatter(parseFrontmatter(raw))
        }
        store.plugins.emitEditorChange(e)
      },
      onSelectionChange: () => liveRef.current?.selectionChanged(),
      onComment: (sel) => store.comments.begin(sel),
      onCommentClick: (id) => store.comments.clicked(id),
      // Ask AI in the selection toolbar: the chat's provider and model rewrite the selected text
      ai: {
        enabled: () => store.features.on('ai'),
        rewrite: (req, signal) => askAi(store.ai.config, req, sync.path?.endsWith('.md') ? noteName(sync.path) : null, signal),
      },
      // Send to AI in the selection toolbar: the selected text goes to an assistant the person picks
      sendTo: { enabled: () => store.features.on('ai'), open: (at) => openSendTo(store, at) },
      onOpenLink: (target, opts) => {
        if (opts.peek && store.peekLink(target, sync.path)) return
        void sync.flush().then(() => store.openLink(target))
      },
      // Contents lists and #links: the address follows, so a copied link lands on the heading
      onOpenHeading: (id) => store.router.heading(id),
      linkExists: (target) => !!vault.resolveLink(target, sync.path ?? undefined),
      inlineTitle: () => (sync.path?.endsWith('.md') ? noteName(sync.path) : null),
      noteIcon: (target) => {
        const path = vault.resolveLink(target, sync.path ?? undefined)
        const icon = path ? vault.get(path)?.frontmatter.icon : null
        return typeof icon === 'string' && icon ? icon : null
      },
      // Typing [[ offers notes to link to, and headings after a #
      linkCandidates: () => linkCandidates(vault, store.state.indexVersion, sync.path),
      linkHeadings: (target) => linkHeadings(vault, target, sync.path),
      onCreateNote: (name) => {
        createLinkedNote(vault, name, sync.path).catch((error: unknown) => store.notify(`${name} could not be created. ${error instanceof Error ? error.message : ''}`.trim(), 'error'))
      },
      // The / menu's Page and Template items
      onNewPage: () => void store.newSubpage(),
      onInsertTemplate: () => store.openTemplatePicker('insert'),
      // Copy synced block: an embed of the block, by the shortest name that finds this note
      onCopyBlockLink: (id) => {
        const path = sync.path
        if (!path) return
        const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '')
        const target = vault.resolveLink(name) === path ? name : path.replace(/\.md$/i, '')
        navigator.clipboard.writeText(`![[${target}#^${id}]]`).then(
          () => store.notify('Copied. Paste it into any note to show this block there.'),
          () => store.notify("Couldn't copy to the clipboard", 'error'),
        )
      },
      embedBlock: embedFor(store, () => sync.path),
      embedFile: fileEmbedFor(store, () => sync.path),
      pageTree: pageTreeFor(store, () => sync.path),
      // Components with live data: values read from this device, kept for every note
      liveData,
      // Component buttons that run a plugin's action
      onAction: (address, o) => runPluginAction(store, address, o.owner),
      actionTitle: (address) => pluginActionTitle(store, address),
      collectionChart: collectionChartFor(
        store,
        () => sync.path,
        () => editorRef.current && refreshBlocks(editorRef.current.view),
      ),
      // Markdown inside components (tabs, columns): links open notes, pictures from the vault show
      renderMarkdown: (md, asset) => renderBlocks(parseBlocks(md), { link: (t) => `#hb-link:${encodeURIComponent(t)}`, asset, math: (tex) => esc(tex), webEmbeds: 'link' }),
      resolveAsset: (src, kind) => {
        const resolved = imagePath(src, kind)
        return resolved ? (assetUrlNow(vault, resolved) ?? assetUrl(vault, resolved)) : null
      },
      // A video picks up where you left off, per file in this vault
      videoKey: (src, kind) => {
        const resolved = imagePath(src, kind)
        return resolved ? `${vault.name}\n${resolved}` : null
      },
      // Pinned table columns, per note on this device
      tablePins: {
        get: (key) => (sync.path ? tablePins.get(vault, sync.path, key) : null),
        set: (key, n) => sync.path && tablePins.set(vault, sync.path, key, n),
      },
      imageSizes: {
        get: (src, kind) => {
          const resolved = imagePath(src, kind)
          return resolved ? imageSizes.get(vault, resolved) : null
        },
        set: (src, kind, size) => {
          const resolved = imagePath(src, kind)
          if (resolved) imageSizes.set(vault, resolved, size)
        },
      },
      onFiles: async (files) =>
        Promise.all(
          files.map(async (f) => {
            const notePath = sync.path
            const video = VIDEO_FILE.test(f.name) || (f.type.startsWith('video/') && VIDEO_FILE.test(`.${videoExt(f.type)}`))
            if ((!f.type.startsWith('image/') && !video) || !notePath) return null
            const ext = video ? videoExt(f.type) : f.type.split('/')[1]!.replace('jpeg', 'jpg').replace('svg+xml', 'svg')
            const name = f.name && f.name !== 'image.png' ? f.name : `${video ? 'Video' : 'Pasted image'} ${stamp()}.${ext}`
            try {
              const bytes = new Uint8Array(await f.arrayBuffer())
              const saved = await vault.saveAttachment(notePath, name, bytes)
              // Its size is known from the start, so the picture appears in its final box
              if (!video) await rememberImageSize(vault, saved.path, bytes)
              return { src: saved.link, alt: '' }
            } catch (error) {
              // A full disk or a lost folder: say so, instead of the picture silently not appearing
              store.notify(`${name} could not be saved. ${error instanceof Error ? error.message : ''}`.trim(), 'error')
              return null
            }
          }),
        ),
    })
    ed.view.dom.setAttribute('role', 'textbox')
    ed.view.dom.setAttribute('aria-multiline', 'true')
    // A locked note reads but takes no typing. Read each time, so locking needs no rebuild
    ed.view.setProps({ editable: () => !lockedRef.current })
    editorRef.current = ed
    store.setEditor(ed)
    // re-open the current note in the rebuilt editor
    void Promise.resolve(sync.adopt(ed)).then(() => startLive())
    const onHide = () => void sync.flush()
    addEventListener('beforeunload', onHide)
    addEventListener('pagehide', onHide)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      stopLive()
      void sync.flush()
      removeEventListener('beforeunload', onHide)
      removeEventListener('pagehide', onHide)
      document.removeEventListener('visibilitychange', onHide)
      ed.destroy()
      if (editorRef.current === ed) editorRef.current = null
      store.setEditor(null)
    }
    // Runs on these dependencies only, on purpose
  }, [extensionsVersion])

  // Notes changed somewhere: charts drawn from collections catch up, a moment later
  useEffect(() => {
    const t = setTimeout(() => editorRef.current && refreshBlocks(editorRef.current.view), 300)
    return () => clearTimeout(t)
  }, [indexVersion])

  // Load the active note. A layout effect, so the note the app opens with is in the first frame, not one after
  useLayoutEffect(() => {
    let cancelled = false
    const ed = editorRef.current
    if (path && ed) {
      const shown = (md: string) => {
        ed.view.dom.setAttribute('aria-label', `Note: ${path.split('/').pop()!.replace(/\.md$/, '')}`)
        lastFm.current = ed.getFrontmatter()
        setFrontmatter(parseFrontmatter(lastFm.current))
        store.set({ scrolled: false })
        store.plugins.emitEditorChange(ed)
        document.querySelector('.h-scroll')?.scrollTo({ top: 0 })
        // A page made just now: its title is ready to type over. Any other empty note: write
        if (store.state.titleFocus === path) {
          store.set({ titleFocus: null })
          // Once the title shows this note's name
          requestAnimationFrame(() => {
            const title = host.current?.closest('.h-page')?.querySelector<HTMLTextAreaElement>('.h-inline-title')
            if (!title) return ed.focus('start')
            title.focus()
            title.select()
          })
        } else if (!md.trim()) ed.focus('start')
        startLive()
      }
      // Read while the vault opened: shown in this frame
      const ready = store.takeOpening(path)
      // Already showing this note (e.g. just renamed): nothing to reload, but the room follows the new name
      if (sync.holds(path, ed)) startLive()
      else if (ready !== null && sync.show(path, ed, ready)) shown(ready)
      else
        sync
          .load(path, ed)
          .then((md) => {
            if (!cancelled && md !== null) shown(md)
          })
          .catch((error: unknown) => {
            if (!cancelled) store.notify(`This note could not be opened. ${error instanceof Error ? error.message : ''}`.trim(), 'error')
          })
    }
    return () => {
      cancelled = true
      // Leave the room before the next note is loaded into this editor
      stopLive()
    }
    // Runs on these dependencies only, on purpose
  }, [path])

  // Sync came on (signed in, vault linked or unlocked): join the open note's room
  useEffect(() => {
    if (cloudOn && remoteId) startLive()
    else stopLive()
    // Runs on these dependencies only, on purpose
  }, [cloudOn, remoteId])

  // Links to notes that were just created (or deleted) update their style
  const tree = useAppState((s) => s.tree)
  // Before paint, so a link never shows its old style for a frame
  useLayoutEffect(() => {
    const dom = editorRef.current?.view.dom
    if (!dom) return
    for (const el of dom.querySelectorAll<HTMLElement>('.h-wikilink[data-target]')) {
      el.classList.toggle('unresolved', !vault.resolveLink(el.dataset.target!, sync.path ?? undefined))
    }
  }, [tree, vault, sync])

  // Spellcheck preference, on the rebuilt editor before it paints
  useLayoutEffect(() => {
    editorRef.current?.view.dom.setAttribute('spellcheck', String(prefs.spellcheck))
  }, [prefs.spellcheck, extensionsVersion])

  // A press in the page's empty space under the text (around the editor, above the linked mentions) starts a
  // new line after the last block, as a click below the text does in any notes app. The editor's own space
  // under its last block does the same (lineBelowPlugin)
  useEffect(() => {
    const page = host.current?.closest<HTMLElement>('.h-page')
    if (!page) return
    const down = (e: MouseEvent) => {
      const ed = editorRef.current
      if (!ed || e.button !== 0 || e.shiftKey || !ed.view.editable) return
      if (e.target !== host.current && e.target !== page) return
      const r = ed.view.dom.getBoundingClientRect()
      const mentions = page.querySelector('.h-backlinks')
      if (e.clientY <= r.bottom || (mentions && e.clientY >= mentions.getBoundingClientRect().top)) return
      e.preventDefault()
      ed.focus('below')
    }
    page.addEventListener('mousedown', down)
    return () => page.removeEventListener('mousedown', down)
  }, [path])

  // Top bar shows the title once the header scrolls away
  useEffect(() => {
    const el = headerRef.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => store.set({ scrolled: !e!.isIntersecting }), { rootMargin: '-44px 0px 0px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [store, path])

  const meta = path ? vault.get(path) : undefined
  const backlinks = useMemo(() => (path ? vault.backlinks(path) : []), [path, vault, indexVersion])
  const props = Object.entries(frontmatter).filter(listedProp)
  const locked = frontmatter.locked === true
  // The editor asks on every update. Tell it the answer changed, and tell the top bar
  useLayoutEffect(() => {
    lockedRef.current = locked
    editorRef.current?.view.setProps({})
    store.set({ activeLocked: locked })
  }, [locked, store, extensionsVersion])
  const icon = typeof frontmatter.icon === 'string' ? frontmatter.icon : null
  const coverRaw = typeof frontmatter.cover === 'string' ? frontmatter.cover : typeof frontmatter.banner === 'string' ? frontmatter.banner : null
  const coverY = typeof frontmatter.cover_y === 'number' ? frontmatter.cover_y : 0.5
  const width = pageWidth(frontmatter.width)

  return (
    <div className={`h-note ${locked ? 'is-locked' : ''}`}>
      <div className={`h-scroll ${coverRaw ? 'has-cover' : ''}`}>
        {coverRaw && path && <Cover value={coverRaw} y={coverY} path={path} />}
        <div className="h-page" style={width ? ({ '--h-measure': width } as CSSProperties) : undefined}>
          <div ref={headerRef} className={`h-page-header ${icon ? 'has-icon' : ''} ${coverRaw ? 'has-cover' : ''}`}>
            {icon && path && <PageIcon icon={icon} path={path} />}
            {path && !locked && <HeaderControls path={path} hasIcon={!!icon} hasCover={!!coverRaw} />}
            {path && <LivePeers path={path} />}
          </div>
          {path?.endsWith('.md') && <InlineTitle path={path} locked={locked} editor={getEditor} />}
          {path?.endsWith('.md') && <Properties key={path} path={path} props={props} locked={locked} />}
          <div ref={host} className="h-editor-host" />
          {backlinks.length > 0 && (
            <section className="h-backlinks" aria-labelledby="h-backlinks-title" id="h-backlinks">
              <h2 id="h-backlinks-title">
                <Icon name="link" size={13} /> {backlinks.length} linked {backlinks.length === 1 ? 'mention' : 'mentions'}
              </h2>
              <div className="h-backlink-list">
                {backlinks.map(({ note }) => {
                  const name = meta?.name ?? ''
                  const line = name ? note.text.split('\n').find((l) => l.includes(name)) : undefined
                  const sub = line ? line.trim().slice(0, 80) : note.folder
                  return (
                    <button type="button" key={note.path} className="h-backlink" onClick={() => store.open(note.path)}>
                      <span className="h-backlink-icon" aria-hidden>
                        {typeof note.frontmatter.icon === 'string' ? <span className="h-emoji">{note.frontmatter.icon}</span> : <Icon name="file" size={15} />}
                      </span>
                      <span className="h-backlink-title">{note.title}</span>
                      {sub && <span className="h-backlink-path">{sub}</span>}
                    </button>
                  )
                })}
              </div>
            </section>
          )}
          {!meta && path && <p className="h-panel-empty">This note could not be found.</p>}
        </div>
      </div>
      <PageOutline editor={getEditor} path={path} />
      <LinkPreview host={host} from={getPath} />
    </div>
  )
}

const noteName = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '')

/**
 * The note's name as its title, like Notion's, for a note that doesn't start
 * with a `# heading` of its own (then the heading is its title, and this hides).
 * Typing in it renames the file, and links follow.
 */
function InlineTitle({ path, locked, editor }: { path: string; locked: boolean; editor: () => Editor | null }) {
  const store = useStore()
  const name = noteName(path)
  const [value, setValue] = useState(name)
  // Another note, or this one renamed: show its name. By path, not name: a subpage is often "Untitled" like its parent
  const [shown, setShown] = useState({ path, name })
  if (shown.path !== path || shown.name !== name) {
    setShown({ path, name })
    setValue(name)
  }
  // The title being typed, and the note it belongs to. The note can change before the field loses the focus
  // (a swipe back), and the new title must go to the note it was typed for, never the one open then
  const typed = useRef<{ path: string; value: string } | null>(null)
  const ref = useRef<HTMLTextAreaElement>(null)
  useAutosize(ref, value)
  // Up from the note's first line lands here
  useEffect(() => {
    const host = ref.current?.closest('.h-page')
    const up = () => ref.current?.focus()
    host?.addEventListener('hatch:to-title', up)
    return () => host?.removeEventListener('hatch:to-title', up)
  }, [])
  /** On to the note's first line */
  const toNote = () => editor()?.focus('start')
  const commit = () => {
    const t = typed.current
    typed.current = null
    if (!t) return
    const next = t.value.replace(/\s+/g, ' ').trim()
    if (!next || next === noteName(t.path)) return t.path === path ? setValue(name) : undefined
    void store.renameNote(t.path, next, { undo: true })
  }
  // Left for another note while typing its title: rename the note it was typed for
  const commitRef = useRef(commit)
  commitRef.current = commit
  useEffect(() => () => commitRef.current(), [path])
  return (
    <div className="h-inline-title-box">
      <h1>
        <textarea
          ref={ref}
          className="h-inline-title"
          aria-label="Title"
          rows={1}
          spellCheck={false}
          readOnly={locked}
          value={value}
          placeholder="Untitled"
          onChange={(e) => {
            const v = e.target.value.replace(/\n/g, '')
            setValue(v)
            typed.current = { path, value: v }
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (isImeKey(e)) return
            if (e.key === 'Escape') {
              typed.current = null
              setValue(name)
              requestAnimationFrame(() => editor()?.view.focus())
            } else if (e.key === 'Enter' || (e.key === 'ArrowDown' && e.currentTarget.selectionStart === e.currentTarget.value.length)) {
              e.preventDefault()
              toNote()
            }
          }}
        />
      </h1>
    </div>
  )
}

/** A dropped video's file ending, from its type: video/quicktime is .mov */
const videoExt = (type: string) => ({ 'video/quicktime': 'mov', 'video/x-m4v': 'm4v', 'video/ogg': 'ogv' })[type] ?? type.split('/')[1] ?? 'mp4'

function PageIcon({ icon, path }: { icon: string; path: string }) {
  const store = useStore()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  return (
    <>
      <button type="button" className="h-page-icon" aria-label="Change icon" aria-haspopup="dialog" onClick={(e) => setAnchor(e.currentTarget)}>
        <span className="h-emoji">{icon}</span>
      </button>
      {anchor && <IconPicker anchor={anchor} onClose={() => setAnchor(null)} onPick={(v) => void store.setNoteIcon(path, v)} />}
    </>
  )
}

/** The note's ... button in the top bar, where a picker asked for from its menu opens */
const noteActionsButton = () => document.querySelector<HTMLElement>('.h-topbar [aria-label="Note actions"]')

function HeaderControls({ path, hasIcon, hasCover }: { path: string; hasIcon: boolean; hasCover: boolean }) {
  const store = useStore()
  const [iconAnchor, setIconAnchor] = useState<HTMLElement | null>(null)
  const [coverAnchor, setCoverAnchor] = useState<HTMLElement | null>(null)
  // The phone app asks from the note's menu (Chrome.tsx), and the picker opens by that menu's button
  useEffect(() => {
    const ask = (e: Event) => {
      const what = (e as CustomEvent<string>).detail
      const at = noteActionsButton()
      if (!at) return
      // Add or change: the same pickers. The phone has no Change cover on the picture, nor hover on the icon
      if (what === 'icon') setIconAnchor(at)
      if (what === 'cover') setCoverAnchor(at)
    }
    addEventListener('hatch:page-header', ask)
    return () => removeEventListener('hatch:page-header', ask)
  }, [])
  const pickers = (
    <>
      {iconAnchor && <IconPicker anchor={iconAnchor} allowRemove={hasIcon} onClose={() => setIconAnchor(null)} onPick={(v) => void store.setNoteIcon(path, v)} />}
      {coverAnchor && <CoverPicker anchor={coverAnchor} path={path} onClose={() => setCoverAnchor(null)} />}
    </>
  )
  if (hasIcon && hasCover) return pickers
  return (
    <div className="h-header-controls">
      {!hasIcon && (
        <button type="button" className="h-ghost-btn" aria-haspopup="dialog" onClick={(e) => setIconAnchor(e.currentTarget)}>
          <Icon name="smile" size={14} /> Add icon
        </button>
      )}
      {!hasCover && (
        <button type="button" className="h-ghost-btn" aria-haspopup="dialog" onClick={(e) => setCoverAnchor(e.currentTarget)}>
          <Icon name="image" size={14} /> Add cover
        </button>
      )}
      {pickers}
    </div>
  )
}

function Cover({ value, y, path }: { value: string; y: number; path: string }) {
  const store = useStore()
  const vault = useAppState((s) => s.vault)!
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [repositioning, setRepositioning] = useState(false)
  const [pos, setPos] = useDraft(y)
  const gradient = value.startsWith('gradient:') ? COVER_GRADIENTS[value.slice(9)] : undefined

  const direct = !gradient && /^(https?|data):/.test(value) ? value : null
  const resolved = gradient || direct ? null : vault.resolveLink(value.replace(/^\[\[|\]\]$/g, ''), path)
  const loaded = useAssetUrl(vault, resolved)
  const url = direct ?? loaded

  const save = (v: number) => void store.setNoteProperty(path, 'cover_y', Math.round(v * 100) / 100)
  const drag = useRef<{ startY: number; startPos: number; h: number } | null>(null)

  return (
    <div
      className={`h-cover ${repositioning ? 'repositioning' : ''}`}
      style={gradient ? { background: gradient } : undefined}
      tabIndex={repositioning ? 0 : undefined}
      {...(repositioning
        ? {
            role: 'slider',
            'aria-label': 'Cover position',
            'aria-description': 'Up and down arrows move it. Enter saves, Escape cancels.',
            'aria-orientation': 'vertical' as const,
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            'aria-valuenow': Math.round(pos * 100),
            'aria-valuetext': `${Math.round(pos * 100)}% from the top`,
          }
        : {})}
      onKeyDown={(e) => {
        if (!repositioning) return
        const step = e.shiftKey ? 0.1 : 0.02
        if (e.key === 'ArrowUp') setPos((p) => Math.max(0, p - step))
        else if (e.key === 'ArrowDown') setPos((p) => Math.min(1, p + step))
        else if (e.key === 'Enter') {
          save(pos)
          setRepositioning(false)
        } else if (e.key === 'Escape') {
          setPos(y)
          setRepositioning(false)
        } else return
        e.preventDefault()
      }}
      onPointerDown={(e) => {
        if (!repositioning) return
        drag.current = { startY: e.clientY, startPos: pos, h: e.currentTarget.clientHeight }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d) return
        setPos(Math.max(0, Math.min(1, d.startPos - (e.clientY - d.startY) / (d.h * 2))))
      }}
      onPointerUp={() => {
        drag.current = null
      }}
    >
      {url && <img src={url} alt="" draggable={false} style={{ objectPosition: `50% ${pos * 100}%` }} />}
      {repositioning ? (
        <div className="h-cover-hint">
          Drag or use arrow keys
          <Button variant="on-image" size="sm" onClick={() => (save(pos), setRepositioning(false))}>
            Save
          </Button>
          <Button variant="on-image" size="sm" onClick={() => (setPos(y), setRepositioning(false))}>
            Cancel
          </Button>
        </div>
      ) : (
        <div className="h-cover-actions">
          <Button variant="on-image" size="sm" aria-haspopup="dialog" onClick={(e) => setAnchor(e.currentTarget)}>
            Change cover
          </Button>
          {!gradient && (
            <Button
              variant="on-image"
              size="sm"
              onClick={(e) => {
                setRepositioning(true)
                const el = e.currentTarget.closest<HTMLElement>('.h-cover')
                requestAnimationFrame(() => el?.focus())
              }}
            >
              Reposition
            </Button>
          )}
          <Button
            variant="on-image"
            size="sm"
            onClick={() => {
              void store.setNoteProperty(path, 'cover', undefined).then(() => store.setNoteProperty(path, 'cover_y', undefined))
            }}
          >
            Remove
          </Button>
        </div>
      )}
      {anchor && <CoverPicker anchor={anchor} path={path} onClose={() => setAnchor(null)} />}
    </div>
  )
}

/** Who else has this note open, and a word on how saving works while they do */
function LivePeers({ path }: { path: string }) {
  const live = useAppState((s) => s.live)
  return <LivePeerList view={live && live.path === path ? live : null} />
}
