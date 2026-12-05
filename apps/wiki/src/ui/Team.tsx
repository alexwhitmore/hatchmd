import { Button, Confirm, Icon, InviteLinkField, Select } from '@hatch/app/ui'
import { useMembers } from '@hatch/react'
import type { RemoteVault, ShareRole, VaultInvite, VaultPerson, VaultRole } from '@hatch/sync'
import { useEffect, useId, useState } from 'react'
import { ago, useCloud, useSession } from './state.ts'
import { openedHere, openHere } from '../cloud.ts'

export const ROLE_LABEL: Record<VaultRole, string> = { owner: 'Owner', manager: 'Can manage', editor: 'Can edit', viewer: 'Can view', guest: 'Guest' }
const SHARE_ROLES: { value: ShareRole; label: string; hint: string }[] = [
  { value: 'editor', label: 'Can edit', hint: 'Reads and changes every collection' },
  { value: 'viewer', label: 'Can view', hint: 'Reads every collection, changes nothing' },
  { value: 'manager', label: 'Can manage', hint: 'Edits, and invites and removes people' },
  { value: 'guest', label: 'Guest', hint: 'Sees only collections opened to them under Access' },
]

const message = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Something went wrong')

/**
 * Sign in, put the wiki on the server, and share it: the people in it, their
 * roles and invites. Sync is the notes app's, so pages, comments and history
 * reach everyone the same way.
 */
export function TeamView() {
  const { cloud } = useSession()
  const state = useCloud()
  let body: React.ReactNode
  if (!state.server) body = <p className="t-quiet">This wiki isn't set up with a Hatch server, so it stays on this device. Agents and other apps can still share its folder.</p>
  else if (state.checking) body = null
  else if (!state.user)
    body = (
      <>
        {state.linkedAway ? <LinkedAway /> : null}
        <SignIn />
      </>
    )
  else if (state.linkedAway) body = <LinkedAway />
  else if (!state.sync.remote) body = <Link />
  else body = <Shared />
  return (
    <div className="t-page w-team">
      <header className="t-head">
        <h1>Team and sync</h1>
      </header>
      {body}
      {openedHere() ? (
        <section className="w-team-section" aria-labelledby="w-own">
          <h2 id="w-own">This browser's own wiki</h2>
          <p className="t-quiet">This wiki was opened from the server. The one this browser had before is kept as it was.</p>
          <Button
            size="sm"
            onClick={() => {
              openHere(null)
              location.reload()
            }}
          >
            Go back to it
          </Button>
        </section>
      ) : null}
      {state.user ? (
        <section className="w-team-section" aria-labelledby="w-account">
          <h2 id="w-account">Account</h2>
          <p className="t-quiet">
            Signed in as {state.user.name} ({state.user.email})
          </p>
          <Button size="sm" onClick={() => void cloud.signOut()}>
            Sign out
          </Button>
        </section>
      ) : null}
    </div>
  )
}

/** Synced before under an account that isn't signed in now: read-only until you sign in, or stop syncing it here */
function LinkedAway() {
  const { cloud } = useSession()
  const { user } = useCloud()
  const [stopping, setStopping] = useState(false)
  return (
    <section className="w-team-section" aria-labelledby="w-away">
      <h2 id="w-away">This wiki is shared</h2>
      <p className="t-quiet">
        {user ? 'It syncs with another account on this device. Sign in to that one to change it.' : 'Sign in to the account it syncs with to change it.'} Or stop syncing it on this device, and the
        pages here become yours alone.
      </p>
      <Button size="sm" onClick={() => setStopping(true)}>
        Stop syncing on this device
      </Button>
      <Confirm
        open={stopping}
        title="Stop syncing on this device?"
        body="The pages here stay, and so does the wiki on the server. Changes made here won't reach it."
        action="Stop syncing"
        onResult={(ok) => {
          setStopping(false)
          if (ok) cloud.forgetLink()
        }}
      />
    </section>
  )
}

function SignIn() {
  const { cloud } = useSession()
  const [mode, setMode] = useState<'in' | 'up' | 'code'>('in')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const errId = useId()
  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      if (mode === 'up') await cloud.signUp(name.trim(), email.trim(), password)
      else if (mode === 'code') await cloud.verifyTwoStep(code.trim())
      else if ((await cloud.signIn(email.trim(), password)) !== 'done') setMode('code')
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  const field = (label: string, value: string, set: (v: string) => void, type = 'text', autoComplete?: string) => (
    <label className="w-field">
      <span>{label}</span>
      <input
        className="h-input"
        type={type}
        value={value}
        autoComplete={autoComplete}
        aria-invalid={!!error || undefined}
        aria-describedby={error ? errId : undefined}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  )
  return (
    <section className="w-team-section" aria-labelledby="w-signin">
      <h2 id="w-signin">{mode === 'up' ? 'Create an account' : 'Sign in'}</h2>
      <p className="t-quiet">Sign in to sync this wiki and share it with your team. Without an account it stays on this device.</p>
      <form
        className="w-form"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {mode === 'code' ? (
          field('Code from your authenticator app', code, setCode, 'text', 'one-time-code')
        ) : (
          <>
            {mode === 'up' ? field('Name', name, setName, 'text', 'name') : null}
            {field('Email', email, setEmail, 'email', 'email')}
            {field('Password', password, setPassword, 'password', mode === 'up' ? 'new-password' : 'current-password')}
          </>
        )}
        {error ? (
          <p id={errId} className="h-form-error" role="alert">
            <Icon name="alert" size={14} /> {error}
          </p>
        ) : null}
        <div className="w-form-actions">
          <Button type="submit" variant="primary" disabled={busy || (mode === 'code' ? !code.trim() : !email.trim() || !password || (mode === 'up' && !name.trim()))}>
            {mode === 'up' ? 'Create account' : mode === 'code' ? 'Verify' : 'Sign in'}
          </Button>
          {mode !== 'code' ? (
            <Button variant="ghost" onClick={() => setMode(mode === 'up' ? 'in' : 'up')}>
              {mode === 'up' ? 'I have an account' : 'Create an account'}
            </Button>
          ) : null}
        </div>
      </form>
    </section>
  )
}

/** Signed in, the wiki is still only here: put it on the server, or join one shared with you */
function Link() {
  const session = useSession()
  const { wiki, cloud } = session
  const [remotes, setRemotes] = useState<RemoteVault[] | null>(null)
  const [invites, setInvites] = useState<VaultInvite[]>([])
  const [confirmed, setConfirmed] = useState(true)
  const [canConfirm, setCanConfirm] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Loaded on arrival, and again after an invite is answered
  const [round, setRound] = useState(0)
  useEffect(() => {
    const api = cloud.sync?.account
    if (!api) return
    let live = true
    Promise.all([cloud.remotes(), api.invites().catch(() => ({ invites: [] as VaultInvite[], confirmed: true, canConfirm: true }))]).then(
      ([r, i]) => {
        if (!live) return
        setRemotes(r)
        setInvites(i.invites)
        setConfirmed(i.confirmed)
        setCanConfirm(i.canConfirm)
      },
      (e: unknown) => live && setError(message(e)),
    )
    return () => {
      live = false
    }
  }, [cloud, round])
  const answer = (id: string, accept: boolean) =>
    act(async () => {
      await cloud.sync!.account.answerInvite(id, accept)
      setRound((n) => n + 1)
    })
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  const name = wiki.info().name
  const shared = remotes?.filter((r) => r.role && r.role !== 'owner') ?? []
  const mine = remotes?.filter((r) => !r.role || r.role === 'owner') ?? []
  return (
    <>
      <section className="w-team-section" aria-labelledby="w-put">
        <h2 id="w-put">Share this wiki</h2>
        <p className="t-quiet">It goes to your account on the server and syncs from then on. Then invite your team.</p>
        <Button variant="primary" disabled={busy} onClick={() => void act(() => cloud.link({ create: name }))}>
          Put {name} on the server
        </Button>
      </section>
      {invites.length ? (
        <section className="w-team-section" aria-labelledby="w-invites">
          <h2 id="w-invites">Invites</h2>
          <ul className="w-people">
            {invites.map((i) => (
              <li key={i.id} className="w-person">
                <span className="w-person-text">
                  <span>{i.vault.name}</span>
                  <span className="t-quiet">From {i.from.name || i.from.email}</span>
                </span>
                <Button size="sm" variant="primary" disabled={busy} onClick={() => void answer(i.id, true)}>
                  Accept
                </Button>
                <Button size="sm" disabled={busy} onClick={() => void answer(i.id, false)}>
                  Decline
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {!confirmed ? (
        <section className="w-team-section" aria-labelledby="w-invite-link">
          <h2 id="w-invite-link">Invited to a wiki?</h2>
          <p className="t-quiet">{canConfirm ? 'Invites show here once you confirm your email address. Until then, paste the invite link you were sent.' : 'Paste the invite link you were sent.'}</p>
          <InviteLinkField
            disabled={busy}
            join={async ({ id, code }) => {
              setError('')
              await cloud.sync!.account.answerInvite(id, true, code)
              // Joined: it shows below, ready to open
              setRound((n) => n + 1)
            }}
          />
        </section>
      ) : null}
      {shared.length || mine.length ? (
        <section className="w-team-section" aria-labelledby="w-join">
          <h2 id="w-join">Or open one that's on the server</h2>
          <p className="t-quiet">It opens as a wiki of its own in this browser. This one stays as it is, and Team and sync takes you back to it.</p>
          <ul className="w-people">
            {[...shared, ...mine].map((r) => (
              <li key={r.id} className="w-person">
                <span className="w-person-text">
                  <span>{r.name}</span>
                  <span className="t-quiet">{r.owner && r.role !== 'owner' ? `Shared by ${r.owner.name || r.owner.email}` : 'Yours'}</span>
                </span>
                <Button
                  size="sm"
                  disabled={busy || !!r.encryption}
                  onClick={() =>
                    void act(async () => {
                      await cloud.join(r)
                      location.reload()
                    })
                  }
                >
                  {r.encryption ? 'Encrypted' : 'Open'}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {error ? (
        <p className="h-form-error" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      ) : null}
    </>
  )
}

/** The wiki is on the server: how sync is doing, and who it's shared with */
function Shared() {
  const { cloud } = useSession()
  const state = useCloud()
  const remote = state.sync.remote!
  const team = cloud.team()
  const { members, me, error, reload } = useMembers(team)
  const manager = me?.role === 'owner' || me?.role === 'manager'
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<ShareRole>('editor')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [sent, setSent] = useState('')
  const [removing, setRemoving] = useState<VaultPerson | null>(null)
  const [stopping, setStopping] = useState(false)
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setProblem('')
    try {
      await fn()
    } catch (e) {
      setProblem(message(e))
    } finally {
      setBusy(false)
    }
  }
  const invite = () =>
    act(async () => {
      await team!.invite(email.trim(), role)
      setSent(`Invited ${email.trim()}. They sign in to Hatch with that address and accept it under Team and sync.`)
      setEmail('')
      reload()
    })
  const status = state.sync
  const when = status.lastSync ? `Synced ${ago(status.lastSync).toLowerCase()}` : 'Not synced yet'
  const line =
    status.status === 'syncing'
      ? 'Syncing'
      : status.status === 'offline'
        ? 'Offline. Changes go up when you’re back'
        : status.status === 'error' || status.status === 'held'
          ? status.error || 'Sync needs you'
          : when
  const roles = SHARE_ROLES.filter((r) => me?.role === 'owner' || r.value !== 'manager')
  return (
    <>
      <section className="w-team-section" aria-labelledby="w-sync">
        <h2 id="w-sync">Sync</h2>
        <p className="w-sync-line" role="status">
          <span className="w-dot" data-state={status.status} aria-hidden="true" />
          <span>
            {remote.name}
            {remote.owner ? `, shared by ${remote.owner}` : ''}. {line}
          </span>
        </p>
        <div className="w-form-actions">
          <Button size="sm" disabled={status.status === 'syncing'} onClick={() => void cloud.syncNow()}>
            Sync now
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setStopping(true)}>
            Stop syncing on this device
          </Button>
        </div>
        {status.status === 'held' && status.held.length ? (
          <div className="w-held" role="alert">
            <p>{status.held.length === 1 ? '1 page was' : `${status.held.length} pages were`} deleted on this device. Sync waits for you before deleting them for everyone.</p>
            <div className="w-form-actions">
              <Button size="sm" variant="primary" disabled={busy} onClick={() => void act(async () => cloud.confirmDeletes(status.held))}>
                Delete for everyone
              </Button>
              <Button size="sm" disabled={busy} onClick={() => void act(() => cloud.restoreHeld(status.held))}>
                Bring them back
              </Button>
            </div>
          </div>
        ) : null}
        {status.refused?.length ? (
          <p className="t-quiet">{status.refused.length === 1 ? '1 change stays on this device' : `${status.refused.length} changes stay on this device`}: you can only read where they are.</p>
        ) : null}
      </section>
      {team ? (
        <section className="w-team-section" aria-labelledby="w-people">
          <h2 id="w-people">People</h2>
          {error ? <p className="t-quiet">Couldn't load who's in this wiki. {error}</p> : null}
          <ul className="w-people">
            {members.map((m) => (
              <li key={m.id} className="w-person">
                <span className="w-person-text">
                  <span>
                    {m.name || m.email}
                    {m.id === me?.id ? ' (you)' : ''}
                  </span>
                  <span className="t-quiet">{m.email}</span>
                </span>
                {manager && m.role !== 'owner' && m.id !== me?.id && (me?.role === 'owner' || m.role !== 'manager') ? (
                  <Select
                    size="sm"
                    label={`Role for ${m.name || m.email}`}
                    value={m.role}
                    options={roles.map((r) => ({ value: r.value, label: r.label }))}
                    onChange={(r) => void act(() => team.setRole(m.id, r))}
                  />
                ) : (
                  <span className="t-quiet">{ROLE_LABEL[m.role]}</span>
                )}
                {m.role !== 'owner' && (manager || m.id === me?.id) ? (
                  <Button size="sm" variant="ghost" onClick={() => setRemoving(m)}>
                    {m.id === me?.id ? 'Leave' : 'Remove'}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {manager ? (
            <form
              className="w-invite"
              onSubmit={(e) => {
                e.preventDefault()
                if (email.trim()) void invite()
              }}
            >
              <input className="h-input" type="email" aria-label="Invite by email" placeholder="name@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
              <Select label="Role for the invite" value={role} options={roles.map((r) => ({ value: r.value, label: r.label, hint: r.hint }))} onChange={setRole} />
              <Button type="submit" variant="primary" disabled={busy || !email.trim()}>
                Invite
              </Button>
            </form>
          ) : null}
          {sent ? (
            <p className="t-quiet" role="status">
              {sent}
            </p>
          ) : null}
          {manager ? <p className="t-quiet">Who sees each collection: open the collection's menu, then Access.</p> : null}
        </section>
      ) : null}
      {problem ? (
        <p className="h-form-error" role="alert">
          <Icon name="alert" size={14} /> {problem}
        </p>
      ) : null}
      <Confirm
        open={!!removing}
        title={removing?.id === me?.id ? 'Leave this wiki?' : `Remove ${removing?.name || removing?.email}?`}
        body={removing?.id === me?.id ? 'It stops syncing for you. The copy on this device stays.' : 'They lose access. Their copy on their own devices stays.'}
        action={removing?.id === me?.id ? 'Leave' : 'Remove'}
        onResult={(ok) => {
          const m = removing
          setRemoving(null)
          if (ok && m && team)
            void act(async () => {
              await team.remove(m.id)
              // Left: the wiki stays here, no longer synced
              if (m.id === me?.id) cloud.unlink()
            })
        }}
      />
      <Confirm
        open={stopping}
        title="Stop syncing on this device?"
        body="The pages here stay, and so does the wiki on the server. Changes made here stop going up."
        action="Stop syncing"
        onResult={(ok) => {
          setStopping(false)
          if (ok) cloud.unlink()
        }}
      />
    </>
  )
}
