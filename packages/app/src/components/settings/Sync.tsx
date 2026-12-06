import type { RemoteVault } from '@hatch/sync'
import { useEffect, useId, useRef, useState } from 'react'
import { useAppState, useStore } from '../../store.ts'
import { Icon } from '../Icon.tsx'
import { VaultInvites, VaultPeople } from '../VaultPeople.tsx'
import { Button, Confirm, Switch } from '../ui.tsx'
import { Row } from './Row.tsx'

function timeAgo(t: number | null, now = Date.now()) {
  if (!t) return 'never'
  const s = Math.round((now - t) / 1000)
  if (s < 10) return 'just now'
  if (s < 60) return `${s} seconds ago`
  const m = Math.round(s / 60)
  if (m < 60) return m === 1 ? 'a minute ago' : `${m} minutes ago`
  const h = Math.round(m / 60)
  if (h < 24) return h === 1 ? 'an hour ago' : `${h} hours ago`
  return new Date(t).toLocaleDateString()
}

const formatBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`)

export function SyncSettings() {
  const store = useStore()
  const cloud = useAppState((s) => s.cloud)
  const vaultName = useAppState((s) => s.vaultName)
  const [remotes, setRemotes] = useState<RemoteVault[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [pending, setPending] = useState<{ kind: 'create' } | { kind: 'join'; remote: RemoteVault } | null>(null)
  const [sharedJoin, setSharedJoin] = useState<RemoteVault | null>(null)
  const [, tick] = useState(0)
  const errId = useId()
  const setupRef = useRef<HTMLButtonElement>(null)
  const firstChoice = useRef<HTMLButtonElement>(null)
  const syncNowRef = useRef<HTMLButtonElement>(null)
  const wasLinked = useRef(!!cloud.remote)

  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15_000)
    return () => clearInterval(t)
  }, [])
  // Keep keyboard focus somewhere sensible as the screen changes under it
  useEffect(() => {
    if (cloud.remote && !wasLinked.current) syncNowRef.current?.focus()
    wasLinked.current = !!cloud.remote
  }, [cloud.remote])
  useEffect(() => {
    if (remotes) firstChoice.current?.focus()
  }, [remotes])
  useEffect(() => {
    // Just signed in: the form that had focus is gone
    if (!document.activeElement || document.activeElement === document.body) setupRef.current?.focus()
  }, [])

  if (!store.canSync) return <Row label="Sync" description="This server does not offer sync." control={<span className="h-chip">Off</span>} />

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  // Your vaults and the ones shared with you
  const loadRemotes = async () => setRemotes(await store.remoteVaults())
  const join = (r: RemoteVault) => (r.encryption ? setPending({ kind: 'join', remote: r }) : void act(() => store.linkCloud(r)))
  const errorEl = error && (
    <p className="h-form-error" role="alert">
      <Icon name="alert" size={14} /> {error}
    </p>
  )

  if (!cloud.remote) {
    const sameName = remotes?.find((r) => r.name.toLowerCase() === vaultName.toLowerCase())
    const create = (
      <li key="new">
        <button type="button" ref={remotes?.length ? undefined : firstChoice} className="h-sync-choice" disabled={busy} onClick={() => setPending({ kind: 'create' })}>
          <Icon name="plus" size={16} />
          <span>
            <strong>New remote vault</strong>
            <span className="h-sync-meta">{remotes?.length ? 'Start fresh. Your other devices won’t see it.' : `Upload “${vaultName}” from this device`}</span>
          </span>
        </button>
      </li>
    )
    return (
      <section className="h-sync" aria-labelledby={`${errId}-h`}>
        <h3 className="h-sync-title" id={`${errId}-h`}>
          Sync this vault
        </h3>
        <p className="h-settings-intro">
          Keep “{vaultName}” the same on every device you sign in on. Files stay as plain Markdown on each one, and edits made on two devices at once are kept side by side.
        </p>
        {!pending && <VaultInvites key={remotes ? 'listed' : 'start'} linked={false} onAccepted={loadRemotes} />}
        {pending ? (
          <PassphraseForm
            mode={pending.kind}
            busy={busy}
            name={pending.kind === 'join' ? pending.remote.name : vaultName}
            onCancel={() => setPending(null)}
            onSubmit={(passphrase) =>
              void act(() => (pending.kind === 'create' ? store.linkCloud({ create: vaultName, passphrase: passphrase || undefined }) : store.linkCloud(pending.remote, passphrase)))
            }
          />
        ) : remotes === null ? (
          <Button ref={setupRef} variant="primary" loading={busy} onClick={() => void act(loadRemotes)}>
            Set up sync
          </Button>
        ) : (
          <ul className="h-sync-choices" aria-label="Choose where to sync">
            {[...remotes]
              .sort((x, y) => Number(y === sameName) - Number(x === sameName))
              .map((r, i) => (
                <li key={r.id}>
                  <button
                    type="button"
                    ref={i === 0 ? firstChoice : undefined}
                    className="h-sync-choice"
                    disabled={busy}
                    onClick={() => (r.role !== 'owner' || r.members ? setSharedJoin(r) : join(r))}
                  >
                    <Icon name={r.encryption ? 'lock' : 'cloud'} size={16} />
                    <span>
                      <strong>
                        {r.name} {r === sameName && <span className="h-chip">Matches this vault</span>}
                      </strong>
                      <span className="h-sync-meta">
                        {r.role === 'viewer'
                          ? `Shared by ${r.owner?.name || r.owner?.email || 'someone'}, to read only. `
                          : r.role === 'editor' || r.role === 'manager'
                            ? `Shared by ${r.owner?.name || r.owner?.email || 'someone'}. `
                            : r.members
                              ? `Shared with ${r.members} ${r.members === 1 ? 'person' : 'people'}. `
                              : ''}
                        {r.encryption ? 'End-to-end encrypted. ' : ''}
                        {r.files} {r.files === 1 ? 'file' : 'files'}, {formatBytes(r.bytes)}. Merge with this device’s notes
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            {create}
          </ul>
        )}
        {errorEl}
        <Confirm
          open={!!sharedJoin}
          title={`Add this device’s notes to “${sharedJoin?.name}”?`}
          body={`The notes in “${vaultName}” are uploaded to it, and everyone it’s shared with can read and edit them. To keep them to yourself, open an empty vault and sync that instead.`}
          action="Add my notes"
          onResult={(ok) => {
            const r = sharedJoin
            setSharedJoin(null)
            if (ok && r) join(r)
          }}
        />
      </section>
    )
  }

  if (cloud.status === 'locked') {
    return (
      <>
        <Row
          label="Remote vault"
          description={`${cloud.remote.name}. End-to-end encrypted. Enter its passphrase to sync on this device.`}
          control={
            <button type="button" className="h-btn ghost" onClick={() => store.unlinkCloud()}>
              Stop syncing
            </button>
          }
        />
        <PassphraseForm mode="join" busy={busy} name={cloud.remote.name} onSubmit={(p) => void act(() => store.unlockCloud(p))} />
        {errorEl}
      </>
    )
  }

  const held = cloud.held.length
  const statusText =
    cloud.status === 'syncing'
      ? 'Syncing'
      : cloud.status === 'offline'
        ? 'Offline. Changes sync when you reconnect.'
        : cloud.status === 'error'
          ? (cloud.error ?? 'Sync paused')
          : cloud.status === 'held'
            ? `Paused. ${held} ${held === 1 ? 'deletion needs' : 'deletions need'} your OK.`
            : `Synced ${timeAgo(cloud.lastSync)}`
  // Screen readers hear state changes, not the clock ticking
  const announce = { syncing: 'Syncing', offline: 'Offline', error: 'Sync paused', held: 'Sync paused', idle: 'Synced', off: '', locked: 'Locked' }[cloud.status]

  return (
    <>
      <Row
        label="Remote vault"
        description={
          <>
            <span aria-hidden>
              {cloud.remote.encrypted && <Icon name="lock" size={12} className="h-inline-icon" />}
              {cloud.remote.name}
              {cloud.remote.owner ? `, shared by ${cloud.remote.owner}` : ''}. {statusText}
            </span>
            <span className="sr-only">
              {cloud.remote.name}
              {cloud.remote.owner ? `, shared by ${cloud.remote.owner}` : ''}
              {cloud.remote.encrypted ? ', end-to-end encrypted' : ''}. {cloud.status === 'idle' ? `Synced ${timeAgo(cloud.lastSync)}` : statusText}
            </span>
            <span className="sr-only" role="status">
              {announce}
            </span>
          </>
        }
        control={
          <div className="h-row-actions">
            {cloud.status !== 'held' && (
              <button
                type="button"
                ref={syncNowRef}
                className="h-btn"
                aria-disabled={busy || cloud.status === 'syncing'}
                onClick={() => !(busy || cloud.status === 'syncing') && void act(() => store.syncNow())}
              >
                Sync now
              </button>
            )}
            <button type="button" className="h-btn ghost" disabled={busy} onClick={() => store.unlinkCloud()}>
              Stop syncing
            </button>
          </div>
        }
      />
      {cloud.status === 'held' && (
        <div className="h-notice warning">
          <p>
            <Icon name="alert" size={16} />
            <span>
              <strong>
                {held} {held === 1 ? 'file was' : 'files were'} deleted on this device.
              </strong>{' '}
              That is more than usual, so Hatch has not deleted {held === 1 ? 'it' : 'them'} from your other devices.
            </span>
          </p>
          <details className="h-held-list">
            <summary>
              Show {held} {held === 1 ? 'file' : 'files'}
            </summary>
            <ul>
              {cloud.held.slice(0, 10).map((p) => (
                <li key={p}>{p}</li>
              ))}
              {held > 10 && <li>and {held - 10} more</li>}
            </ul>
          </details>
          <div className="h-row-actions">
            <button type="button" className="h-btn primary" disabled={busy} onClick={() => void act(async () => store.restoreCloudHeld())}>
              Restore them here
            </button>
            <button type="button" className="h-btn danger-text" disabled={busy} onClick={() => setConfirmDelete(true)}>
              Delete everywhere
            </button>
          </div>
        </div>
      )}
      {!!cloud.refused?.length && (
        <div className="h-notice">
          <p>
            <Icon name="lock" size={16} />
            <span>
              {cloud.refused.length === 1 ? 'A change here doesn’t sync' : `${cloud.refused.length} changes here don’t sync`}: {cloud.refused.length === 1 ? 'its folder is' : 'their folders are'}{' '}
              view-only for you. They stay on this device.
            </span>
          </p>
          <details className="h-held-list">
            <summary>Show {cloud.refused.length === 1 ? 'it' : 'them'}</summary>
            <ul>
              {cloud.refused.slice(0, 10).map((p) => (
                <li key={p}>{p}</li>
              ))}
              {cloud.refused.length > 10 && <li>and {cloud.refused.length - 10} more</li>}
            </ul>
          </details>
        </div>
      )}
      <IntegrityWarnings untrusted={cloud.untrusted ?? []} deletes={cloud.unconfirmedDeletes ?? []} onDismiss={() => store.syncing.dismissCloudWarnings()} />
      {cloud.status !== 'error' && <VaultPeople key={cloud.remote.id} remote={cloud.remote} />}
      <VaultInvites linked />
      <Confirm
        open={confirmDelete}
        title={`Delete ${held} ${held === 1 ? 'file' : 'files'} from all your devices?`}
        body="They are removed from the server and from every device that syncs this vault. You can't undo this."
        action={`Delete ${held} ${held === 1 ? 'file' : 'files'}`}
        onResult={(ok) => {
          setConfirmDelete(false)
          if (ok) void act(async () => store.confirmCloudDeletes())
        }}
      />
      {errorEl}
    </>
  )
}

function PassphraseForm({ mode, name, busy, onSubmit, onCancel }: { mode: 'create' | 'join'; name: string; busy: boolean; onSubmit(passphrase: string): void; onCancel?(): void }) {
  const [encrypt, setEncrypt] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const ids = { a: useId(), b: useId(), help: useId(), err: useId() }
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => first.current?.focus(), [encrypt])
  return (
    <form
      className="h-passphrase"
      onSubmit={(e) => {
        e.preventDefault()
        const f = new FormData(e.currentTarget)
        const field = (key: string) => {
          const v = f.get(key)
          return typeof v === 'string' ? v : ''
        }
        const a = field('a')
        if (mode === 'create' && encrypt) {
          if (a.length < 8) return setError('Use at least 8 characters.')
          if (a !== field('b')) return setError('The passphrases don’t match.')
        }
        setError(null)
        onSubmit(mode === 'create' && !encrypt ? '' : a)
      }}
    >
      {mode === 'create' && (
        <div className="h-passphrase-switch">
          <span>
            <strong>End-to-end encryption</strong>
            <span className="h-sync-meta">Only your devices can read the notes. The server stores ciphertext.</span>
          </span>
          <Switch label="End-to-end encryption" checked={encrypt} onChange={setEncrypt} />
        </div>
      )}
      {(mode === 'join' || encrypt) && (
        <>
          <div className="h-field">
            <label htmlFor={ids.a}>{mode === 'create' ? 'Passphrase' : `Passphrase for “${name}”`}</label>
            <input
              ref={first}
              id={ids.a}
              name="a"
              type="password"
              className="h-input"
              autoComplete={mode === 'create' ? 'new-password' : 'current-password'}
              aria-describedby={`${ids.help}${error ? ' ' + ids.err : ''}`}
              aria-invalid={!!error}
              required
            />
          </div>
          {mode === 'create' && (
            <div className="h-field">
              <label htmlFor={ids.b}>Type it again</label>
              <input id={ids.b} name="b" type="password" className="h-input" autoComplete="new-password" required />
            </div>
          )}
          <p className="h-help" id={ids.help}>
            {mode === 'create' ? 'Hatch can’t recover it. Keep it somewhere safe; each new device asks for it once.' : 'This device remembers it after this.'}
          </p>
        </>
      )}
      {error && (
        <p className="h-form-error" id={ids.err} role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
      <div className="h-row-actions">
        <Button type="submit" variant="primary" loading={busy}>
          {mode === 'create' ? 'Create and sync' : 'Unlock and sync'}
        </Button>
        {onCancel && (
          <button type="button" className="h-btn ghost" onClick={onCancel}>
            Back
          </button>
        )}
      </div>
    </form>
  )
}

/** Shows what an encrypted vault's server sent that didn't check out. Nothing was changed here because of it. */
function IntegrityWarnings({ untrusted, deletes, onDismiss }: { untrusted: string[]; deletes: string[]; onDismiss: () => void }) {
  if (!untrusted.length && !deletes.length) return null
  const list = (paths: string[], what: string) => (
    <details className="h-held-list">
      <summary>Show {what}</summary>
      <ul>
        {paths.slice(0, 10).map((p) => (
          <li key={p}>{p}</li>
        ))}
        {paths.length > 10 && <li>and {paths.length - 10} more</li>}
      </ul>
    </details>
  )
  return (
    <div className="h-notice">
      {!!untrusted.length && (
        <>
          <p>
            <Icon name="alert" size={16} />
            <span>
              {untrusted.length === 1 ? 'A file from the server failed its' : `${untrusted.length} files from the server failed their`} integrity check, so Hatch didn’t use{' '}
              {untrusted.length === 1 ? 'it' : 'them'}. Your copies here haven’t changed. This can mean the server’s copy was damaged or altered.
            </span>
          </p>
          {list(untrusted, untrusted.length === 1 ? 'it' : 'them')}
        </>
      )}
      {!!deletes.length && (
        <>
          <p>
            <Icon name="alert" size={16} />
            <span>
              The server said {deletes.length === 1 ? 'a file was' : `${deletes.length} files were`} deleted, but no device with this vault’s passphrase signed the delete, so Hatch kept{' '}
              {deletes.length === 1 ? 'it' : 'them'} here. Devices on an older Hatch delete this way too. Delete {deletes.length === 1 ? 'it' : 'them'} yourself if you meant to.
            </span>
          </p>
          {list(deletes, deletes.length === 1 ? 'it' : 'them')}
        </>
      )}
      <div className="h-row-actions">
        <button type="button" className="h-btn" onClick={onDismiss}>
          Got it
        </button>
      </div>
    </div>
  )
}
