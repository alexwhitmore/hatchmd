import { TWO_STEP } from '@hatch/account'
import { Button, Dialog, Icon, InviteLinkField, Menu, type MenuEntry, Switch } from '@hatch/app/ui'
import { useSyncStatus } from '@hatch/react'
import { type RemoteVault, type SyncClient, type SyncStatus, unlock, type VaultInvite } from '@hatch/sync'
import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import { personName, type TeamCloud } from '../cloud.ts'
import { useSession } from './state.ts'

/** Sync's state in a few words, the way the notes app's status bar says it */
function syncWords(s: SyncStatus | null): string {
  if (!s || s.status === 'off') return 'Not synced'
  switch (s.status) {
    case 'syncing':
      return 'Syncing'
    case 'offline':
      return 'Offline'
    case 'error':
      return 'Sync paused'
    case 'held':
      return 'Sync needs you'
    case 'locked':
      return 'Locked'
    default:
      return 'Synced'
  }
}

const failure = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.')

type Open = 'signin' | 'link' | 'held' | 'unlock' | null

/**
 * The account at the foot of the sidebar: signed out, a row to sign in;
 * signed in, you (the name messages go out under) and the vault this
 * workspace syncs with, with what you can do about it in its menu.
 */
export function AccountRow({ cloud }: { cloud: TeamCloud }) {
  useSyncExternalStore(cloud.subscribe, cloud.snapshot, cloud.snapshot)
  const status = useSyncStatus(cloud.client)
  const [at, setAt] = useState<HTMLElement | null>(null)
  const [open, setOpen] = useState<Open>(null)
  const user = cloud.user
  const client = cloud.client
  const link = client?.linked() ?? null

  if (!user || !client) {
    return (
      <>
        <button type="button" className="h-row t-me" onClick={() => setOpen('signin')}>
          <Icon name="cloud" size={16} />
          <span className="t-me-text">
            <span className="t-me-name">Sign in to sync</span>
            <span className="t-where">With your team</span>
          </span>
        </button>
        <SignIn open={open === 'signin'} cloud={cloud} onClose={() => setOpen(null)} />
      </>
    )
  }

  const words = syncWords(status)
  const where = link ? `${words} · ${link.name}` : words
  const items: MenuEntry[] = link
    ? [
        ...(status?.status === 'held' ? [{ label: 'Review held deletes', icon: 'alert' as const, onSelect: () => setOpen('held') }] : []),
        ...(status?.status === 'locked' ? [{ label: 'Unlock with passphrase', icon: 'lock' as const, onSelect: () => setOpen('unlock') }] : []),
        { label: 'Sync now', icon: 'sync', disabled: status?.status === 'locked', onSelect: () => void client.run() },
        { label: 'Stop syncing this workspace', icon: 'cloudOff', onSelect: () => client.unlink() },
        'separator',
        { label: 'Sign out', icon: 'logout', onSelect: () => void cloud.signOut() },
      ]
    : [{ label: 'Sync with a vault', icon: 'cloud', onSelect: () => setOpen('link') }, 'separator', { label: 'Sign out', icon: 'logout', onSelect: () => void cloud.signOut() }]

  return (
    <>
      <button
        type="button"
        className="h-row t-me"
        aria-haspopup="menu"
        aria-expanded={!!at}
        aria-label={`Signed in as ${personName(user)}. ${where}. Account and sync`}
        onClick={(e) => setAt(at ? null : e.currentTarget)}
      >
        <Icon name={!link ? 'cloudOff' : status?.status === 'syncing' ? 'sync' : status?.status === 'idle' ? 'cloud' : 'alert'} size={16} />
        <span className="t-me-text">
          <span className="t-me-name">{personName(user)}</span>
          <span className="t-where">{where}</span>
        </span>
        <Icon name="chevronDown" size={14} />
      </button>
      {at ? <Menu anchor={at} label="Account and sync" items={items} onClose={() => setAt(null)} /> : null}
      {/* Each opens fresh: nothing typed last time is still there */}
      {open === 'link' ? <LinkVault cloud={cloud} client={client} onClose={() => setOpen(null)} /> : null}
      {open === 'held' ? <HeldDeletes client={client} held={status?.held ?? []} onClose={() => setOpen(null)} /> : null}
      {open === 'unlock' ? <Unlock client={client} onClose={() => setOpen(null)} /> : null}
    </>
  )
}

/** Sign in, or make an account, with email and password (and a code when the account asks for one) */
export function SignIn({ open, cloud, onClose }: { open: boolean; cloud: TeamCloud; onClose(): void }) {
  const ids = { name: useId(), email: useId(), password: useId(), code: useId(), error: useId() }
  const [mode, setMode] = useState<'in' | 'up' | 'code'>('in')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const close = () => {
    setPassword('')
    setCode('')
    setError('')
    setMode('in')
    onClose()
  }
  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      const a = cloud.account
      if (mode === 'code') {
        await cloud.signedIn(await a.verifyTwoStep(code))
        return close()
      }
      const user = mode === 'up' ? await a.signUpEmail(name.trim(), email.trim(), password) : await a.signInEmail(email.trim(), password)
      if (user === TWO_STEP) return setMode('code')
      await cloud.signedIn(user)
      close()
    } catch (e) {
      setError(failure(e))
    } finally {
      setBusy(false)
    }
  }
  const ready = mode === 'code' ? !!code.trim() : !!email.trim() && !!password
  const title = mode === 'up' ? 'Create an account' : mode === 'code' ? 'Enter your code' : 'Sign in to sync'
  return (
    <Dialog open={open} onClose={close} title={title}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (ready && !busy) void submit()
        }}
      >
        <div className="h-dialog-body t-form">
          {mode === 'code' ? (
            <>
              <p>Enter the code from your authenticator app.</p>
              <label htmlFor={ids.code}>Code</label>
              <input
                id={ids.code}
                className="h-input"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                aria-invalid={!!error || undefined}
                aria-describedby={error ? ids.error : undefined}
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </>
          ) : (
            <>
              <p>Your team's vault syncs to this workspace, and messages and tasks go out under your account's name.</p>
              {mode === 'up' ? (
                <>
                  <label htmlFor={ids.name}>Name</label>
                  <input id={ids.name} className="h-input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
                </>
              ) : null}
              <label htmlFor={ids.email}>Email</label>
              <input id={ids.email} className="h-input" type="email" autoComplete="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
              <label htmlFor={ids.password}>Password</label>
              <input
                id={ids.password}
                className="h-input"
                type="password"
                autoComplete={mode === 'up' ? 'new-password' : 'current-password'}
                aria-invalid={!!error || undefined}
                aria-describedby={error ? ids.error : undefined}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </>
          )}
          {error ? (
            <p id={ids.error} className="t-save-failed" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div className="h-dialog-actions">
          {mode !== 'code' ? (
            <Button variant="ghost" className="t-form-switch" onClick={() => setMode(mode === 'up' ? 'in' : 'up')}>
              {mode === 'up' ? 'I have an account' : 'Create an account'}
            </Button>
          ) : null}
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" loading={busy} aria-disabled={!ready || undefined}>
            {mode === 'up' ? 'Create account' : mode === 'code' ? 'Verify' : 'Sign in'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/**
 * Pick the vault this workspace syncs with: one the account owns or that's
 * shared with it, an invite waiting for it, or a new one. Joining a vault
 * that has notes starts this browser's copy from them; a real folder's
 * notes and the vault's merge both ways instead, since they're the person's.
 */
function LinkVault({ cloud, client, onClose }: { cloud: TeamCloud; client: SyncClient; onClose(): void }) {
  const { team, folder } = useSession()
  const ids = { list: useId(), name: useId(), pass: useId(), fresh: useId(), error: useId() }
  const [vaults, setVaults] = useState<RemoteVault[] | null>(null)
  const [invites, setInvites] = useState<VaultInvite[]>([])
  const [confirmed, setConfirmed] = useState(true)
  const [canConfirm, setCanConfirm] = useState(true)
  const [choice, setChoice] = useState<string>('new')
  const [name, setName] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [fresh, setFresh] = useState(true)
  /** Starter files nobody changed are still in this browser's copy */
  const [samples, setSamples] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    const api = client.account
    // A real folder is the person's own: nothing in it is ever removed
    if (!folder) void cloud.hasSamples().then((has) => live && setSamples(has))
    Promise.all([api.vaults(), api.invites().catch(() => ({ invites: [], confirmed: true, canConfirm: true }))]).then(
      ([v, inv]) => {
        if (!live) return
        setVaults(v)
        setInvites(inv.invites)
        setConfirmed(inv.confirmed)
        setCanConfirm(inv.canConfirm)
        // Your team's vault is the likely pick: an invite, else a vault shared with you, else your own
        const first = inv.invites[0]?.id ?? v.find((x) => x.owner)?.id ?? v[0]?.id
        setChoice((c) => (c === 'new' && first ? first : c))
      },
      (e: unknown) => {
        if (!live) return
        setVaults([])
        setError(failure(e))
      },
    )
    return () => {
      live = false
    }
  }, [cloud, client, folder])
  const invite = invites.find((i) => i.id === choice) ?? null
  const picked = vaults?.find((v) => v.id === choice) ?? null
  const encrypted = invite ? invite.vault.encrypted : !!picked?.encryption
  // Only unchanged sample notes in this browser are ever removed, and only for a vault with notes of its own
  const canStartFresh = !folder && samples && (!!invite || (!!picked && picked.files > 0))
  const ready = choice === 'new' || ((!!invite || !!picked) && (!encrypted || !!passphrase))
  const link = async () => {
    setBusy(true)
    setError('')
    try {
      if (choice === 'new') await client.link({ create: name.trim() || team.info().name })
      else {
        let target = picked
        if (invite) {
          await client.account.answerInvite(invite.id, true)
          // Accepted: from here on it's one of your vaults, so trying again after a mistake doesn't need the invite
          const now = await client.account.vaults()
          setVaults(now)
          setInvites((list) => list.filter((i) => i.id !== invite.id))
          target = now.find((v) => v.id === invite.vault.id) ?? null
          if (!target) throw new Error('The vault isn’t there any more. Ask for a new invite.')
          setChoice(target.id)
        }
        if (!target) return
        // A wrong passphrase stops here, before anything in this browser changes
        if (target.encryption) await unlock(target.encryption, passphrase)
        if (canStartFresh && fresh && target.files > 0) await cloud.removeSamples()
        await client.link(target, target.encryption ? passphrase : undefined)
      }
      onClose()
    } catch (e) {
      setError(failure(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onClose={() => !busy && onClose()} title="Sync with a vault">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (ready && !busy) void link()
        }}
      >
        <div className="h-dialog-body t-form">
          <p>People the vault is shared with show up on the team, and every page keeps its history.</p>
          <fieldset className="t-choices" aria-describedby={error ? ids.error : undefined}>
            <legend className="t-sr">Vault</legend>
            {vaults === null ? <p className="t-note">Loading your vaults</p> : null}
            {invites.map((i) => (
              <label key={i.id} className="t-choice">
                <input type="radio" className="h-radio-input" name={ids.list} checked={choice === i.id} onChange={() => setChoice(i.id)} />
                <Icon name="mail" size={16} />
                <span className="t-me-text">
                  <span className="t-me-name">{i.vault.name}</span>
                  <span className="t-where">{`${i.from.name || i.from.email} invited you`}</span>
                </span>
              </label>
            ))}
            {vaults?.map((v) => (
              <label key={v.id} className="t-choice">
                <input type="radio" className="h-radio-input" name={ids.list} checked={choice === v.id} onChange={() => setChoice(v.id)} />
                <Icon name={v.encryption ? 'lock' : 'cloud'} size={16} />
                <span className="t-me-text">
                  <span className="t-me-name">{v.name}</span>
                  <span className="t-where">{v.owner ? `Shared by ${v.owner.name || v.owner.email}` : v.files === 1 ? '1 file' : `${v.files} files`}</span>
                </span>
              </label>
            ))}
            <label className="t-choice">
              <input type="radio" className="h-radio-input" name={ids.list} checked={choice === 'new'} onChange={() => setChoice('new')} />
              <Icon name="plus" size={16} />
              <span className="t-me-text">
                <span className="t-me-name">A new vault</span>
                <span className="t-where">With this workspace’s notes. Invite people to it from Hatch</span>
              </span>
            </label>
          </fieldset>
          {!confirmed ? (
            <>
              <p className="t-note">
                {canConfirm
                  ? 'Invites show once you confirm your email address. Until then, paste the invite link you were sent.'
                  : 'Joining a vault someone shared with you? Paste the invite link they sent.'}
              </p>
              <InviteLinkField
                disabled={busy}
                join={async ({ id, code }) => {
                  setError('')
                  const vault = await client.account.answerInvite(id, true, code)
                  // Joined: it's one of your vaults now, picked and ready to sync
                  const now = await client.account.vaults()
                  setVaults(now)
                  setChoice(now.some((v) => v.id === vault) ? vault : (now[0]?.id ?? 'new'))
                }}
              />
            </>
          ) : null}
          {choice === 'new' ? (
            <>
              <label htmlFor={ids.name}>Name</label>
              <input id={ids.name} className="h-input" placeholder={team.info().name} value={name} onChange={(e) => setName(e.target.value)} />
            </>
          ) : null}
          {choice !== 'new' && encrypted ? (
            <>
              <label htmlFor={ids.pass}>Passphrase</label>
              <input id={ids.pass} className="h-input" type="password" autoComplete="off" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
            </>
          ) : null}
          {choice !== 'new' ? (
            canStartFresh ? (
              <div className="t-switch-row">
                <span className="t-me-text">
                  <span className="t-me-name" aria-hidden="true">
                    Leave out the sample notes
                  </span>
                  <span className="t-note" id={ids.fresh}>
                    {fresh
                      ? 'Samples you haven’t changed are removed from this browser first. Your own notes are added to the vault.'
                      : 'Everything in this browser is added to the vault, samples too.'}
                  </span>
                </span>
                <Switch checked={fresh} onChange={setFresh} label="Leave out the sample notes" describedBy={ids.fresh} />
              </div>
            ) : (
              <p className="t-note">{folder ? 'Your folder’s notes and the vault’s are merged both ways.' : 'The notes in this browser are added to the vault.'}</p>
            )
          ) : null}
          {error ? (
            <p id={ids.error} className="t-save-failed" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div className="h-dialog-actions">
          <Button aria-disabled={busy || undefined} onClick={() => !busy && onClose()}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy} aria-disabled={!ready || undefined}>
            {invite ? 'Join and sync' : 'Sync'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** Files deleted here that sync held back, so a slip never empties the team's vault */
function HeldDeletes({ client, held, onClose }: { client: SyncClient; held: readonly string[]; onClose(): void }) {
  const [busy, setBusy] = useState<'keep' | 'delete' | null>(null)
  const [error, setError] = useState('')
  const act = async (kind: 'keep' | 'delete') => {
    setBusy(kind)
    setError('')
    try {
      if (kind === 'delete') await client.confirmDeletes([...held])
      else await client.restoreHeld([...held])
      onClose()
    } catch (e) {
      setError(failure(e))
    } finally {
      setBusy(null)
    }
  }
  return (
    <Dialog open onClose={() => !busy && onClose()} title="Delete these for everyone?">
      <div className="h-dialog-body">
        <p>These were deleted on this device. They stay in the vault until you say.</p>
        <ul className="t-held">
          {held.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
        {error ? (
          <p className="t-save-failed" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <div className="h-dialog-actions">
        <Button loading={busy === 'keep'} onClick={() => !busy && void act('keep')}>
          Put them back
        </Button>
        <Button variant="danger" loading={busy === 'delete'} onClick={() => !busy && void act('delete')}>
          Delete for everyone
        </Button>
      </div>
    </Dialog>
  )
}

/** An encrypted vault on a device that doesn't have its key yet */
function Unlock({ client, onClose }: { client: SyncClient; onClose(): void }) {
  const ids = { pass: useId(), error: useId() }
  const [passphrase, setPassphrase] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const close = () => {
    setPassphrase('')
    setError('')
    onClose()
  }
  return (
    <Dialog open onClose={() => !busy && close()} title="Unlock the vault">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (!passphrase || busy) return
          setBusy(true)
          setError('')
          client
            .unlockWith(passphrase)
            .then(close, (err: unknown) => setError(failure(err)))
            .finally(() => setBusy(false))
        }}
      >
        <div className="h-dialog-body t-form">
          <label htmlFor={ids.pass}>Passphrase</label>
          <input
            id={ids.pass}
            className="h-input"
            type="password"
            autoComplete="off"
            autoFocus
            aria-invalid={!!error || undefined}
            aria-describedby={error ? ids.error : undefined}
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
          />
          {error ? (
            <p id={ids.error} className="t-save-failed" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div className="h-dialog-actions">
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" loading={busy} aria-disabled={!passphrase || undefined}>
            Unlock
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
