import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import type { FileVersion } from '@hatch/sync'
import { DiffView, diffIsEmpty, type FoldedDiff, noteDiff } from './components/DiffView.tsx'
import { Confirm, Spinner } from './components/ui.tsx'
import { changeSummary, relativeTime, sizeChange, type Version } from './history.ts'
import { Icon } from './components/Icon.tsx'
import { historyGroups } from './historyPanel.tsx'
import { useResetOn } from './hooks.ts'
import type { Store } from './store.ts'

/** The History panel's screen. Loaded after the app is up (deferred.ts); the panel and its groups are in historyPanel.tsx */

function copyText(store: Store, text: string) {
  navigator.clipboard.writeText(text).then(
    () => store.notify('Copied that version as Markdown.'),
    () => store.notify('Couldn’t copy. Your browser blocked the clipboard.', 'error'),
  )
}

/** Re-render once a minute so "5 min ago" stays true */
function useMinuteTick() {
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 60_000)
    return () => clearInterval(t)
  }, [])
}

/** An agent's name as people know it, from the name its MCP client gives ("claude-code" is Claude Code) */
export function agentLabel(name: string): string {
  const n = name.toLowerCase()
  if (n.includes('claude')) return n.includes('desktop') || n === 'claude-ai' ? 'Claude' : 'Claude Code'
  if (n.includes('codex')) return 'Codex'
  if (n.includes('cursor')) return 'Cursor'
  if (n.includes('antigravity') || /(^|[^a-z])agy([^a-z]|$)/.test(n)) return 'Antigravity'
  if (n.includes('grok')) return 'Grok'
  if (n.includes('gemini')) return 'Gemini'
  return name.slice(0, 40)
}

export function HistoryPanel({ store }: { store: Store }) {
  const path = useSyncExternalStore(store.subscribe, () => store.activeFile())
  const extra = useSyncExternalStore(historyGroups(store).subscribe, historyGroups(store).all)
  // Read again whenever the history changes: it turns true the first time the store is used
  useSyncExternalStore(store.history.subscribe, store.history.getRevision)
  return (
    <div className="h-history">
      {store.history.temporary && (
        <p className="h-help h-history-temporary" role="status">
          Versions are kept only until you close Hatch on this device.
        </p>
      )}
      {path?.endsWith('.md') ? <LocalVersions store={store} path={path} /> : <p className="h-panel-empty">{path ? 'History is kept for notes.' : 'Open a note to see its history.'}</p>}
      {path?.endsWith('.md') && <SharedVersions store={store} path={path} />}
      {extra.map((g) => (
        <div key={g.id}>{g.render()}</div>
      ))}
      <DeletedNotes store={store} />
    </div>
  )
}

function LocalVersions({ store, path }: { store: Store; path: string }) {
  const history = store.history
  const revision = useSyncExternalStore(history.subscribe, history.getRevision)
  const [versions, setVersions] = useState<Version[] | null>(() => history.peek(path))
  const [open, setOpen] = useState<{ id: number; path: string; text: string | null; diff: FoldedDiff } | null>(null)
  const [confirm, setConfirm] = useState(false)
  // What each version changed, in words, once its text is read. Until then the size change shows
  const [summaries, setSummaries] = useState<Map<number, string | null>>(() => new Map())
  const labelId = useId()
  useMinuteTick()

  useEffect(() => {
    if (!versions?.length) return
    let live = true
    void (async () => {
      const texts = await Promise.all(versions.slice(0, 40).map((v) => history.text(v.id)))
      const next = new Map<number, string | null>()
      versions.slice(0, 40).forEach((v, i) => {
        const now = texts[i]
        const before = i + 1 < texts.length ? texts[i + 1] : undefined
        if (now != null && before != null) next.set(v.id, changeSummary(before, now))
      })
      if (live) setSummaries(next)
    })()
    return () => {
      live = false
    }
  }, [history, versions])

  useResetOn(path, () => {
    setVersions(history.peek(path))
    setOpen(null)
  })
  useEffect(() => {
    let live = true
    // Anything saved a moment ago is recorded before the list is read
    void history
      .flush()
      .then(() => history.list(path))
      .then((r) => live && setVersions(r))
    return () => {
      live = false
    }
  }, [history, path, revision])

  const show = async (v: Version) => {
    if (open?.id === v.id) return setOpen(null)
    const then = await history.text(v.id)
    await store.flushActive()
    const now = (await store.state.vault?.read(path).catch(() => '')) ?? ''
    // The person may have switched notes while this loaded
    if (store.activeFile() !== path) return
    setOpen({ id: v.id, path, text: then, diff: then === null ? [] : noteDiff(then, now) })
  }

  return (
    <section className="h-history-group h-history-local" aria-labelledby={labelId}>
      <h3 className="h-history-label" id={labelId}>
        On this device
      </h3>
      {!versions && (
        <p className="h-panel-empty h-wait">
          <Spinner /> Loading history
        </p>
      )}
      {versions && !versions.length && <p className="h-panel-empty">No earlier versions yet. Hatch keeps one every few minutes while you write.</p>}
      <ol className="h-history-list">
        {versions?.map((v, i) => (
          <li key={v.id}>
            <button type="button" className="h-history-item" aria-expanded={open?.id === v.id} onClick={() => void show(v)}>
              <span className="h-history-when" data-tip={new Date(v.at).toLocaleString()}>
                {relativeTime(v.at)}
              </span>
              <span className="h-history-what">
                {v.label && <span className="h-badge h-history-badge">{v.label}</span>}
                {summaries.get(v.id) ?? sizeChange(v.size, versions[i + 1]?.size ?? null)}
              </span>
              <Icon name="chevron" size={14} className="h-history-chevron" />
            </button>
            {open?.id === v.id && (
              <div className="h-history-open">
                {open.text === null ? (
                  <p className="h-help">This version is no longer kept.</p>
                ) : diffIsEmpty(open.diff) ? (
                  <>
                    <p className="h-help">Same as the note now.</p>
                    <div className="h-history-actions">
                      <button type="button" className="h-btn" onClick={() => copyText(store, open.text!)}>
                        Copy
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="h-help">Changes since then: removed lines are from this version, added lines are in the note now.</p>
                    <DiffView diff={open.diff} label="Changes since this version" />
                    <div className="h-history-actions">
                      <button type="button" className="h-btn" onClick={() => setConfirm(true)}>
                        Restore this version
                      </button>
                      <button type="button" className="h-btn" onClick={() => copyText(store, open.text!)}>
                        Copy
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
      <Confirm
        open={confirm}
        tone="primary"
        title="Restore this version?"
        body="The note goes back to how it was then. The text you have now is kept as a version first, and you can also undo."
        action="Restore"
        onResult={(ok) => {
          setConfirm(false)
          const pick = open
          if (!ok || pick?.text == null || pick.path !== path) return
          void (async () => {
            // restoreFile keeps the current text as a version before it writes
            await store.restoreFile(pick.path, new TextEncoder().encode(pick.text!))
            store.notify('Restored the older version. The one before it is in the history.')
            setOpen(null)
            store.editor?.view.focus()
          })()
        }}
      />
    </section>
  )
}

/**
 * The note's versions kept by the sync server: every device's and every
 * person's saves, with who made them. Shown only while the vault syncs.
 */
function SharedVersions({ store, path }: { store: Store; path: string }) {
  const remote = useSyncExternalStore(store.subscribe, () => store.state.cloud.remote)
  const lastSync = useSyncExternalStore(store.subscribe, () => store.state.cloud.lastSync)
  const me = useSyncExternalStore(store.subscribe, () => store.state.account.user?.id ?? null)
  const [versions, setVersions] = useState<FileVersion[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<{ id: number; path: string; text: string | null; diff: FoldedDiff } | null>(null)
  const [confirm, setConfirm] = useState(false)
  // Only the newest click opens: an older one that answers late is dropped
  const asked = useRef(0)
  const labelId = useId()
  useMinuteTick()

  useResetOn(`${remote?.id}|${path}`, () => {
    setVersions(null)
    setOpen(null)
    setError(null)
  })
  useEffect(() => {
    const cloud = store.syncing.cloud
    if (!remote || !cloud) return
    let live = true
    cloud.history(path).then(
      (r) => {
        if (!live) return
        setVersions(r ?? [])
        setError(null)
      },
      (e: Error) => live && setError(e.message),
    )
    return () => {
      live = false
    }
    // Read again after each sync, which may have brought new versions
  }, [store, remote, path, lastSync])

  if (!remote) return null
  // No name: from before history was kept, or by someone whose account is gone
  const person = (v: FileVersion) => (!v.by ? 'Earlier' : v.by.id === me ? 'You' : v.by.name || 'Someone')
  // Saved by one of their agents: "You, via Codex"
  const who = (v: FileVersion) => (v.agent && v.by ? `${person(v)}, via ${agentLabel(v.agent)}` : person(v))

  const show = async (v: FileVersion) => {
    const ticket = ++asked.current
    if (open?.id === v.id) return setOpen(null)
    const vault = remote.id
    setError(null)
    let then: string | null
    try {
      then = v.deleted ? null : ((await store.syncing.cloud?.versionText(path, v)) ?? null)
    } catch (e) {
      if (ticket === asked.current) setError((e as Error).message)
      return
    }
    await store.flushActive()
    const now = (await store.state.vault?.read(path).catch(() => '')) ?? ''
    // Another click, another note or another vault since: this answer is stale
    if (ticket !== asked.current || store.activeFile() !== path || store.state.cloud.remote?.id !== vault) return
    setOpen({ id: v.id, path, text: then, diff: then === null ? [] : noteDiff(then, now) })
  }

  return (
    <section className="h-history-group h-history-shared" aria-labelledby={labelId}>
      <h3 className="h-history-label" id={labelId}>
        Synced versions
      </h3>
      {error && (
        <p className="h-form-error" role="alert">
          {error}
        </p>
      )}
      {!versions && !error && (
        <p className="h-panel-empty h-wait">
          <Spinner /> Loading history
        </p>
      )}
      {versions && versions.length < 2 && <p className="h-panel-empty">No earlier versions on the server yet.</p>}
      <ol className="h-history-list">
        {versions &&
          versions.length > 1 &&
          versions.map((v, i) => (
            <li key={v.id}>
              <button type="button" className="h-history-item" aria-expanded={open?.id === v.id} onClick={() => void show(v)}>
                <span className="h-history-when" data-tip={new Date(v.at).toLocaleString()}>
                  {relativeTime(v.at)}
                </span>
                <span className="h-history-what">
                  <span className="h-badge h-history-badge">{who(v)}</span>
                  {i === 0 ? 'Now' : v.deleted ? 'Deleted' : sizeChange(v.size, versions[i + 1]?.size ?? null)}
                </span>
                <Icon name="chevron" size={14} className="h-history-chevron" />
              </button>
              {open?.id === v.id && (
                <div className="h-history-open">
                  {open.text === null ? (
                    <p className="h-help">{v.deleted ? 'The note was deleted here.' : 'This version is no longer kept.'}</p>
                  ) : diffIsEmpty(open.diff) ? (
                    <>
                      <p className="h-help">Same as the note now.</p>
                      <div className="h-history-actions">
                        <button type="button" className="h-btn" onClick={() => copyText(store, open.text!)}>
                          Copy
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="h-help">Changes since then: removed lines are from this version, added lines are in the note now.</p>
                      <DiffView diff={open.diff} label="Changes since this version" />
                      <div className="h-history-actions">
                        {!remote.readOnly && (
                          <button type="button" className="h-btn" onClick={() => setConfirm(true)}>
                            Restore this version
                          </button>
                        )}
                        <button type="button" className="h-btn" onClick={() => copyText(store, open.text!)}>
                          Copy
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </li>
          ))}
      </ol>
      <Confirm
        open={confirm}
        tone="primary"
        title="Restore this version?"
        body="The note goes back to how it was then, for everyone it syncs with. The text you have now stays in the history."
        action="Restore"
        onResult={(ok) => {
          setConfirm(false)
          const pick = open
          if (!ok || pick?.text == null || pick.path !== path) return
          void (async () => {
            try {
              await store.restoreFile(pick.path, new TextEncoder().encode(pick.text!))
            } catch (e) {
              store.notify(`Couldn’t restore that version. ${(e as Error).message}`, 'error')
              return
            }
            store.notify('Restored the older version. The one before it is in the history.')
            setOpen(null)
            store.editor?.view.focus()
          })()
        }}
      />
    </section>
  )
}

/** Notes that are gone from the vault but still have versions here */
function DeletedNotes({ store }: { store: Store }) {
  const history = store.history
  const revision = useSyncExternalStore(history.subscribe, history.getRevision)
  const tree = useSyncExternalStore(store.subscribe, () => store.state.tree)
  const vault = useSyncExternalStore(store.subscribe, () => store.state.vault)
  const [gone, setGone] = useState<Version[]>([])
  const [open, setOpen] = useState<number | null>(null)
  const labelId = useId()

  useEffect(() => {
    let live = true
    void history.notes().then((all) => live && setGone(vault ? all.filter((v) => !vault.get(v.path)).slice(0, 30) : []))
    return () => {
      live = false
    }
  }, [history, vault, tree, revision])

  if (!gone.length) return null
  const text = (v: Version) => history.text(v.id)
  return (
    <section className="h-history-group h-history-deleted" aria-labelledby={labelId}>
      <h3 className="h-history-label" id={labelId}>
        Deleted notes
      </h3>
      <ol className="h-history-list">
        {gone.map((v) => (
          <li key={v.id}>
            <button type="button" className="h-history-item" aria-expanded={open === v.id} onClick={() => setOpen(open === v.id ? null : v.id)}>
              <span className="h-history-when">{v.path.replace(/\.md$/i, '')}</span>
              <span className="h-history-what">Last kept {relativeTime(v.at).toLowerCase()}</span>
              <Icon name="chevron" size={14} className="h-history-chevron" />
            </button>
            {open === v.id && (
              <div className="h-history-open">
                <div className="h-history-actions">
                  <button
                    type="button"
                    className="h-btn"
                    onClick={() =>
                      void text(v).then(async (t) => {
                        if (t === null) return store.notify('That version is no longer kept.', 'error')
                        await store.restoreFile(v.path, new TextEncoder().encode(t))
                        // Its comments were set aside when it was deleted
                        await store.comments.restored(v.path)
                        store.open(v.path)
                      })
                    }
                  >
                    Bring back this note
                  </button>
                  <button type="button" className="h-btn" onClick={() => void text(v).then((t) => t !== null && copyText(store, t))}>
                    Copy
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}
