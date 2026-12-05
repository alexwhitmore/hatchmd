import type { Out, routes } from '@hatch/api'
import { useEffect, useId, useState } from 'react'
import { activityText, activityWhen } from '../../activity.ts'
import { useAppState, useStore } from '../../store.ts'
import type { WorkspacesClient } from '../../workspaces.ts'
import { Icon } from '../Icon.tsx'
import { Button, Confirm } from '../ui.tsx'
import { useOwnerStep } from './OwnerStep.tsx'
import { Select } from '../Select.tsx'

type Workspace = Out<typeof routes.workspace>['workspace']
type WorkspaceEvent = Out<typeof routes.workspaceActivity>['events'][number]
type Stream = Out<typeof routes.activityStream>['stream']
type Run = (fn: () => Promise<unknown>) => Promise<boolean>
type Kind = '' | 'people' | 'signins' | 'settings' | 'vaults'

const KINDS: { value: Kind; label: string }[] = [
  { value: '', label: 'Everything' },
  { value: 'people', label: 'People and roles' },
  { value: 'signins', label: 'Sign-ins' },
  { value: 'settings', label: 'Rules and sign-in setup' },
  { value: 'vaults', label: 'Vaults' },
]
const KEEP: { days: number; label: string }[] = [
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 365, label: '1 year' },
  { days: 730, label: '2 years' },
  { days: 2555, label: '7 years' },
  { days: 3650, label: '10 years' },
]
const PAGE = 200

/**
 * A workspace's activity for its owners and admins: who joined, left, signed
 * in and changed what, filtered and downloaded, how long it's kept, and the
 * SIEM it's sent to as it happens. Settings, Workspace.
 */
export function WorkspaceActivity({ ws, client, run }: { ws: Workspace; client: WorkspacesClient; run: Run }) {
  const store = useStore()
  const me = useAppState((s) => s.account.user?.id)
  const [events, setEvents] = useState<WorkspaceEvent[] | null>(null)
  const [more, setMore] = useState(false)
  const [kind, setKind] = useState<Kind>('')
  const [actor, setActor] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const ids = { h: useId(), kind: useId(), actor: useId(), keep: useId() }
  const filter = (k = kind) => ({ ...(k ? { kind: k } : {}), ...(actor.trim() ? { actor: actor.trim() } : {}) })

  const load = (k = kind, before?: number) => {
    setBusy(before ? 'more' : 'show')
    setError(null)
    client
      .workspaceActivity({ params: { workspace: ws.id }, query: { ...filter(k), ...(before ? { before } : {}) } })
      .then((r) => {
        setEvents((was) => (before && was ? [...was, ...r.events] : r.events))
        setMore(r.events.length === PAGE)
      })
      .catch((e: unknown) => setError((e as Error).message))
      .finally(() => setBusy(null))
  }
  const download = (format: 'csv' | 'json') => {
    setBusy(format)
    setError(null)
    void (async () => {
      const res = await client.exportWorkspaceActivity({ params: { workspace: ws.id }, query: { format, ...filter() } })
      const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? `hatch-activity.${format}`
      const { saveFile } = await import('../../saveFile.ts')
      if (await saveFile(store, name, new Uint8Array(await res.arrayBuffer()), format === 'csv' ? 'text/csv' : 'application/json')) store.notify(`Saved ${name}`)
    })()
      .catch((e: unknown) => setError((e as Error).message))
      .finally(() => setBusy(null))
  }

  return (
    <div className="h-sync-activity">
      <h4 className="h-sync-subtitle" id={ids.h}>
        Activity
      </h4>
      <form
        className="h-activity-filter"
        onSubmit={(e) => {
          e.preventDefault()
          load()
        }}
      >
        <label htmlFor={ids.kind}>Show</label>
        <Select
          id={ids.kind}
          value={kind}
          options={KINDS}
          onChange={(k) => {
            setKind(k)
            if (events) load(k)
          }}
        />
        <label htmlFor={ids.actor}>By</label>
        <input
          id={ids.actor}
          className="h-input"
          type="email"
          value={actor}
          placeholder="Anyone"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          onChange={(e) => setActor(e.target.value)}
        />
        <Button type="submit" size="sm" loading={busy === 'show'}>
          {events ? 'Filter' : 'Show activity'}
        </Button>
      </form>
      {events && (
        <ul className="h-sync-people-list" aria-labelledby={ids.h}>
          {events.map((e) => (
            <li key={e.id} className="h-sync-person">
              <Icon name="history" size={16} />
              <span className="h-sync-person-text">
                <span className="h-sync-event">{activityText(e, me)}</span>
                <span className="h-sync-meta">{activityWhen(e.at)}</span>
              </span>
            </li>
          ))}
          {!events.length && <li className="h-help">Nothing here yet.</li>}
        </ul>
      )}
      <div className="h-row-actions">
        {more && events && (
          <Button size="sm" loading={busy === 'more'} onClick={() => load(kind, events.at(-1)?.id)}>
            Show older
          </Button>
        )}
        <Button size="sm" variant="ghost" loading={busy === 'csv'} onClick={() => download('csv')}>
          Download CSV
        </Button>
        <Button size="sm" variant="ghost" loading={busy === 'json'} onClick={() => download('json')}>
          Download JSON
        </Button>
      </div>
      <div className="h-activity-keep">
        <label htmlFor={ids.keep}>Keep activity for</label>
        <Select
          id={ids.keep}
          value={ws.settings.activityDays}
          options={(KEEP.some((k) => k.days === ws.settings.activityDays) ? KEEP : [...KEEP, { days: ws.settings.activityDays, label: `${ws.settings.activityDays} days` }]).map((k) => ({
            value: k.days,
            label: k.label,
          }))}
          onChange={(days) => void run(() => client.updateWorkspace({ params: { workspace: ws.id }, body: { activityDays: days } }))}
        />
      </div>
      {error && (
        <p className="h-form-error" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
      <ActivityStream ws={ws} client={client} run={run} />
    </div>
  )
}

/** Where the activity goes as it happens: one https address, signed. Owners set it; admins see it and send a test. */
function ActivityStream({ ws, client, run }: { ws: Workspace; client: WorkspacesClient; run: Run }) {
  const store = useStore()
  const [stream, setStream] = useState<Stream | undefined>(undefined)
  const [version, setVersion] = useState(0)
  const [url, setUrl] = useState('')
  const [secret, setSecret] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [asking, setAsking] = useState(false)
  const { attempt, step } = useOwnerStep(client, run)
  const owner = ws.role === 'owner'
  const ids = { h: useId(), url: useId() }

  useEffect(() => {
    let live = true
    client
      .activityStream({ params: { workspace: ws.id } })
      .then((r) => live && setStream(r.stream))
      .catch(() => live && setStream(null))
    return () => {
      live = false
    }
  }, [client, ws.id, version])

  if (stream === undefined) return null
  const reload = () => setVersion((v) => v + 1)
  const save = async () => {
    const r = await client.setActivityStream({ params: { workspace: ws.id }, body: { url: url.trim() } })
    if (r.secret) setSecret(r.secret)
    setUrl('')
    reload()
  }
  const remove = async () => {
    await client.removeActivityStream({ params: { workspace: ws.id } })
    setSecret(null)
    reload()
  }
  const test = () => {
    setTesting(true)
    void run(async () => {
      await client.testActivityStream({ params: { workspace: ws.id } })
      store.notify('The test event went through')
    }).finally(() => {
      setTesting(false)
      reload()
    })
  }
  const copy = (text: string) =>
    void navigator.clipboard
      .writeText(text)
      .then(() => store.notify('Copied the signing secret'))
      .catch(() => store.notify('Couldn’t copy. Select it instead.'))

  return (
    <div className="h-sync-people">
      <h4 className="h-sync-subtitle" id={ids.h}>
        Send to your SIEM
      </h4>
      {stream ? (
        <ul className="h-sync-people-list" aria-labelledby={ids.h}>
          <li className="h-sync-person">
            <Icon name={stream.lastError || stream.paused ? 'alert' : 'checkCircle'} size={16} />
            <span className="h-sync-person-text">
              <strong>{stream.url}</strong>
              <span className="h-sync-meta">
                {stream.paused
                  ? `Paused after many failed deliveries: ${stream.lastError ?? 'the address couldn’t be reached'}. Send a test to start again.`
                  : stream.lastError
                    ? `Last delivery failed: ${stream.lastError}`
                    : stream.lastSentAt
                      ? `Last sent ${activityWhen(stream.lastSentAt)}`
                      : 'Nothing sent yet'}
              </span>
            </span>
            <span className="h-row-actions">
              <Button size="sm" loading={testing} onClick={test}>
                Send test
              </Button>
              {owner && (
                <Button size="sm" variant="ghost" className="danger-text" onClick={() => setAsking(true)}>
                  Turn off
                </Button>
              )}
            </span>
          </li>
        </ul>
      ) : (
        <p className="h-help">Each new event is sent to your SIEM, like Splunk or Datadog, as it happens, signed so it can check it came from Hatch.</p>
      )}
      {owner ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (url.trim()) attempt(save)
          }}
        >
          <label htmlFor={ids.url}>{stream ? 'Change the address' : 'Address to send to'}</label>
          <div className="h-sync-invite">
            <input
              id={ids.url}
              className="h-input"
              type="url"
              inputMode="url"
              value={url}
              placeholder="https://"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              onChange={(e) => setUrl(e.target.value)}
            />
            <Button type="submit" aria-disabled={!url.trim()}>
              {stream ? 'Change' : 'Start sending'}
            </Button>
          </div>
        </form>
      ) : (
        !stream && <p className="h-help">An owner can set this up.</p>
      )}
      {secret && (
        <dl className="h-sso-setup">
          <div className="h-sso-setup-row">
            <dt>Signing secret. Copy it now: you won’t see it again.</dt>
            <dd>
              <code className="h-workspace-record">{secret}</code>
              <Button size="sm" variant="ghost" aria-label="Copy signing secret" onClick={() => copy(secret)}>
                Copy
              </Button>
            </dd>
          </div>
        </dl>
      )}
      <Confirm
        open={asking}
        title="Stop sending activity?"
        body="Your SIEM stops getting new events. Everything stays in the activity here."
        action="Turn off"
        onResult={(ok) => {
          setAsking(false)
          if (ok) attempt(remove)
        }}
      />
      {step}
    </div>
  )
}
