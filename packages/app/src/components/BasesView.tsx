import { type BaseDoc, BaseParseError, parseBase, runView, findCollection, newItemSeed, viewTemplate, serializeBase, updateView, views as viewsOf } from '@hatch/bases'
import type { FrontmatterValue } from '@hatch/markdown'
import { vaultFiles } from '../vaultFiles.ts'
import { basename, type Vault } from '@hatch/vault'
import { Component, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useAppState, useStore } from '../store.ts'
import { useResetOn } from '../hooks.ts'
import { Icon } from './Icon.tsx'
import { Spinner } from './ui.tsx'
import { iconFor } from './bases/viewTypes.ts'
import { SourceEditor } from './bases/SourceEditor.tsx'
import { Toolbar } from './bases/Toolbar.tsx'
import { Results } from './bases/Results.tsx'

/**
 * Obsidian Bases (.base files): table, cards and list views over the notes
 * in a vault, with filters, formulas, sorting and grouping. The file is the
 * source of truth. Settings Hatch doesn't know are kept. Editing a cell
 * changes the note's property, never the base.
 */

const SAVE_MS = 400
const POLL_MS = 2000
/** A base that breaks while showing (a bug, an odd file) shows the reason and its YAML, not a blank window */
class BaseBoundary extends Component<{ path: string; vault: Vault; children: ReactNode }, { error: string | null; text: string | null }> {
  state = { error: null as string | null, text: null as string | null }
  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
  componentDidCatch() {
    void this.props.vault.read(this.props.path).then(
      (text) => this.setState({ text }),
      () => this.setState({ text: '' }),
    )
  }
  render() {
    if (this.state.error === null) return this.props.children
    if (this.state.text === null) return <div className="h-base" aria-busy="true" />
    return (
      <SourceEditor
        title={basename(this.props.path).replace(/\.base$/, '')}
        text={this.state.text}
        problem={`Hatch couldn't show it (${this.state.error})`}
        onCancel={null}
        read={() => this.props.vault.read(this.props.path)}
        onSave={async (text) => {
          parseBase(text)
          await this.props.vault.write(this.props.path, text)
          this.setState({ error: null, text: null })
        }}
      />
    )
  }
}

export function BasesView() {
  const vault = useAppState((s) => s.vault)!
  const path = useAppState((s) => s.activePath)!
  return (
    <BaseBoundary key={path} path={path} vault={vault}>
      <BaseScreen />
    </BaseBoundary>
  )
}

/**
 * A collection written in a note as a ```base block, the way Obsidian embeds
 * them. Changes to its views go back into the block's text.
 */
export function CollectionEmbed({ src, notePath, onEditSource, view: startView, title }: { src: string; notePath: string; onEditSource?(): void; view?: string; title?: ReactNode }) {
  const store = useStore()
  const vault = useAppState((s) => s.vault)
  const indexVersion = useAppState((s) => s.indexVersion)
  const [viewIndex, setViewIndex] = useState(() => {
    if (!startView) return 0
    try {
      return Math.max(
        0,
        viewsOf(parseBase(src)).findIndex((v) => v.name.toLowerCase() === startView.toLowerCase()),
      )
    } catch {
      return 0
    }
  })
  const [status, setStatus] = useState('')
  const parsed = useMemo(() => {
    try {
      return { doc: parseBase(src), error: null }
    } catch (e) {
      return { doc: null, error: e instanceof Error ? e.message : String(e) }
    }
  }, [src])
  const files = useMemo(() => (vault ? vaultFiles(vault, indexVersion) : []), [vault, indexVersion])
  // Sorting here is for this look only: the person's YAML is never rewritten by a click
  const [local, setLocal] = useState<BaseDoc | null>(null)
  useResetOn(src, () => setLocal(null))
  const doc = local ?? parsed.doc
  const allViews = useMemo(() => (doc ? viewsOf(doc) : []), [doc])
  const vi = Math.min(viewIndex, Math.max(0, allViews.length - 1))
  const result = useMemo(() => {
    if (!doc || !vault) return null
    return runView(doc, vi, {
      files,
      self: files.find((f) => f.path === notePath) ?? null,
      resolve: (t, from) => vault.resolveLink(t, from),
      backlinks: (p) => vault.backlinks(p).map((b) => b.note.path),
    })
  }, [doc, vi, files, vault, notePath])
  // A note can open on a later view (![[Books.base#Chart]]): on a phone its tab may start out of sight, so bring it in
  const tabs = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const t = tabs.current
    const sel = t?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!t || !sel) return
    const box = t.getBoundingClientRect()
    const r = sel.getBoundingClientRect()
    if (r.right > box.right) t.scrollLeft += r.right - box.right
    else if (r.left < box.left) t.scrollLeft -= box.left - r.left
  }, [vi, allViews.length])
  if (!vault) return null
  if (parsed.error || !doc || !result)
    return (
      <div className="h-base-embed h-base-embed-error" role="note">
        <Icon name="alert" size={15} /> This collection can't be read: {parsed.error}
      </div>
    )
  const change = (fn: (d: BaseDoc) => BaseDoc) => setLocal(fn(doc))
  const patchView = (patch: Record<string, unknown>) => change((d) => updateView(d, vi, patch as never))
  const newItem = (extra?: Record<string, FrontmatterValue>) => {
    const seed = newItemSeed(doc, vi)
    void store.newCollectionItem(notePath, { ...seed, properties: { ...seed.properties, ...extra } }, viewTemplate(doc, vi))
  }
  return (
    <div className="h-base h-base-embed">
      <div className="h-base-embed-bar">
        {title}
        {allViews.length > 1 ? (
          <div ref={tabs} className="h-base-tabs" role="tablist" aria-label="Views">
            {allViews.map((v, i) => (
              <button type="button" key={i} role="tab" aria-selected={i === vi} tabIndex={i === vi ? 0 : -1} className="h-base-tab" onClick={() => setViewIndex(i)}>
                <Icon name={iconFor(v.type)} size={14} />
                <span>{v.name}</span>
              </button>
            ))}
          </div>
        ) : (
          <span className="h-base-embed-name">
            <Icon name={iconFor(allViews[vi]?.type ?? 'table')} size={14} /> {allViews[vi]?.name ?? 'Collection'}
          </span>
        )}
        <span className="h-base-count">{result.rows.length === 1 ? '1 result' : `${result.rows.length} results`}</span>
        {onEditSource && (
          <button type="button" className="h-icon-btn" aria-label="Edit the collection's YAML" data-tip="Edit YAML" onClick={onEditSource}>
            <Icon name="edit" size={14} />
          </button>
        )}
      </div>
      {result.errors.length > 0 && (
        <div className="h-base-errors" role="alert">
          <Icon name="alert" size={15} />
          <ul>
            {result.errors.slice(0, 3).map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      <div role="tabpanel" aria-label={allViews[vi]?.name}>
        <Results key={vi} doc={doc} result={result} vault={vault} onChange={change} onPatchView={patchView} onAnnounce={setStatus} onNew={newItem} />
      </div>
      <div className="h-visually-hidden" role="status" aria-live="polite">
        {status}
      </div>
    </div>
  )
}

/** ![[Books.base]] or ![[Books.base#View]] in a note: the collection file, drawn in place */
export function CollectionFileEmbed({ target, notePath }: { target: string; notePath: string }) {
  const store = useStore()
  const vault = useAppState((s) => s.vault)
  const indexVersion = useAppState((s) => s.indexVersion)
  const [file, hash] = target.split('|')[0]!.split('#') as [string, string | undefined]
  const path = vault ? findCollection(vault, file, notePath) : null
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    if (!vault || !path) return
    let live = true
    void vault.fs.readText(path).then(
      (t) => live && setText(t),
      () => live && setText(''),
    )
    return () => {
      live = false
    }
  }, [vault, path, indexVersion])
  if (!vault) return null
  if (!path) return <div className="h-base-embed h-base-embed-error">No collection called {file}</div>
  if (text === null)
    return (
      <div className="h-base-embed h-base-embed-loading h-wait">
        <Spinner /> Loading collection
      </div>
    )
  const name = (
    <button type="button" className="h-ghost-btn h-base-embed-open" onClick={() => store.open(path)} data-tip="Open the collection">
      <Icon name="base" size={14} /> {basename(path).replace(/\.base$/, '')}
    </button>
  )
  return <CollectionEmbed src={text} notePath={notePath} view={hash} title={name} />
}

function BaseScreen() {
  const store = useStore()
  const vault = useAppState((s) => s.vault)!
  const path = useAppState((s) => s.activePath)!
  const indexVersion = useAppState((s) => s.indexVersion)
  const [doc, setDoc] = useState<BaseDoc | null>(null)
  /** The file can't be read as a base: show why, and never save over it */
  const [broken, setBroken] = useState<string | null>(null)
  const [viewIndex, setViewIndex] = useState(0)
  const [source, setSource] = useState(false)
  const [status, setStatus] = useState('')
  const lastText = useRef('')
  const docRef = useRef<BaseDoc | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saving = useRef(false)
  /** A move is under way: no save until it is done */
  const held = useRef(false)
  const pathRef = useRef(path)
  /** Only edits made here are saved: opening a base never rewrites it */
  const dirty = useRef(false)
  docRef.current = doc

  const flush = useCallback(async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = null
    if (held.current) return
    const d = docRef.current
    if (!d || !dirty.current) return
    const text = serializeBase(d)
    if (text === lastText.current) {
      dirty.current = false
      return
    }
    saving.current = true
    store.set({ saveState: 'saving' })
    try {
      await vault.write(pathRef.current, text)
      lastText.current = text
      if (docRef.current === d) dirty.current = false
      store.set({ saveState: 'saved' })
    } catch (e) {
      store.set({ saveState: 'error', error: `Couldn't save the collection: ${(e as Error).message}` })
      if (!saveTimer.current) saveTimer.current = setTimeout(() => void flush(), 3000)
    } finally {
      saving.current = false
    }
  }, [store, vault])

  const change = useCallback(
    (fn: (d: BaseDoc) => BaseDoc) => {
      const d = docRef.current
      if (!d) return
      const next = fn(d)
      docRef.current = next
      dirty.current = true
      setDoc(next)
      if (saveTimer.current) clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(() => void flush(), SAVE_MS)
    },
    [flush],
  )

  const take = useCallback((text: string) => {
    lastText.current = text
    dirty.current = false
    try {
      const d = parseBase(text)
      setBroken(null)
      setDoc(d)
      return true
    } catch (e) {
      setBroken(e instanceof BaseParseError ? e.message : String(e))
      setDoc(null)
      return false
    }
  }, [])

  // Another collection opened: start from nothing while it loads
  useResetOn(path, () => {
    setDoc(null)
    setBroken(null)
    setSource(false)
    setViewIndex(store.platform.settings.get<number>(`base-view:${path}`, 0))
  })
  useEffect(() => {
    let cancelled = false
    pathRef.current = path
    lastText.current = ''
    dirty.current = false
    docRef.current = null
    vault
      .read(path)
      .then((text) => !cancelled && take(text))
      .catch((e) => !cancelled && setBroken(`Couldn't open this collection: ${(e as Error).message}`))
    store.registerSync({
      flush,
      retarget: (from, to) => {
        if (from !== pathRef.current) return
        if (to) pathRef.current = to
        else {
          // Deleted elsewhere: let it go, and never write it back
          if (saveTimer.current) clearTimeout(saveTimer.current)
          saveTimer.current = null
          dirty.current = false
          docRef.current = null
        }
      },
      holds: (p) => p === pathRef.current && !!saveTimer.current,
      hold: () => {
        const saved = flush()
        held.current = true
        return saved
      },
      release: () => {
        held.current = false
        void flush()
      },
      applyExternal: (p, text) => {
        if (p !== pathRef.current) return false
        if (saveTimer.current) clearTimeout(saveTimer.current)
        saveTimer.current = null
        return take(text)
      },
    })
    // Reading never rejects (a failed read counts as no change), so nothing waits on this
    const check = async () => {
      if (saveTimer.current || saving.current || held.current || document.hidden) return
      const before = lastText.current
      const disk = await vault.read(pathRef.current).catch(() => null)
      // Closed while reading: the answer belongs to a view that's gone
      if (cancelled) return
      if (disk === null || disk === lastText.current || saveTimer.current || saving.current || before !== lastText.current) return
      take(disk)
    }
    const poll = setInterval(() => void check(), POLL_MS)
    return () => {
      cancelled = true
      clearInterval(poll)
      // Closing never drops edits, even mid-move
      held.current = false
      void flush()
      store.registerSync(null)
    }
    // Runs on these dependencies only, on purpose
  }, [path, vault])

  const files = useMemo(() => vaultFiles(vault, indexVersion), [vault, indexVersion])
  const allViews = useMemo(() => (doc ? viewsOf(doc) : []), [doc])
  const vi = Math.min(viewIndex, Math.max(0, allViews.length - 1))
  const result = useMemo(() => {
    if (!doc) return null
    const self = files.find((f) => f.path === path) ?? null
    return runView(doc, vi, {
      files,
      self,
      resolve: (t, from) => vault.resolveLink(t, from),
      backlinks: (p) => vault.backlinks(p).map((b) => b.note.path),
    })
  }, [doc, vi, files, vault, path])

  const pickView = (i: number) => {
    setViewIndex(i)
    store.platform.settings.set(`base-view:${path}`, i)
  }
  const patchView = (patch: Record<string, FrontmatterValue | undefined | Record<string, unknown>>) => change((d) => updateView(d, vi, patch as never))
  const newItem = (extra?: Record<string, FrontmatterValue>) => {
    if (!doc) return
    const seed = newItemSeed(doc, vi)
    void flush().then(() => store.newCollectionItem(path, { ...seed, properties: { ...seed.properties, ...extra } }, viewTemplate(doc, vi)))
  }

  const title = basename(path).replace(/\.base$/, '')

  if (source || (broken && doc === null && lastText.current)) {
    return (
      <SourceEditor
        title={title}
        text={lastText.current}
        problem={broken}
        onCancel={broken ? null : () => setSource(false)}
        read={() => vault.read(pathRef.current)}
        onSave={async (text) => {
          parseBase(text)
          await vault.write(pathRef.current, text)
          take(text)
          setSource(false)
          setStatus('Saved')
        }}
      />
    )
  }

  return (
    <div className="h-base" aria-busy={!doc && !broken}>
      <div className="h-base-head">
        <Icon name="base" size={18} />
        <h1>{title}</h1>
        {doc && result && (
          <button type="button" className="h-btn primary h-base-new" onClick={() => newItem()} data-tip="A new note that matches this view">
            <Icon name="plus" size={14} /> New
          </button>
        )}
      </div>
      <div className="h-visually-hidden" role="status" aria-live="polite">
        {status}
      </div>
      {broken && (
        <div className="h-base-broken" role="alert">
          <Icon name="alert" size={15} /> {broken}
        </div>
      )}
      {doc && result && (
        <>
          <Toolbar
            doc={doc}
            views={allViews}
            index={vi}
            result={result}
            files={files}
            onPick={pickView}
            onChange={change}
            onPatchView={patchView}
            onSource={() => void flush().then(() => setSource(true))}
            onAnnounce={setStatus}
          />
          {result.errors.length > 0 && (
            <div className="h-base-errors" role="alert">
              <Icon name="alert" size={15} />
              <ul>
                {result.errors.slice(0, 5).map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </div>
          )}
          <div id="h-base-panel" role="tabpanel" aria-labelledby={`h-base-tab-${vi}`} className="h-base-panel">
            <Results key={`${path}:${vi}`} doc={doc} result={result} vault={vault} onChange={change} onPatchView={patchView} onAnnounce={setStatus} onNew={newItem} />
          </div>
        </>
      )}
    </div>
  )
}
