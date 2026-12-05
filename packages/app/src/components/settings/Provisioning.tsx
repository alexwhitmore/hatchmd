import type { Out, routes } from '@hatch/api'
import { useEffect, useId, useState } from 'react'
import { activityWhen } from '../../activity.ts'
import { useStore } from '../../store.ts'
import type { WorkspacesClient } from '../../workspaces.ts'
import { Icon } from '../Icon.tsx'
import { Button, Confirm } from '../ui.tsx'
import { useOwnerStep } from './OwnerStep.tsx'

type Workspace = Out<typeof routes.workspace>['workspace']
type Scim = Out<typeof routes.workspaceScim>
type Run = (fn: () => Promise<unknown>) => Promise<boolean>

/**
 * User provisioning (SCIM) for a workspace: the company's directory adds its
 * people and takes them out when they leave. Owners make the directory's token,
 * shown once; admins see whether it's on. Settings, Workspace.
 */
export function Provisioning({ ws, client, run }: { ws: Workspace; client: WorkspacesClient; run: Run }) {
  const store = useStore()
  const [scim, setScim] = useState<Scim | null>(null)
  const [version, setVersion] = useState(0)
  const [token, setToken] = useState<string | null>(null)
  const [asking, setAsking] = useState<'rotate' | 'remove' | null>(null)
  const { attempt, step } = useOwnerStep(client, run)
  const owner = ws.role === 'owner'
  const verified = ws.domains.some((d) => d.verified)
  const h = useId()

  useEffect(() => {
    let live = true
    client
      .workspaceScim({ params: { workspace: ws.id } })
      .then((r) => live && setScim(r))
      .catch(() => live && setScim(null))
    return () => {
      live = false
    }
  }, [client, ws.id, version])

  if (!scim) return null
  const reload = () => setVersion((v) => v + 1)
  const copy = (text: string, what: string) =>
    void navigator.clipboard
      .writeText(text)
      .then(() => store.notify(`Copied the ${what}`))
      .catch(() => store.notify('Couldn’t copy. Select it instead.'))
  const make = async () => {
    setToken((await client.newScimToken({ params: { workspace: ws.id } })).token)
    reload()
  }
  const remove = async () => {
    await client.removeScim({ params: { workspace: ws.id } })
    setToken(null)
    reload()
  }

  return (
    <div className="h-sync-people">
      <h4 className="h-sync-subtitle" id={h}>
        User provisioning
      </h4>
      {scim.scim ? (
        <ul className="h-sync-people-list" aria-labelledby={h}>
          <li className="h-sync-person">
            <Icon name="checkCircle" size={16} />
            <span className="h-sync-person-text">
              <strong>Your directory adds and removes people</strong>
              <span className="h-sync-meta">{scim.scim.lastUsedAt ? `Last heard from ${activityWhen(scim.scim.lastUsedAt)}` : 'Not heard from yet'}</span>
            </span>
            {owner && (
              <>
                <Button size="sm" onClick={() => setAsking('rotate')}>
                  New token
                </Button>
                <Button size="sm" variant="ghost" className="danger-text" onClick={() => setAsking('remove')}>
                  Turn off
                </Button>
              </>
            )}
          </li>
        </ul>
      ) : (
        <div className="h-sso-start">
          <p className="h-help">
            {!verified
              ? 'Verify an email domain under Rules first. Your directory can only add people with an email in it.'
              : 'Your directory, like Okta or Microsoft Entra, adds people to this workspace and removes them when they leave.'}
          </p>
          {owner && verified && <Button onClick={() => attempt(make)}>Turn on user provisioning</Button>}
          {!owner && <p className="h-help">An owner can turn it on.</p>}
        </div>
      )}
      {(scim.scim || token) && (
        <dl className="h-sso-setup">
          <div className="h-sso-setup-row">
            <dt>SCIM base URL</dt>
            <dd>
              <code className="h-workspace-record">{scim.baseUrl}</code>
              <Button size="sm" variant="ghost" aria-label="Copy SCIM base URL" onClick={() => copy(scim.baseUrl, 'address')}>
                Copy
              </Button>
            </dd>
          </div>
          {token && (
            <div className="h-sso-setup-row">
              <dt>Token. Copy it now: you won’t see it again.</dt>
              <dd>
                <code className="h-workspace-record">{token}</code>
                <Button size="sm" variant="ghost" aria-label="Copy token" onClick={() => copy(token, 'token')}>
                  Copy
                </Button>
              </dd>
            </div>
          )}
        </dl>
      )}
      {scim.scim && <p className="h-help">People in your directory’s group named “Hatch admins” are admins here. Owners stay as they are.</p>}
      <Confirm
        open={!!asking}
        title={asking === 'remove' ? 'Turn off user provisioning?' : 'Make a new token?'}
        body={
          asking === 'remove' ? 'Your directory stops adding and removing people. Everyone it added stays in the workspace.' : 'The old token stops working at once. Put the new one in your directory.'
        }
        action={asking === 'remove' ? 'Turn off' : 'Make token'}
        tone={asking === 'remove' ? 'danger' : 'primary'}
        onResult={(ok) => {
          const kind = asking
          setAsking(null)
          if (ok) attempt(kind === 'remove' ? remove : make)
        }}
      />
      {step}
    </div>
  )
}
