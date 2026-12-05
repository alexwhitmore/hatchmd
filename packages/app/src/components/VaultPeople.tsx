import { type ShareRole, SyncError, type SentInvite, type VaultEvent, type VaultInvite, type VaultPerson, type VaultRole } from '@hatch/sync'
import { activityText, activityWhen } from '../activity.ts'
import { useCallback, useEffect, useId, useState } from 'react'
import { ApiFailure } from '@hatch/api'
import { isAction, usePending } from '../actions.ts'
import { useAppState, useStore } from '../store.ts'
import { Icon } from './Icon.tsx'
import { Select } from './Select.tsx'
import { VaultRules } from './VaultRules.tsx'
import { Button, Confirm } from './ui.tsx'
import { clearPendingInvite, inviteLink, pendingInvite, readInviteLink } from '../inviteLink.ts'

/** How long an invite lasts on the server (sharing.ts), to show one made here before it's sent */
const INVITE_DAYS = 14

/** Before the list first loads (opened offline), invites made here still show */
const NOBODY: { members: VaultPerson[]; invites: SentInvite[] } = { members: [], invites: [] }

/** Plans list features by title */
const FEATURE = 'Shared vaults'

const ROLE_LABEL: Record<VaultRole, string> = { owner: 'Owner', manager: 'Can manage', editor: 'Can edit', viewer: 'Can view', guest: 'Guest' }
const SHARE_ROLES: { value: ShareRole; label: string; help: string }[] = [
  { value: 'editor', label: 'Can edit', help: 'They read and change everything in the vault' },
  { value: 'viewer', label: 'Can view', help: 'They read the vault and change nothing' },
  { value: 'manager', label: 'Can manage', help: 'They edit, and invite and remove editors and viewers' },
  { value: 'guest', label: 'Guest', help: 'They see only the folders you open to them under Folder access' },
]

/**
 * The people a synced vault is shared with. The owner invites by email and
 * removes people. Everyone else sees who's in it and can leave.
 */
export function VaultPeople({ remote }: { remote: { id: string; name: string; encrypted?: boolean; owner?: string } }) {
  const store = useStore()
  const me = useAppState((s) => s.account.user?.id)
  const api = store.syncAccount
  const [people, setPeople] = useState<{ members: VaultPerson[]; invites: SentInvite[]; you?: { id: string; role: VaultRole } } | null>(null)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<ShareRole>('editor')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState('')
  const [removing, setRemoving] = useState<VaultPerson | null>(null)
  const [needsPlan, setNeedsPlan] = useState(false)
  // Invite links made on this device, by invite id. The server keeps only a hash, so a link shows only where it was made
  const [links, setLinks] = useState<Record<string, string>>({})
  const billing = useAppState((s) => s.account.user?.billing)
  // With billing on, the plan says whether sharing is included. The cheapest plan that has it is the one to offer.
  const current = billing?.plans.find((p) => p.id === billing.plan)
  const offer = billing && !current?.features.includes(FEATURE) ? billing.plans.filter((p) => p.features.includes(FEATURE)).toSorted((a, b) => a.price - b.price)[0] : undefined
  const ids = { h: useId(), input: useId(), help: useId() }
  const owner = !remote.owner
  // The server says what you may do. Until it answers, the owner manages and everyone else doesn't
  const mine: VaultRole | null = people?.you?.role ?? (owner ? 'owner' : null)
  const manager = mine === 'owner' || mine === 'manager'
  // Managers give editor and viewer. Only the owner makes managers
  // Guests need folder rules, which an encrypted vault can't have
  const giveable = SHARE_ROLES.filter((r) => (mine === 'owner' || r.value !== 'manager') && (!remote.encrypted || r.value !== 'guest'))

  // Invites made or canceled here show at once and reach the server when they can (actions.ts)
  const key = `vault:${remote.id}`
  // Invites canceled while they were still on their way: hidden until the server's id is known and the cancel goes
  const [dropped, setDropped] = useState<ReadonlySet<string>>(new Set())
  const pending = usePending(store.actions, key, people ?? NOBODY, (list, a) => {
    if (isAction(a, 'invite'))
      return { ...list, invites: [...list.invites, { id: a.id, email: a.input.body.email, role: a.input.body.role ?? 'editor', createdAt: a.at, expiresAt: a.at + INVITE_DAYS * 86_400_000 }] }
    if (isAction(a, 'cancelInvite')) return { ...list, invites: list.invites.filter((i) => i.id !== a.input.params.invite) }
    return list
  })
  const shown = dropped.size ? { ...pending, invites: pending.invites.filter((i) => !dropped.has(i.id)) } : pending
  const [version, setVersion] = useState(0)
  /** Read the list again after a change */
  const load = useCallback(() => setVersion((v) => v + 1), [])
  // Once the server took a change, its own list replaces the one shown
  useEffect(
    () =>
      store.actions.onAnswer((a, out) => {
        if (a.key !== key) return
        // The new invite takes its place with the server's id at once, so it can be canceled before the list comes back
        const made = isAction(a, 'invite') ? (out as { invite?: SentInvite & { link?: string } } | null)?.invite : undefined
        if (made) setPeople((p) => (p ? { ...p, invites: [...p.invites.filter((i) => i.id !== made.id), made] } : p))
        const link = made?.link
        if (made && link) setLinks((l) => ({ ...l, [made.id]: inviteLink(link, store.platform.kind === 'web') }))
        setVersion((v) => v + 1)
      }),
    [store, key],
  )
  useEffect(() => {
    if (!api) return
    let live = true
    const fetchPeople = async () => {
      try {
        const next = await api.people(remote.id)
        if (live) setPeople(next)
      } catch {
        // Offline or no access any more: sync says which
      }
    }
    void fetchPeople()
    return () => {
      live = false
    }
  }, [api, remote.id, version])

  if (!api) return null
  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label)
    setError(null)
    setStatus('')
    try {
      await fn()
    } catch (e) {
      if (e instanceof SyncError && e.code === 'plan') setNeedsPlan(true)
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }
  /** The server said no: the list goes back to what it has, and the reason shows */
  const refused = (e: unknown) => {
    if (e instanceof DOMException && e.name === 'AbortError') return
    if (e instanceof ApiFailure && e.code === 'plan') setNeedsPlan(true)
    setStatus('')
    setError(e instanceof Error ? e.message : String(e))
  }
  const invite = () => {
    const to = email.trim()
    setEmail('')
    setError(null)
    setStatus(`Invited ${to}. Copy the invite link and send it to them. They open it signed in to Hatch with that address.`)
    store.actions.run('invite', { params: { vault: remote.id }, body: { email: to, role } }, key).catch(refused)
  }
  const newLink = (inv: SentInvite) => {
    setError(null)
    setStatus(`Made a new invite link for ${inv.email}. The old one no longer works.`)
    store.actions.run('invite', { params: { vault: remote.id }, body: { email: inv.email, role: inv.role ?? 'editor' } }, key).catch(refused)
  }
  const copyLink = (inv: SentInvite, link: string) =>
    void navigator.clipboard.writeText(link).then(
      () => setStatus(`Copied the invite link for ${inv.email}.`),
      () => setError('Couldn’t copy. Your browser blocked the clipboard.'),
    )
  const cancel = (inv: SentInvite) => {
    setError(null)
    setStatus(`Canceled the invite to ${inv.email}.`)
    // Not sent yet (made offline): it's simply taken back
    if (store.actions.cancel(inv.id)) return
    const cancelInvite = (id: string) => store.actions.run('cancelInvite', { params: { vault: remote.id, invite: id } }, key).catch(refused)
    // Sent, but the server's answer isn't here yet: cancel it by the id the server gives it
    const made = store.actions.answer(inv.id)
    if (!made) return void cancelInvite(inv.id)
    setDropped((d) => new Set(d).add(inv.id))
    made
      .then((out) => {
        const id = (out as { invite?: { id: string } } | null)?.invite?.id
        if (id) void cancelInvite(id)
      })
      // The invite was refused, so there's nothing to cancel
      .catch(() => {})
      .finally(() =>
        setDropped((d) => {
          const next = new Set(d)
          next.delete(inv.id)
          return next
        }),
      )
  }
  const remove = (p: VaultPerson) =>
    run(p.id, async () => {
      await api.removePerson(remote.id, p.id)
      if (p.id === me) {
        store.unlinkCloud()
        return
      }
      setStatus(`Removed ${p.name || p.email}.`)
      load()
    })

  const changeRole = (p: VaultPerson, next: ShareRole) =>
    run(`role:${p.id}`, async () => {
      await api.setRole(remote.id, p.id, next)
      setStatus(next === 'guest' ? `${p.name || p.email} is a guest now, and sees only the folders opened to them.` : `${p.name || p.email} ${ROLE_LABEL[next].toLowerCase()} now.`)
      load()
    })
  /** Whether you may change or remove this person: never the owner, and only the owner touches a manager */
  // Servers from before roles don't say who you are: no pickers there
  const canChange = (p: VaultPerson) => !!people?.you && manager && p.id !== me && p.role !== 'owner' && (mine === 'owner' || p.role !== 'manager')

  const others = shown.members.filter((p) => p.role !== 'owner' || !owner)
  return (
    <section className="h-sync h-sync-people" aria-labelledby={ids.h}>
      <h3 className="h-sync-title" id={ids.h}>
        People
      </h3>
      <p className="h-settings-intro">
        {owner
          ? 'Everyone you add reads this vault on their own devices, and edits it unless they can only view. Their files count toward your storage.'
          : `${remote.owner} shares this vault with you.${mine ? ` You ${mine === 'viewer' ? 'can view it' : mine === 'manager' ? 'can edit it and manage who’s in it' : 'can edit it'}.` : ''}`}
        {manager && remote.encrypted ? ' It’s end-to-end encrypted, so tell people its passphrase yourself. Hatch never has it.' : ''}
      </p>
      {(others.length > 0 || shown.invites.length > 0) && (
        <ul className="h-sync-people-list" aria-label="People with access">
          {others.map((p) => (
            <li key={p.id} className="h-sync-person">
              <Icon name="user" size={16} />
              <span className="h-sync-person-text">
                <strong>{p.name || p.email}</strong>
                <span className="h-sync-meta">
                  {/* The picker shows the role of people you can change */}
                  {[p.name ? p.email : '', canChange(p) ? '' : ROLE_LABEL[p.role] + (p.id === me ? ', you' : '')].filter(Boolean).join('. ')}
                </span>
              </span>
              {canChange(p) && (
                <Select className="h-workspace-role" label={`Role for ${p.name || p.email}`} value={p.role as ShareRole} options={giveable} disabled={!!busy} onChange={(r) => void changeRole(p, r)} />
              )}
              {(canChange(p) || (p.id === me && p.role !== 'owner')) && (
                <Button size="sm" variant="ghost" className="danger-text" aria-disabled={!!busy} loading={busy === p.id} onClick={() => !busy && setRemoving(p)}>
                  {p.id === me ? 'Leave' : 'Remove'}
                </Button>
              )}
            </li>
          ))}
          {shown.invites.map((inv) => (
            <li key={inv.id} className="h-sync-person">
              <Icon name="mail" size={16} />
              <span className="h-sync-person-text">
                <strong>{inv.email}</strong>
                <span className="h-sync-meta">
                  {inv.role === 'guest' ? 'Invited as a guest' : `Invited to ${ROLE_LABEL[inv.role ?? 'editor'].toLowerCase().replace('can ', '')}`}. Waiting for them to accept.
                </span>
              </span>
              {manager &&
                (links[inv.id] ? (
                  <Button size="sm" onClick={() => copyLink(inv, links[inv.id]!)}>
                    Copy invite link
                  </Button>
                ) : (
                  // Links show only where they were made. A new one replaces the old, which stops working
                  <Button size="sm" variant="ghost" aria-disabled={!!busy} onClick={() => !busy && newLink(inv)}>
                    New invite link
                  </Button>
                ))}
              {manager && (
                <Button size="sm" variant="ghost" aria-disabled={!!busy} loading={busy === inv.id} onClick={() => !busy && cancel(inv)}>
                  Cancel invite
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {owner && offer ? (
        <>
          <p className="h-help">Sharing a vault comes with {offer.title}.</p>
          <div className="h-row-actions">
            <Button onClick={() => store.openSettings('plan')}>See plans</Button>
          </div>
        </>
      ) : (
        manager && (
          <form
            className="h-field"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              if (email.trim() && !busy) invite()
            }}
          >
            <label htmlFor={ids.input}>Invite by email</label>
            <div className="h-sync-invite">
              <input
                id={ids.input}
                className="h-input"
                type="email"
                value={email}
                placeholder="name@example.com"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                aria-describedby={ids.help}
                onChange={(e) => setEmail(e.target.value)}
              />
              <Select className="h-workspace-role" label="Role" value={role} options={giveable} onChange={setRole} />
              <Button type="submit" aria-disabled={!email.trim() || !!busy} loading={busy === 'invite'}>
                Invite
              </Button>
            </div>
            <small id={ids.help} className="h-help">
              {giveable.find((r) => r.value === role)?.help}. You get a link to send them. They open it signed in to Hatch with this address, or confirm the address and accept under Account and sync.
            </small>
          </form>
        )
      )}
      <p className="sr-only" role="status">
        {status}
      </p>
      {status && <p className="h-help">{status}</p>}
      {error && (
        <p className="h-form-error" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
      {needsPlan && !offer && (
        <div className="h-row-actions">
          <Button onClick={() => store.openSettings('plan')}>See plans</Button>
        </div>
      )}
      {people && others.length > 0 && manager && !remote.encrypted && <VaultRules vault={remote.id} people={shown.members} mine={mine === 'owner' ? 'owner' : 'manager'} />}
      {people && others.length > 0 && <VaultActivity vault={remote.id} />}
      <Confirm
        open={!!removing}
        title={removing?.id === me ? `Leave “${remote.name}”?` : `Remove ${removing?.name || removing?.email}?`}
        body={
          removing?.id === me
            ? 'This device stops syncing it. The files already here stay. The owner or a manager can invite you again.'
            : 'They stop getting changes. The copy already on their devices stays there.'
        }
        action={removing?.id === me ? 'Leave' : 'Remove'}
        onResult={(ok) => {
          const p = removing
          setRemoving(null)
          if (ok && p) void remove(p)
        }}
      />
    </section>
  )
}

/** How many events show at first, and how many more each time */
const ACTIVITY_STEP = 20

/**
 * Who changed what in a shared vault: invites, people joining and leaving,
 * and changes to the sites its team works on. Read when asked, not on open.
 */
function VaultActivity({ vault }: { vault: string }) {
  const store = useStore()
  const me = useAppState((s) => s.account.user?.id)
  const [events, setEvents] = useState<VaultEvent[] | null>(null)
  const [shown, setShown] = useState(ACTIVITY_STEP)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const id = useId()
  const api = store.syncAccount
  if (!api) return null
  const load = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      setEvents(await api.activity(vault))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="h-sync-activity">
      <h4 className="h-sync-subtitle" id={id}>
        Activity
      </h4>
      {events === null ? (
        <div className="h-row-actions">
          <Button size="sm" loading={busy} onClick={() => void load()}>
            Show activity
          </Button>
        </div>
      ) : events.length === 0 ? (
        <p className="h-help">Nothing yet. Invites, people joining and leaving, and changes to this vault’s sites show here.</p>
      ) : (
        <>
          <ul className="h-sync-people-list" aria-labelledby={id}>
            {events.slice(0, shown).map((e) => (
              <li key={e.id} className="h-sync-person">
                <Icon name="history" size={16} />
                <span className="h-sync-person-text">
                  <span className="h-sync-event">{activityText(e, me)}</span>
                  <span className="h-sync-meta">{activityWhen(e.at)}</span>
                </span>
              </li>
            ))}
          </ul>
          {events.length > shown && (
            <div className="h-row-actions">
              <Button size="sm" variant="ghost" onClick={() => setShown((n) => n + ACTIVITY_STEP)}>
                Show more
              </Button>
            </div>
          )}
        </>
      )}
      {error && (
        <p className="h-form-error" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
    </div>
  )
}

/**
 * Invites to other people's vaults. They show once the account's address is
 * confirmed, so before a vault syncs this asks for that instead.
 */
export function VaultInvites({ linked, onAccepted }: { linked: boolean; onAccepted?(invite?: VaultInvite): void | Promise<void> }) {
  const store = useStore()
  const email = useAppState((s) => s.account.user?.email)
  const api = store.syncAccount
  const [open, setOpen] = useState<{ invites: VaultInvite[]; confirmed: boolean; canConfirm?: boolean } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState('')
  const [version, setVersion] = useState(0)
  // An invite link opens Account and sync with its code (inviteLink.ts)
  const [link, setLink] = useState(pendingInvite)
  const linkId = useId()
  useEffect(() => {
    if (!api) return
    let live = true
    const fetchInvites = async () => {
      try {
        const next = await api.invites()
        if (live) setOpen(next)
      } catch {
        // Offline: the list fills in next time
      }
    }
    void fetchInvites()
    return () => {
      live = false
    }
  }, [api, version])
  // The confirmation link opens in another tab: look again on coming back
  useEffect(() => {
    if (open?.confirmed !== false) return
    const again = () => setVersion((v) => v + 1)
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [open?.confirmed])

  if (!api || !open) return null
  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label)
    setError(null)
    setStatus('')
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }
  const answer = (inv: VaultInvite, accept: boolean) =>
    run(`${inv.id}:${accept}`, async () => {
      await api.answerInvite(inv.id, accept)
      setVersion((v) => v + 1)
      if (!accept) return setStatus(`Declined the invite to “${inv.vault.name}”.`)
      setStatus(linked ? `Joined “${inv.vault.name}”. To sync it, open another vault on this device and choose it under Sync.` : `Joined “${inv.vault.name}”. Choose it below to sync it here.`)
      await onAccepted?.(inv)
    })
  const joinByLink = () =>
    run('link', async () => {
      const parsed = readInviteLink(link)
      if (!parsed) throw new Error('That isn’t an invite link. Copy the whole link you were sent.')
      await api.answerInvite(parsed.id, true, parsed.code)
      clearPendingInvite()
      setLink('')
      setVersion((v) => v + 1)
      setStatus(linked ? 'Joined the vault. To sync it, open another vault on this device and choose it under Sync.' : 'Joined the vault. Choose it below to sync it here.')
      await onAccepted?.()
    })
  const resend = (to: string) =>
    run('resend', async () => {
      await api.resendConfirmation(to)
      setStatus(`Sent a new link to ${to}.`)
    })
  const errorEl = error && (
    <p className="h-form-error" role="alert">
      <Icon name="alert" size={14} /> {error}
    </p>
  )
  const statusEl = (
    <>
      <p className="sr-only" role="status">
        {status}
      </p>
      {status && <p className="h-help">{status}</p>}
    </>
  )

  const linkForm = (
    <form
      className="h-field"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (link.trim() && !busy) void joinByLink()
      }}
    >
      <label htmlFor={linkId}>Join with an invite link</label>
      <div className="h-sync-invite">
        <input
          id={linkId}
          className="h-input"
          value={link}
          placeholder="Paste the link you were sent"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          onChange={(e) => setLink(e.target.value)}
        />
        <Button type="submit" aria-disabled={!link.trim() || !!busy} loading={busy === 'link'}>
          Join
        </Button>
      </div>
    </form>
  )

  // Once a vault is syncing, the hint about confirming would only be noise: just the field for a link
  if (!open.confirmed && linked)
    return (
      <section className="h-sync" aria-label="Invites">
        <h3 className="h-sync-title">Invites</h3>
        {linkForm}
        {statusEl}
        {errorEl}
      </section>
    )
  if (!open.confirmed) {
    return (
      <div className="h-sync-confirm">
        {open.canConfirm === false ? (
          <p className="h-help">To join a vault someone shared with you, open the invite link they sent you.</p>
        ) : (
          <>
            <p className="h-help">Confirm your email to see vaults people share with you. Open the link Hatch sent{email ? ` to ${email}` : ''}, or the invite link you were sent.</p>
            {email && (
              <Button size="sm" aria-disabled={!!busy} loading={busy === 'resend'} onClick={() => !busy && void resend(email)}>
                Send the link again
              </Button>
            )}
          </>
        )}
        {linkForm}
        {statusEl}
        {errorEl}
      </div>
    )
  }
  const body = (
    <>
      {open.invites.length > 0 && (
        <ul className="h-sync-people-list" aria-label="Invites">
          {open.invites.map((inv) => (
            <li key={inv.id} className="h-sync-person">
              <Icon name="mail" size={16} />
              <span className="h-sync-person-text">
                <strong>{inv.vault.name}</strong>
                <span className="h-sync-meta">
                  {inv.from.name || inv.from.email} invited you to edit it.{inv.vault.encrypted ? ' Ask them for its passphrase.' : ''}
                </span>
              </span>
              <span className="h-row-actions">
                <Button size="sm" variant="primary" aria-disabled={!!busy} loading={busy === `${inv.id}:true`} onClick={() => !busy && void answer(inv, true)}>
                  Accept
                </Button>
                <Button size="sm" variant="ghost" aria-disabled={!!busy} loading={busy === `${inv.id}:false`} onClick={() => !busy && void answer(inv, false)}>
                  Decline
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {statusEl}
      {errorEl}
    </>
  )
  if (!linked) return body
  if (!open.invites.length && !status && !error) return null
  return (
    <section className="h-sync" aria-label="Invites">
      <h3 className="h-sync-title">Invites</h3>
      {body}
    </section>
  )
}
