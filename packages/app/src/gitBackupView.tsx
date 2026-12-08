import { type CommitInfo, githubClient, parseRepo, type RepoInfo } from '@hatch/git-backup'
import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import { DiffView, diffIsEmpty, type FoldedDiff, noteDiff } from './components/DiffView.tsx'
import { Icon } from './components/Icon.tsx'
import { Select } from './components/Select.tsx'
import { Button, Confirm, Spinner, SwitchRow } from './components/ui.tsx'
import type { BackupConfig, BackupController } from './gitBackup.tsx'

/** A client for the backup's repo: this screen loads with the GitHub code, so it needs no wait */
const clientFor = (c: BackupController, cfg = c.config()) => (cfg ? githubClient(cfg.token, { owner: cfg.owner, repo: cfg.repo, branch: cfg.branch }, c.fetcher()) : null)
import { useResetOn } from './hooks.ts'

/** Git backup's screens: its settings tab and the note's backups in the History panel. Loaded after the app is up (deferred.ts) */

const INTERVALS = [
  { value: 0, label: 'Only when I ask' },
  { value: 15, label: 'Every 15 minutes' },
  { value: 60, label: 'Every hour' },
  { value: 360, label: 'Every 6 hours' },
  { value: 1440, label: 'Once a day' },
]

function useStatus(c: BackupController) {
  return useSyncExternalStore(c.subscribe, c.get)
}

export function BackupSettings({ c }: { c: BackupController }) {
  const status = useStatus(c)
  const saved = c.config()
  const [repo, setRepo] = useState(saved ? `${saved.owner}/${saved.repo}` : '')
  const [branch, setBranch] = useState(saved?.branch ?? 'main')
  // The saved token is never shown again; leave the box empty to keep it
  const [token, setToken] = useState('')
  const [every, setEvery] = useState(saved?.every ?? 15)
  const [info, setInfo] = useState<RepoInfo | null>(null)
  const [publicOk, setPublicOk] = useState(!!saved?.publicOk)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [confirmOff, setConfirmOff] = useState(false)
  const ids = { repo: useId(), branch: useId(), token: useId(), every: useId() }

  const connect = async () => {
    setError(null)
    setNote(null)
    const r = parseRepo(repo)
    if (!r) return setError('Enter the repo as owner/name, like alex/notes-backup.')
    const tok = token.trim() || saved?.token || ''
    if (!tok) return setError('Paste a GitHub token.')
    const cfg: BackupConfig = { ...r, branch: branch.trim() || 'main', token: tok, every, publicOk }
    setBusy('check')
    try {
      const i = await clientFor(c, cfg)!.info()
      setInfo(i)
      if (!i.canPush) throw new Error('The token can read this repo but not write to it.')
      if (!i.private && !publicOk) {
        setBusy(null)
        return setError('This repo is public, so anyone could read your notes. Use a private repo, or tick the box below to back up anyway.')
      }
      c.saveConfig(cfg)
      setBusy('backup')
      setNote(await c.run('First backup'))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="h-gitbackup">
      <p className="h-help">
        Keeps a copy of this vault in a GitHub repo, with a history of every change. Open the History panel to see or restore an older version of a note. Backups go one way: to change notes on another
        device, use sync.
      </p>
      {saved && (
        <div className={`h-gitbackup-status is-${status.state}`} role="status">
          <strong>{status.state === 'error' ? 'Last backup failed' : status.state === 'working' ? `Backing up${status.progress ? `, ${status.progress}` : ''}` : status.message}</strong>
          {status.state === 'error' && <span>{status.message}</span>}
          {status.held && (
            <button
              type="button"
              className="h-btn"
              onClick={() => {
                setError(null)
                const allow = status.held === 'large-delete' ? { allowLargeDelete: true } : status.held === 'foreign-repo' ? { allowForeignRepo: true } : null
                if (allow) void c.run('Backup', allow).then(setNote, (e) => setError((e as Error).message))
              }}
              hidden={status.held === 'empty-vault'}
            >
              {status.held === 'large-delete' ? 'Remove them from the backup' : 'Use this repo anyway'}
            </button>
          )}
          <span>
            {saved.owner}/{saved.repo} · {saved.branch}
          </span>
        </div>
      )}
      <div className="h-field">
        <label htmlFor={ids.repo}>Repository</label>
        <input
          id={ids.repo}
          className="h-input"
          placeholder="you/notes-backup"
          value={repo}
          onChange={(e) => setRepo(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          aria-describedby={`${ids.repo}-help`}
        />
        <p className="h-help" id={`${ids.repo}-help`}>
          Make a new private repo on GitHub for this. An empty one is fine.
        </p>
      </div>
      <div className="h-field">
        <label htmlFor={ids.token}>Access token</label>
        <input
          id={ids.token}
          className="h-input"
          type="password"
          placeholder={saved ? 'Saved on this device. Paste a new one to replace it.' : ''}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          aria-describedby={`${ids.token}-help`}
        />
        <p className="h-help" id={`${ids.token}-help`}>
          Create a fine-grained token on GitHub for just this repo, with <strong>Contents: read and write</strong>. It stays on this device and is never put in your vault.
        </p>
      </div>
      <div className="h-gitbackup-row">
        <div className="h-field">
          <label htmlFor={ids.branch}>Branch</label>
          <input id={ids.branch} className="h-input" value={branch} onChange={(e) => setBranch(e.target.value)} spellCheck={false} />
        </div>
        <div className="h-field">
          <label htmlFor={ids.every}>Back up</label>
          <Select
            id={ids.every}
            value={every}
            options={INTERVALS}
            onChange={(v) => {
              setEvery(v)
              if (saved) c.saveConfig({ ...saved, every: v })
            }}
          />
        </div>
      </div>
      {info && !info.private && (
        <SwitchRow
          checked={publicOk}
          onChange={setPublicOk}
          label="Back up to this public repo anyway"
          description="Anyone on the internet could read every note in this vault, and any settings plugins keep in it, which can include API keys."
        />
      )}
      {error && (
        <p className="h-form-error" role="alert">
          {error}
        </p>
      )}
      {note && (
        <p className="h-publish-status" role="status">
          {note}
        </p>
      )}
      <div className="h-row-actions">
        <Button variant="primary" loading={!!busy} onClick={() => void connect()}>
          {saved ? 'Save and back up' : 'Connect and back up'}
        </Button>
        {saved && (
          <button
            type="button"
            className="h-btn"
            aria-disabled={!!busy || status.state === 'working'}
            onClick={() => {
              if (busy || status.state === 'working') return
              setError(null)
              void c.run().then(setNote, (e) => setError((e as Error).message))
            }}
          >
            Back up now
          </button>
        )}
        {saved && (
          <button type="button" className="h-btn danger-text" onClick={() => setConfirmOff(true)}>
            Stop backups
          </button>
        )}
      </div>
      <Confirm
        open={confirmOff}
        title="Stop backing up this vault?"
        body="The repo and its history stay on GitHub. This device forgets the token."
        action="Stop backups"
        onResult={(ok) => {
          setConfirmOff(false)
          if (ok) {
            c.saveConfig(null)
            setToken('')
            setNote('Backups are off.')
          }
        }}
      />
    </div>
  )
}

export function NoteHistory({ c }: { c: BackupController }) {
  const store = c.store
  const path = useSyncExternalStore(store.subscribe, () => store.activeFile())
  const status = useStatus(c)
  const [commits, setCommits] = useState<CommitInfo[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<{ sha: string; path: string; text: string | null; diff: FoldedDiff } | null>(null)
  const [confirm, setConfirm] = useState(false)
  const gh = clientFor(c)
  const labelId = useId()

  // Another note, or a new backup: the history loads again
  useResetOn(`${path}|${status.last}`, () => {
    setCommits(null)
    setOpen(null)
    setError(null)
  })
  useEffect(() => {
    if (!gh || !path) return
    let live = true
    gh.history(path)
      .then((r) => live && setCommits(r))
      .catch((e) => live && setError((e as Error).message))
    return () => {
      live = false
    }
    // Reload after each backup
    // Runs on these dependencies only, on purpose
  }, [path, status.last, gh?.ref.repo, gh?.ref.owner])

  const label = (
    <h3 className="h-history-label" id={labelId}>
      GitHub backups
    </h3>
  )
  if (!gh)
    return (
      <section className="h-history-group h-history-git" aria-labelledby={labelId}>
        {label}
        <div className="h-panel-empty">
          <p>Back up to GitHub to keep a history of every note away from this device too.</p>
          <button type="button" className="h-btn" onClick={() => store.openSettings('plugin:git-backup:git-backup')}>
            Set up Git backup
          </button>
        </div>
      </section>
    )
  // The panel itself says to open a note
  if (!path) return null

  const show = async (sha: string) => {
    if (open?.sha === sha) return setOpen(null)
    const forPath = path
    let then: string | null
    try {
      const data = await gh.fileAt(sha, forPath)
      then = data ? new TextDecoder().decode(data) : null
    } catch (e) {
      return setError((e as Error).message)
    }
    const now = await store.state.vault!.read(forPath).catch(() => '')
    // The person may have switched notes while this loaded
    if (store.activeFile() !== forPath) return
    setOpen({ sha, path: forPath, text: then, diff: then === null ? [] : noteDiff(then, now) })
  }

  return (
    <section className="h-history-group h-history-git" aria-labelledby={labelId}>
      {label}
      {error && (
        <p className="h-form-error" role="alert">
          {error}
        </p>
      )}
      {commits && !commits.length && <p className="h-panel-empty">No backups of this note yet.</p>}
      {!commits && !error && (
        <p className="h-panel-empty h-wait">
          <Spinner /> Loading history
        </p>
      )}
      <ol className="h-history-list">
        {commits?.map((cm, i) => (
          <li key={cm.sha}>
            <button type="button" className="h-history-item" aria-expanded={open?.sha === cm.sha} onClick={() => void show(cm.sha)}>
              <span className="h-history-when">{new Date(cm.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span>
              <span className="h-history-what">{(i === 0 ? 'Latest · ' : '') + cm.message.split('\n')[0]!.replace(/:.*$/, '')}</span>
              <Icon name="chevron" size={14} className="h-history-chevron" />
            </button>
            {open?.sha === cm.sha && (
              <div className="h-history-open">
                {open.text === null ? (
                  <p className="h-help">This note didn’t exist in that backup.</p>
                ) : diffIsEmpty(open.diff) ? (
                  <p className="h-help">Same as the note now.</p>
                ) : (
                  <>
                    <p className="h-help">Changes since then: removed lines are from this backup, added lines are in the note now.</p>
                    <DiffView diff={open.diff} label="Changes since this backup" />
                    <button type="button" className="h-btn" onClick={() => setConfirm(true)}>
                      Restore this version
                    </button>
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
        body="The note goes back to how it was in this backup. The version you have now stays in the history after the next backup."
        action="Restore"
        onResult={(ok) => {
          setConfirm(false)
          const pick = open
          if (!ok || pick?.text == null || pick.path !== path) return
          void (async () => {
            // Keep today's version in the history first; if that fails, change nothing
            try {
              await c.run('Before restoring')
            } catch (e) {
              setError(`Couldn’t back up the current version first, so nothing was changed. ${(e as Error).message}`)
              return
            }
            await store.restoreFile(pick.path, new TextEncoder().encode(pick.text!))
            store.notify('Restored the older version. The version before it is in the history.')
            setOpen(null)
            store.editor?.view.focus()
          })()
        }}
      />
    </section>
  )
}
