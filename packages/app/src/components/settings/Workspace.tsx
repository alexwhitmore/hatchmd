import type { Out, routes } from '@hatch/api'
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { useAppState, useStore } from '../../store.ts'
import { roleLabel, ROLES, type InviteToMe, type WorkspaceInvite, type WorkspaceMember, type WorkspaceRole, type WorkspaceSummary, workspacesClient, type WorkspacesClient } from '../../workspaces.ts'
import { Icon } from '../Icon.tsx'
import { Button, Confirm, Dialog, SwitchRow } from '../ui.tsx'
import { Row } from './Row.tsx'
import { Provisioning } from './Provisioning.tsx'
import { SingleSignOn } from './SingleSignOn.tsx'
import { WorkspaceActivity } from './WorkspaceActivity.tsx'
import { Select } from '../Select.tsx'

type Workspace = Out<typeof routes.workspace>['workspace']
const MANAGERS: readonly string[] = ['owner', 'admin']

/**
 * Workspaces: a team's people, its shared vaults, and its rules.
 * Settings, Workspace. Shows once signed in.
 */
export function WorkspaceSettings() {
  const ac = useStore().accountClient
  const signedIn = useAppState((s) => !!s.account.user)
  const client = useMemo(() => (ac?.request ? workspacesClient(ac.request.bind(ac)) : null), [ac])
  const [list, setList] = useState<WorkspaceSummary[] | null>(null)
  const [invites, setInvites] = useState<InviteToMe[]>([])
  const [confirmed, setConfirmed] = useState(true)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((v) => v + 1), [])

  useEffect(() => {
    if (!client || !signedIn) return
    let live = true
    const load = async () => {
      try {
        const [l, i] = await Promise.all([client.list(), client.invitesToMe().catch(() => ({ invites: [], confirmed: true }))])
        if (!live) return
        setList(l)
        setInvites(i.invites)
        setConfirmed(i.confirmed)
        setError(null)
      } catch (e) {
        if (live) setError((e as Error).message)
      }
    }
    void load()
    return () => {
      live = false
    }
  }, [client, signedIn, version])

  if (!client || !signedIn) return <p className="h-settings-intro">Sign in under Account and sync to make a workspace or join one.</p>
  return (
    <>
      <p className="h-settings-intro">A workspace shares vaults with your team. Each person gets a role, and the workspace’s rules apply to everyone in it.</p>
      {!confirmed && <p className="h-help">Invites to a workspace show here once you confirm your email address. Look for the link in your inbox.</p>}
      {invites.length > 0 && <Invites client={client} invites={invites} onChange={reload} />}
      {list?.map((w) => (
        <WorkspacePanel key={w.id} client={client} id={w.id} onGone={reload} />
      ))}
      {list && (
        <Row
          label={list.length ? 'Another workspace' : 'Make a workspace'}
          description={list.length ? 'For a different team or company.' : 'You’ll be its owner. Invite people next.'}
          control={
            <Button variant={list.length ? 'default' : 'primary'} onClick={() => setCreating(true)}>
              New workspace
            </Button>
          }
        />
      )}
      {error && (
        <p className="h-form-error" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
      {creating && (
        <CreateWorkspace
          client={client}
          onClose={(made) => {
            setCreating(false)
            if (made) reload()
          }}
        />
      )}
    </>
  )
}

function CreateWorkspace({ client, onClose }: { client: WorkspacesClient; onClose: (made: boolean) => void }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ids = { name: useId(), body: useId(), err: useId() }
  return (
    <Dialog open onClose={() => onClose(false)} title="New workspace" describedBy={ids.body} className="h-confirm h-security-dialog">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!name.trim() || busy) return
          setBusy(true)
          setError(null)
          client
            .create(name.trim())
            .then(() => onClose(true))
            .catch((err: unknown) => setError((err as Error).message))
            .finally(() => setBusy(false))
        }}
      >
        <p id={ids.body}>Usually your team or company name. You can invite people once it’s made.</p>
        <div className="h-field">
          <label htmlFor={ids.name}>Name</label>
          <input
            id={ids.name}
            className="h-input"
            value={name}
            maxLength={80}
            required
            autoFocus
            autoComplete="organization"
            aria-describedby={error ? ids.err : undefined}
            aria-invalid={!!error}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        {error && (
          <p className="h-form-error" id={ids.err} role="alert">
            <Icon name="alert" size={14} /> {error}
          </p>
        )}
        <div className="h-confirm-actions">
          <Button onClick={() => onClose(false)}>Cancel</Button>
          <Button variant="primary" type="submit" loading={busy} aria-disabled={!name.trim()}>
            Make workspace
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** Invites to someone else's workspace */
function Invites({ client, invites, onChange }: { client: WorkspacesClient; invites: InviteToMe[]; onChange: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const answer = (inv: InviteToMe, yes: boolean) => {
    setBusy(inv.id + yes)
    setError(null)
    ;(yes ? client.accept(inv.id) : client.decline(inv.id))
      .then(onChange)
      .catch((e: unknown) => setError((e as Error).message))
      .finally(() => setBusy(null))
  }
  return (
    <>
      {invites.map((inv) => (
        <Row
          key={inv.id}
          label={`Join ${inv.workspace}`}
          description={`You’re invited as ${roleLabel(inv.role).toLowerCase()}.`}
          control={
            <div className="h-row-actions">
              <Button variant="ghost" loading={busy === inv.id + false} onClick={() => !busy && answer(inv, false)}>
                Decline
              </Button>
              <Button variant="primary" loading={busy === inv.id + true} onClick={() => !busy && answer(inv, true)}>
                Join
              </Button>
            </div>
          }
        />
      ))}
      {error && (
        <p className="h-form-error" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
    </>
  )
}

function WorkspacePanel({ client, id, onGone }: { client: WorkspacesClient; id: string; onGone: () => void }) {
  const me = useAppState((s) => s.account.user?.id)
  const [ws, setWs] = useState<Workspace | null>(null)
  const [people, setPeople] = useState<{ members: WorkspaceMember[]; invites: WorkspaceInvite[] } | null>(null)
  const [version, setVersion] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const reload = useCallback(() => setVersion((v) => v + 1), [])
  const titleId = useId()

  useEffect(() => {
    let live = true
    const load = async () => {
      try {
        const [w, p] = await Promise.all([client.workspace({ params: { workspace: id } }), client.people(id)])
        if (!live) return
        setWs(w.workspace)
        setPeople(p)
      } catch (e) {
        if (live) setError((e as Error).message)
      }
    }
    void load()
    return () => {
      live = false
    }
  }, [client, id, version])

  /** Runs a change, shows what went wrong, and reads the workspace again */
  const run = async (fn: () => Promise<unknown>) => {
    setError(null)
    try {
      await fn()
      reload()
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    }
  }

  if (!ws || !people)
    return error ? (
      <p className="h-form-error" role="alert">
        <Icon name="alert" size={14} /> {error}
      </p>
    ) : null
  const manages = MANAGERS.includes(ws.role)
  return (
    <section className="h-workspace" aria-labelledby={titleId}>
      <h3 className="h-settings-section" id={titleId}>
        {ws.name}
      </h3>
      <People ws={ws} people={people} me={me} client={client} run={run} onLeft={onGone} />
      <Vaults ws={ws} client={client} run={run} />
      {manages && <Rules ws={ws} client={client} run={run} />}
      {manages && <SingleSignOn ws={ws} client={client} run={run} />}
      {manages && <Provisioning ws={ws} client={client} run={run} />}
      {manages && <WorkspaceActivity ws={ws} client={client} run={run} />}
      {error && (
        <p className="h-form-error" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
    </section>
  )
}

type Run = (fn: () => Promise<unknown>) => Promise<boolean>

// -- People ---------------------------------------------------------------------------------

function People({
  ws,
  people,
  me,
  client,
  run,
  onLeft,
}: {
  ws: Workspace
  people: { members: WorkspaceMember[]; invites: WorkspaceInvite[] }
  me?: string
  client: WorkspacesClient
  run: Run
  onLeft: () => void
}) {
  const manages = MANAGERS.includes(ws.role)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<WorkspaceRole>('member')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [removing, setRemoving] = useState<WorkspaceMember | null>(null)
  const ids = { h: useId(), email: useId(), role: useId(), help: useId() }
  // Only an owner makes or changes owners
  const roles = ROLES.filter((r) => ws.role === 'owner' || r.value !== 'owner')
  const owners = people.members.filter((m) => m.role === 'owner').length

  return (
    <div className="h-sync-people">
      <h4 className="h-sync-subtitle" id={ids.h}>
        People
      </h4>
      <ul className="h-sync-people-list" aria-labelledby={ids.h}>
        {people.members.map((m) => {
          const self = m.userId === me
          // The last owner can't leave or step down, so a workspace always has one
          const lastOwner = m.role === 'owner' && owners === 1
          const canChange = manages && !self && (ws.role === 'owner' || m.role !== 'owner')
          return (
            <li key={m.id} className="h-sync-person">
              <Icon name="user" size={16} />
              <span className="h-sync-person-text">
                <strong>{m.name || m.email}</strong>
                <span className="h-sync-meta">
                  {m.name ? `${m.email}. ` : ''}
                  {roleLabel(m.role)}
                  {self ? ', you' : ''}
                </span>
              </span>
              {canChange && (
                <>
                  <Select className="h-workspace-role" label={`Role for ${m.email}`} value={m.role} options={roles} onChange={(r) => void run(() => client.setRole(ws.id, m.id, r))} />
                  <Button size="sm" variant="ghost" className="danger-text" aria-label={`Remove ${m.email}`} onClick={() => setRemoving(m)}>
                    Remove
                  </Button>
                </>
              )}
              {self && !lastOwner && (
                <Button size="sm" variant="ghost" className="danger-text" onClick={() => setRemoving(m)}>
                  Leave
                </Button>
              )}
            </li>
          )
        })}
        {people.invites.map((inv) => (
          <li key={inv.id} className="h-sync-person">
            <Icon name="mail" size={16} />
            <span className="h-sync-person-text">
              <strong>{inv.email}</strong>
              <span className="h-sync-meta">Invited as {roleLabel(inv.role).toLowerCase()}. Waiting for them to join.</span>
            </span>
            {manages && (
              <Button size="sm" variant="ghost" onClick={() => void run(() => client.cancelInvite(inv.id)).then((ok) => ok && setStatus(`Canceled the invite to ${inv.email}.`))}>
                Cancel invite
              </Button>
            )}
          </li>
        ))}
      </ul>
      {manages && (
        <form
          className="h-field"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            if (!email.trim() || busy) return
            setBusy(true)
            setStatus('')
            void run(() => client.invite(ws.id, email.trim(), role))
              .then((ok) => {
                if (!ok) return
                setStatus(`Invited ${email.trim()}. They join from Settings, Workspace once they sign in with that address.`)
                setEmail('')
              })
              .finally(() => setBusy(false))
          }}
        >
          <label htmlFor={ids.email}>Invite by email</label>
          <div className="h-sync-invite">
            <input
              id={ids.email}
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
            <Select className="h-workspace-role" label="Role" value={role} options={roles} onChange={setRole} />
            <Button type="submit" aria-disabled={!email.trim() || busy} loading={busy}>
              Invite
            </Button>
          </div>
          <small id={ids.help} className="h-help">
            {ROLES.find((r) => r.value === role)?.help}.{ws.settings.insideOnly ? ' Only addresses in the workspace’s verified domains can be invited.' : ''}
          </small>
        </form>
      )}
      <p className="sr-only" role="status">
        {status}
      </p>
      {status && <p className="h-help">{status}</p>}
      <Confirm
        open={!!removing}
        title={removing?.userId === me ? `Leave ${ws.name}?` : `Remove ${removing?.name || removing?.email}?`}
        body={removing?.userId === me ? 'Its vaults stop syncing to your devices. The copies already there stay.' : 'They lose its vaults at once. The copies already on their devices stay there.'}
        action={removing?.userId === me ? 'Leave' : 'Remove'}
        onResult={(ok) => {
          const m = removing
          setRemoving(null)
          if (!ok || !m) return
          if (m.userId === me) void run(() => client.leave(ws.id)).then((done) => done && onLeft())
          else void run(() => client.remove(ws.id, m.id))
        }}
      />
    </div>
  )
}

// -- Vaults ---------------------------------------------------------------------------------

function Vaults({ ws, client, run }: { ws: Workspace; client: WorkspacesClient; run: Run }) {
  const email = useAppState((s) => s.account.user?.email)
  const manages = MANAGERS.includes(ws.role)
  const [mine, setMine] = useState<{ id: string; name: string }[]>([])
  const h = useId()
  useEffect(() => {
    if (!manages) return
    let live = true
    const load = async () => {
      const { vaults } = await client.vaults().catch(() => ({ vaults: [] }))
      if (live) setMine(vaults.filter((v) => (v.role ?? 'owner') === 'owner'))
    }
    void load()
    return () => {
      live = false
    }
  }, [client, manages, ws.vaults.length])
  const outside = mine.filter((v) => !ws.vaults.some((w) => w.id === v.id))
  const linked = useAppState((s) => s.cloud.remote?.id)
  const [asking, setAsking] = useState<Asking | null>(null)
  const add = (id: string) => {
    const v = outside.find((o) => o.id === id)
    if (v)
      setAsking({
        title: `Add “${v.name}” to ${ws.name}?`,
        body: 'Everyone in the workspace can open it. Viewers read it, everyone else edits it.',
        action: 'Add',
        tone: 'primary',
        go: () => void run(() => client.moveVault({ params: { vault: v.id }, body: { workspace: ws.id } })),
      })
  }

  return (
    <div className="h-sync-people">
      <h4 className="h-sync-subtitle" id={h}>
        Vaults
      </h4>
      {ws.vaults.length === 0 ? (
        <p className="h-help">No vaults yet. {manages ? 'Add one you sync, and everyone here gets it.' : 'An admin adds them.'}</p>
      ) : (
        <ul className="h-sync-people-list" aria-labelledby={h}>
          {ws.vaults.map((v) => (
            <li key={v.id} className="h-sync-person">
              <Icon name="folder" size={16} />
              <span className="h-sync-person-text">
                <strong>{v.name}</strong>
                <span className="h-sync-meta">
                  {v.owner === email ? 'Added by you' : `Added by ${v.owner}`}
                  {linked === v.id ? '. Syncing here' : ''}
                </span>
              </span>
              {(v.owner === email || manages) && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Take back ${v.name}`}
                  onClick={() =>
                    setAsking({
                      title: `Take “${v.name}” out of ${ws.name}?`,
                      body: `It goes back to ${v.owner === email ? 'you' : v.owner} alone. Everyone else stops syncing it, and the copies already on their devices stay there.`,
                      action: 'Take back',
                      go: () => void run(() => client.moveVault({ params: { vault: v.id }, body: { workspace: null } })),
                    })
                  }
                >
                  Take back
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {manages && outside.length > 0 && (
        <div className="h-row-actions">
          <Select label="Add a vault" value="" placeholder="Add a vault you sync" options={outside.map((v) => ({ value: v.id, label: v.name }))} onChange={add} />
        </div>
      )}
      {!manages && ws.vaults.length > 0 && <p className="h-help">To open one on this device, choose it under Account and sync.</p>}
      <AskFirst asking={asking} onDone={() => setAsking(null)} />
    </div>
  )
}

/** A change that asks first */
type Asking = { title: string; body: string; action: string; go: () => void; tone?: 'danger' | 'primary' }

function AskFirst({ asking, onDone }: { asking: Asking | null; onDone: () => void }) {
  return (
    <Confirm
      open={!!asking}
      title={asking?.title ?? ''}
      body={asking?.body ?? ''}
      action={asking?.action ?? ''}
      tone={asking?.tone}
      onResult={(ok) => {
        onDone()
        if (ok) asking?.go()
      }}
    />
  )
}

// -- Rules ----------------------------------------------------------------------------------

function Rules({ ws, client, run }: { ws: Workspace; client: WorkspacesClient; run: Run }) {
  const [domain, setDomain] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const ids = { h: useId(), domain: useId() }
  const save = (body: Partial<Workspace['settings']>) => void run(() => client.updateWorkspace({ params: { workspace: ws.id }, body }))
  const verified = ws.domains.some((d) => d.verified)
  const [asking, setAsking] = useState<Asking | null>(null)
  return (
    <div className="h-sync-people">
      <h4 className="h-sync-subtitle" id={ids.h}>
        Rules
      </h4>
      <SwitchRow
        checked={ws.settings.requireTwoStep}
        onChange={(v) => save({ requireTwoStep: v })}
        label="Require two-step sign-in"
        description="Members must turn on two-step sign-in before they can open the workspace’s vaults."
      />
      <SwitchRow
        checked={ws.settings.insideOnly}
        onChange={(v) =>
          v
            ? setAsking({
                title: 'Keep sharing inside your domains?',
                body: 'Invites already sent to addresses outside your verified domains are called off. Anyone outside them who has access now must be removed first.',
                action: 'Turn on',
                tone: 'primary',
                go: () => save({ insideOnly: true }),
              })
            : save({ insideOnly: false })
        }
        label="Keep sharing inside your domains"
        description={verified ? 'Invites to the workspace and its vaults only go to addresses in your verified domains.' : 'Verify an email domain below first.'}
      />
      <ul className="h-sync-people-list" aria-label="Email domains">
        {ws.domains.map((d) => (
          <li key={d.domain} className="h-sync-person h-workspace-domain">
            <Icon name={d.verified ? 'checkCircle' : 'link'} size={16} />
            <span className="h-sync-person-text">
              <strong>{d.domain}</strong>
              <span className="h-sync-meta">{d.verified ? 'Verified' : 'Add this TXT record at your DNS provider, then check it'}</span>
              {d.record && (
                <code className="h-workspace-record">
                  {d.record.name} TXT {d.record.value}
                </code>
              )}
            </span>
            {!d.verified && (
              <Button
                size="sm"
                loading={busy === d.domain}
                onClick={() => {
                  setBusy(d.domain)
                  void run(() => client.verifyWorkspaceDomain({ params: { workspace: ws.id, domain: d.domain } })).finally(() => setBusy(null))
                }}
              >
                Check
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="danger-text"
              aria-label={`Remove ${d.domain}`}
              onClick={() =>
                setAsking({
                  title: `Remove ${d.domain}?`,
                  body: d.verified ? 'To use it again, you’ll add the TXT record and check it again.' : 'The record you were asked to add stops counting.',
                  action: 'Remove',
                  go: () => void run(() => client.removeWorkspaceDomain({ params: { workspace: ws.id, domain: d.domain } })),
                })
              }
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
      <form
        className="h-field"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (!domain.trim() || busy) return
          setBusy('add')
          void run(() => client.addWorkspaceDomain({ params: { workspace: ws.id }, body: { domain: domain.trim() } }))
            .then((ok) => ok && setDomain(''))
            .finally(() => setBusy(null))
        }}
      >
        <label htmlFor={ids.domain}>Add an email domain</label>
        <div className="h-sync-invite">
          <input id={ids.domain} className="h-input" value={domain} placeholder="example.com" autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e) => setDomain(e.target.value)} />
          <Button type="submit" aria-disabled={!domain.trim() || !!busy} loading={busy === 'add'}>
            Add
          </Button>
        </div>
      </form>
      <AskFirst asking={asking} onDone={() => setAsking(null)} />
    </div>
  )
}
