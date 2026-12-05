import { Button, Confirm, Dialog, DiffView, diffIsEmpty, type FoldedDiff, Icon, noteDiff, sizeChange, versionTime } from '@hatch/app/ui'
import { useHistory, useSyncStatus } from '@hatch/react'
import type { FileVersion } from '@hatch/sync'
import { useState } from 'react'
import { useSession } from './state.ts'

/** A History button for a page, while the workspace syncs with a vault: the server keeps every version, with who saved it */
export function HistoryButton({ path }: { path: string }) {
  const { cloud } = useSession()
  const status = useSyncStatus(cloud?.client ?? null)
  const [open, setOpen] = useState(false)
  // A vault you may only read can't take a restore, so it shows no history to restore from
  if (!cloud?.user || !status || status.status === 'off' || status.status === 'locked' || cloud.client?.linked()?.readOnly) return null
  return (
    <>
      <Button size="sm" variant="ghost" icon="history" onClick={() => setOpen(true)}>
        History
      </Button>
      {open ? <HistoryDialog path={path} onClose={() => setOpen(false)} /> : null}
    </>
  )
}

interface Opened {
  id: number
  /** The version's text; null when the server no longer keeps it, undefined when it couldn't be read */
  text: string | null | undefined
  /** The page as it was when the version was opened: what the diff shows, and what a restore replaces */
  now: string
  diff: FoldedDiff
}

/**
 * Every saved version of a page in the team's vault, newest first, with who
 * saved it. One opens to show what changed since; restoring it saves it as
 * the page now, so the restore is a version too and can be undone.
 */
function HistoryDialog({ path, onClose }: { path: string; onClose(): void }) {
  const { team, cloud } = useSession()
  const { versions, loading, error, open: read } = useHistory(cloud?.client ?? null, path)
  const [open, setOpen] = useState<Opened | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [failed, setFailed] = useState('')

  const show = async (v: FileVersion) => {
    if (open?.id === v.id) return setOpen(null)
    const then = await read(v).catch(() => undefined)
    await team.notes.flush(path).catch(() => {})
    const now = await team.vault.read(path).catch(() => '')
    setOpen({ id: v.id, text: then, now, diff: typeof then === 'string' ? noteDiff(then, now) : [] })
  }
  const restore = async (opened: Opened & { text: string }) => {
    const client = cloud?.client
    if (!client) return
    setFailed('')
    await team.notes.flush(path).catch(() => {})
    // The page as it is now goes up first, so it's in the history and a restore can be undone
    await client.run()
    // The page as it is now must be in the history first, so a restore can always be undone
    const after = client.status().status
    if (after === 'held') return setFailed('Sync is waiting on you: some deleted files need a decision in the account menu at the foot of the sidebar. Restore after that.')
    if (after !== 'idle')
      return setFailed(
        after === 'offline'
          ? 'Restoring needs a connection, so the page as it is now is kept first. Try again when you’re back online.'
          : `Sync couldn’t send the page as it is now, so nothing was restored. ${client.status().error ?? ''}`.trim(),
      )
    await team.notes.serial(path, async () => {
      // Never over a change made since the version was opened (here, in another tab, or by sync)
      if ((await team.vault.read(path).catch(() => '')) !== opened.now) throw new Error('changed')
      await team.vault.write(path, opened.text)
    })
    client.soon(0)
    setOpen(null)
    onClose()
  }

  return (
    <Dialog open onClose={onClose} title="Page history" className="t-history">
      <div className="h-dialog-body">
        {error ? (
          <p className="t-save-failed" role="alert">
            Couldn't load the history. {error}
          </p>
        ) : null}
        {!loading && !error && !versions.length ? <p>No versions yet. One is kept each time the page syncs.</p> : null}
        <ol className="h-history-list" aria-busy={loading || undefined}>
          {versions.map((v, i) => (
            <li key={v.id}>
              <button type="button" className="h-history-item" aria-expanded={open?.id === v.id} disabled={v.deleted} onClick={() => void show(v)}>
                <span className="h-history-when" data-tip={new Date(v.at).toLocaleString()}>
                  {versionTime(v.at)}
                </span>
                <span className="h-history-what">{v.deleted ? 'Deleted' : `${v.by?.name || 'Someone'} · ${sizeChange(v.size, versions[i + 1]?.size ?? null)}`}</span>
                <Icon name="chevron" size={14} className="h-history-chevron" />
              </button>
              {open?.id === v.id ? (
                <div className="h-history-open">
                  {open.text === undefined ? (
                    <p className="h-help">Couldn't load this version. Check your connection and open it again.</p>
                  ) : open.text === null ? (
                    <p className="h-help">This version is no longer kept.</p>
                  ) : diffIsEmpty(open.diff) ? (
                    <p className="h-help">Same as the page now.</p>
                  ) : (
                    <>
                      <p className="h-help">Removed lines are from this version, added lines are in the page now.</p>
                      <DiffView diff={open.diff} label="Changes since this version" />
                      <div className="h-history-actions">
                        <Button size="sm" onClick={() => setConfirm(true)}>
                          Restore this version
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              ) : null}
            </li>
          ))}
        </ol>
        {failed ? (
          <p className="t-save-failed" role="alert">
            {failed}
          </p>
        ) : null}
      </div>
      <div className="h-dialog-actions">
        <Button onClick={onClose}>Close</Button>
      </div>
      <Confirm
        open={confirm}
        tone="primary"
        title="Restore this version?"
        body="The page goes back to how it was then, for everyone in the vault. What it says now stays in the history."
        action="Restore"
        onResult={(ok) => {
          setConfirm(false)
          const opened = open
          if (ok && typeof opened?.text === 'string')
            restore({ ...opened, text: opened.text }).catch((e: unknown) =>
              setFailed(
                e instanceof Error && e.message === 'changed' ? 'The page changed since you opened this version. Open it again to see the latest.' : "Couldn't restore the version. Try again.",
              ),
            )
        }}
      />
    </Dialog>
  )
}
