import { Button, changeSummary, Confirm, DiffView, diffIsEmpty, type FoldedDiff, Icon, IconButton, noteDiff, sizeChange, type Version, versionTime } from '@hatch/app/ui'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useHistory } from '@hatch/react'
import type { FileVersion } from '@hatch/sync'
import { useCanEdit, useCloud, useSession } from './state.ts'

interface Opened {
  id: number
  text: string | null
  diff: FoldedDiff
}

/**
 * A page's older versions, beside it: kept on this device every few minutes
 * while anyone (you, sync, an agent) changes the page. Each one opens to show
 * what changed since, and can be restored; the text before a restore is kept
 * as a version too.
 */
export function HistoryPanel({ path, onClose }: { path: string; onClose(): void }) {
  const session = useSession()
  const { wiki, history, fail } = session
  const revision = useSyncExternalStore(history.subscribe, history.getRevision)
  const [versions, setVersions] = useState<Version[] | null>(() => history.peek(path))
  const [summaries, setSummaries] = useState<Map<number, string | null>>(() => new Map())
  const [open, setOpen] = useState<Opened | null>(null)
  const [confirm, setConfirm] = useState(false)
  const canEdit = useCanEdit(path)
  // In a shared wiki the server keeps every saved version, with who saved it
  const cloud = useCloud()
  const server = useHistory(cloud.sync.remote ? session.cloud.sync : null, cloud.sync.remote ? path : null)
  const [serverOpen, setServerOpen] = useState<Opened | null>(null)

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

  // What each version changed, in words, once its text is read. Until then the size change shows
  useEffect(() => {
    if (!versions?.length) return
    let live = true
    const first = versions.slice(0, 40)
    void (async () => {
      const texts = await Promise.all(first.map((v) => history.text(v.id)))
      const next = new Map<number, string | null>()
      first.forEach((v, i) => {
        const now = texts[i]
        const before = texts[i + 1]
        if (now != null && before != null) next.set(v.id, changeSummary(before, now))
      })
      if (live) setSummaries(next)
    })()
    return () => {
      live = false
    }
  }, [history, versions])

  const show = async (v: Version) => {
    if (open?.id === v.id) return setOpen(null)
    const then = await history.text(v.id)
    await wiki.notes.flush(path).catch(() => {})
    const now = await wiki.vault.read(path).catch(() => '')
    setOpen({ id: v.id, text: then, diff: then === null ? [] : noteDiff(then, now) })
  }
  const showServer = async (v: FileVersion) => {
    if (serverOpen?.id === v.id) return setServerOpen(null)
    // Offline, access taken away, or the version is gone: said at the top of the page
    const then = await server.open(v).catch((e: unknown) => {
      fail(e, "Couldn't open that version")
      return undefined
    })
    if (then === undefined) return
    await wiki.notes.flush(path).catch(() => {})
    const now = await wiki.vault.read(path).catch(() => '')
    setServerOpen({ id: v.id, text: then, diff: then === null ? [] : noteDiff(then, now) })
  }
  const restore = async (text: string) => {
    await wiki.notes.flush(path).catch(() => {})
    const now = await wiki.vault.read(path).catch(() => null)
    // What's there now is kept first, so a restore can itself be undone from here
    if (now !== null) await history.snapshot(path, now, 'Before restore')
    await wiki.vault.write(path, text)
    setOpen(null)
    setServerOpen(null)
  }
  const [restoring, setRestoring] = useState<string | null>(null)

  return (
    <aside className="w-comments w-history" aria-label="History">
      <div className="w-comments-bar">
        <h2>History</h2>
        <IconButton icon="x" label="Close history" onClick={onClose} />
      </div>
      {history.temporary ? (
        <p className="h-help h-history-temporary" role="status">
          This browser can't keep versions, so they last only until you close the page.
        </p>
      ) : null}
      {cloud.sync.remote ? (
        <section className="w-history-server" aria-label="Saved to the server">
          <h3 className="w-history-head">Saved to the server</h3>
          {server.error ? <p className="h-help">Couldn't load the server's versions. {server.error}</p> : null}
          {!server.loading && !server.error && !server.versions.length ? <p className="h-help">None yet. Each sync keeps a version here, with who saved it.</p> : null}
          <ol className="h-history-list">
            {server.versions.slice(0, 50).map((v) => (
              <li key={v.id}>
                <button type="button" className="h-history-item" aria-expanded={serverOpen?.id === v.id} disabled={v.deleted} onClick={() => void showServer(v)}>
                  <span className="h-history-when" data-tip={new Date(v.at).toLocaleString()}>
                    {versionTime(v.at)}
                  </span>
                  <span className="h-history-what">{v.deleted ? 'Deleted' : (v.by?.name ?? 'Before history started')}</span>
                  <Icon name="chevron" size={14} className="h-history-chevron" />
                </button>
                {serverOpen?.id === v.id ? (
                  <div className="h-history-open">
                    {serverOpen.text === null ? (
                      <p className="h-help">This version is no longer kept.</p>
                    ) : diffIsEmpty(serverOpen.diff) ? (
                      <p className="h-help">Same as the page now.</p>
                    ) : (
                      <>
                        <DiffView diff={serverOpen.diff} label="Changes since this version" />
                        {canEdit ? (
                          <div className="h-history-actions">
                            <Button size="sm" onClick={() => setRestoring(serverOpen.text)}>
                              Restore this version
                            </Button>
                          </div>
                        ) : null}
                      </>
                    )}
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
          <h3 className="w-history-head">On this device</h3>
        </section>
      ) : null}
      {versions && !versions.length ? <p className="h-panel-empty">No earlier versions yet. One is kept every few minutes while the page changes, on this device.</p> : null}
      <ol className="h-history-list">
        {versions?.map((v, i) => (
          <li key={v.id}>
            <button type="button" className="h-history-item" aria-expanded={open?.id === v.id} onClick={() => void show(v)}>
              <span className="h-history-when" data-tip={new Date(v.at).toLocaleString()}>
                {versionTime(v.at)}
              </span>
              <span className="h-history-what">
                {v.label ? <span className="h-badge h-history-badge">{v.label}</span> : null}
                {summaries.get(v.id) ?? sizeChange(v.size, versions[i + 1]?.size ?? null)}
              </span>
              <Icon name="chevron" size={14} className="h-history-chevron" />
            </button>
            {open?.id === v.id ? (
              <div className="h-history-open">
                {open.text === null ? (
                  <p className="h-help">This version is no longer kept.</p>
                ) : diffIsEmpty(open.diff) ? (
                  <p className="h-help">Same as the page now.</p>
                ) : (
                  <>
                    <p className="h-help">Removed lines are from this version, added lines are in the page now.</p>
                    <DiffView diff={open.diff} label="Changes since this version" />
                    {canEdit ? (
                      <div className="h-history-actions">
                        <Button size="sm" onClick={() => setConfirm(true)}>
                          Restore this version
                        </Button>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            ) : null}
          </li>
        ))}
      </ol>
      <Confirm
        open={confirm || restoring !== null}
        tone="primary"
        title="Restore this version?"
        body="The page goes back to how it was then. What it says now is kept as a version first."
        action="Restore"
        onResult={(ok) => {
          const text = restoring ?? open?.text
          setConfirm(false)
          setRestoring(null)
          if (ok && text != null) restore(text).catch((e: unknown) => fail(e, "Couldn't restore the version"))
        }}
      />
    </aside>
  )
}
