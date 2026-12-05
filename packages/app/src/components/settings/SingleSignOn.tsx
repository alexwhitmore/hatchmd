import type { Out, routes } from '@hatch/api'
import { useEffect, useId, useState } from 'react'
import { useStore } from '../../store.ts'
import type { WorkspacesClient } from '../../workspaces.ts'
import { Icon } from '../Icon.tsx'
import { Button, Confirm, Segmented, SwitchRow } from '../ui.tsx'
import { useOwnerStep } from './OwnerStep.tsx'
import { Select } from '../Select.tsx'

type Workspace = Out<typeof routes.workspace>['workspace']
type Sso = Out<typeof routes.workspaceSso>
type Run = (fn: () => Promise<unknown>) => Promise<boolean>
type Protocol = 'oidc' | 'saml'
type Asking = { kind: 'remove' | 'only' }

/**
 * Single sign-on for a workspace: members in its verified domain sign in through
 * the company's identity provider (OIDC or SAML). Owners set it up after entering
 * their password; admins see how it's set up. Settings, Workspace.
 */
export function SingleSignOn({ ws, client, run }: { ws: Workspace; client: WorkspacesClient; run: Run }) {
  const store = useStore()
  const [sso, setSso] = useState<Sso | null>(null)
  const [version, setVersion] = useState(0)
  const [editing, setEditing] = useState(false)
  const [asking, setAsking] = useState<Asking | null>(null)
  const { attempt, step } = useOwnerStep(client, run)
  const owner = ws.role === 'owner'
  const domains = ws.domains.filter((d) => d.verified).map((d) => d.domain)
  const [form, setForm] = useState({ protocol: 'oidc' as Protocol, domain: '', issuer: '', clientId: '', clientSecret: '', entryPoint: '', cert: '' })
  const ids = { h: useId(), domain: useId(), issuer: useId(), clientId: useId(), secret: useId(), entry: useId(), cert: useId() }

  useEffect(() => {
    let live = true
    client
      .workspaceSso({ params: { workspace: ws.id } })
      .then((r) => live && setSso(r))
      .catch(() => live && setSso(null))
    return () => {
      live = false
    }
  }, [client, ws.id, version])

  if (!sso) return null
  const field = (key: keyof typeof form) => ({ value: form[key], onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value })) })
  const reload = () => setVersion((v) => v + 1)
  const remove = async () => {
    await client.removeWorkspaceSso({ params: { workspace: ws.id } })
    reload()
  }
  const only = (on: boolean) => async () => {
    await client.setSsoOnly({ params: { workspace: ws.id }, body: { ssoOnly: on } })
    reload()
  }
  const copy = (text: string) =>
    void navigator.clipboard
      .writeText(text)
      .then(() => store.notify('Copied'))
      .catch(() => store.notify('Couldn’t copy. Select the address instead.'))
  const domain = form.domain || domains[0] || ''
  const save = async () => {
    await client.setWorkspaceSso({
      params: { workspace: ws.id },
      body:
        form.protocol === 'saml'
          ? { domain, protocol: 'saml', issuer: form.issuer.trim(), entryPoint: form.entryPoint.trim(), cert: form.cert.trim() }
          : { domain, protocol: 'oidc', issuer: form.issuer.trim(), clientId: form.clientId.trim(), clientSecret: form.clientSecret },
    })
    setEditing(false)
    setForm((f) => ({ ...f, clientSecret: '', cert: '' }))
    reload()
  }
  const ready = !!domain && !!form.issuer.trim() && (form.protocol === 'oidc' ? !!form.clientId.trim() && !!form.clientSecret : !!form.entryPoint.trim() && !!form.cert.trim())
  const shown = editing ? form.protocol : sso.sso?.protocol
  const setup =
    shown === 'saml'
      ? [
          { label: 'Sign-in (ACS) URL', value: sso.setup.acsUrl },
          { label: 'Audience (entity ID)', value: sso.setup.entityId },
        ]
      : [{ label: 'Redirect URI', value: sso.setup.redirectUri }]

  return (
    <div className="h-sync-people">
      <h4 className="h-sync-subtitle" id={ids.h}>
        Single sign-on
      </h4>
      {sso.sso && !editing ? (
        <>
          <ul className="h-sync-people-list" aria-labelledby={ids.h}>
            <li className="h-sync-person">
              <Icon name="checkCircle" size={16} />
              <span className="h-sync-person-text">
                <strong>
                  {sso.sso.protocol === 'oidc' ? 'OIDC' : 'SAML'} for {sso.sso.domain}
                </strong>
                <span className="h-sync-meta h-workspace-record">{sso.sso.issuer}</span>
              </span>
              {owner && (
                <>
                  <Button size="sm" onClick={() => (setForm((f) => ({ ...f, protocol: sso.sso!.protocol, domain: sso.sso!.domain, issuer: sso.sso!.issuer })), setEditing(true))}>
                    Change
                  </Button>
                  <Button size="sm" variant="ghost" className="danger-text" onClick={() => setAsking({ kind: 'remove' })}>
                    Remove
                  </Button>
                </>
              )}
            </li>
          </ul>
          {owner && (
            <SwitchRow
              checked={sso.sso.ssoOnly}
              onChange={(v) => (v ? setAsking({ kind: 'only' }) : attempt(only(false)))}
              label="Only single sign-on"
              description={`People with an @${sso.sso.domain} email can’t sign in with a password or passkey. Sign in with single sign-on yourself first.`}
            />
          )}
          <SetupAddresses items={setup} copy={copy} />
        </>
      ) : !owner ? (
        <p className="h-help">Not set up. An owner can connect your identity provider here.</p>
      ) : !domains.length && !editing ? (
        <p className="h-help">Verify an email domain under Rules first. Single sign-on is for people with an email in it.</p>
      ) : !editing ? (
        <div className="h-sso-start">
          <p className="h-help">Members sign in through your identity provider, like Okta, Microsoft Entra or Google Workspace.</p>
          <Button onClick={() => setEditing(true)}>Set up single sign-on</Button>
        </div>
      ) : (
        <form
          className="h-sso-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            if (ready) attempt(save)
          }}
        >
          <Segmented<Protocol>
            label="Protocol"
            value={form.protocol}
            options={[
              { value: 'oidc', label: 'OIDC' },
              { value: 'saml', label: 'SAML' },
            ]}
            onChange={(protocol) => setForm((f) => ({ ...f, protocol }))}
          />
          {domains.length > 1 && (
            <div className="h-field">
              <label htmlFor={ids.domain}>Email domain</label>
              <Select id={ids.domain} value={domain} onChange={(v) => setForm((f) => ({ ...f, domain: v }))} options={domains.map((d) => ({ value: d, label: d }))} />
            </div>
          )}
          <SetupAddresses items={setup} copy={copy} />
          <div className="h-field">
            <label htmlFor={ids.issuer}>{form.protocol === 'oidc' ? 'Issuer URL' : 'Identity provider entity ID'}</label>
            <input id={ids.issuer} className="h-input" autoComplete="off" spellCheck={false} placeholder={form.protocol === 'oidc' ? 'https://your-company.okta.com' : ''} {...field('issuer')} />
          </div>
          {form.protocol === 'oidc' ? (
            <>
              <div className="h-field">
                <label htmlFor={ids.clientId}>Client ID</label>
                <input id={ids.clientId} className="h-input" autoComplete="off" spellCheck={false} {...field('clientId')} />
              </div>
              <div className="h-field">
                <label htmlFor={ids.secret}>Client secret</label>
                <input id={ids.secret} className="h-input" type="password" autoComplete="off" {...field('clientSecret')} />
              </div>
            </>
          ) : (
            <>
              <div className="h-field">
                <label htmlFor={ids.entry}>Sign-in URL</label>
                <input id={ids.entry} className="h-input" autoComplete="off" spellCheck={false} placeholder="https://" {...field('entryPoint')} />
              </div>
              <div className="h-field">
                <label htmlFor={ids.cert}>Signing certificate</label>
                <textarea id={ids.cert} className="h-input h-sso-cert" rows={4} spellCheck={false} placeholder="-----BEGIN CERTIFICATE-----" {...field('cert')} />
              </div>
            </>
          )}
          <div className="h-sso-actions">
            <button type="button" className="h-btn" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <Button type="submit" variant="primary" aria-disabled={!ready}>
              Save
            </Button>
          </div>
        </form>
      )}
      <Confirm
        open={asking?.kind === 'remove' || asking?.kind === 'only'}
        title={asking?.kind === 'remove' ? 'Turn off single sign-on?' : 'Make single sign-on the only way in?'}
        body={
          asking?.kind === 'remove'
            ? 'Members go back to signing in with a password or passkey. Anyone who only ever used single sign-on resets their password first.'
            : 'Everyone with an email in your domain who signed in with a password or passkey is signed out, and signs in with single sign-on from now on.'
        }
        action={asking?.kind === 'remove' ? 'Turn off' : 'Turn on'}
        tone={asking?.kind === 'remove' ? 'danger' : 'primary'}
        onResult={(ok) => {
          const kind = asking?.kind
          setAsking(null)
          if (ok && kind === 'remove') attempt(remove)
          if (ok && kind === 'only') attempt(only(true))
        }}
      />
      {step}
    </div>
  )
}

/** The addresses to copy into the identity provider */
function SetupAddresses({ items, copy }: { items: { label: string; value: string }[]; copy: (text: string) => void }) {
  return (
    <dl className="h-sso-setup">
      {items.map((i) => (
        <div key={i.label} className="h-sso-setup-row">
          <dt>{i.label}</dt>
          <dd>
            <code className="h-workspace-record">{i.value}</code>
            <Button size="sm" variant="ghost" aria-label={`Copy ${i.label}`} onClick={() => copy(i.value)}>
              Copy
            </Button>
          </dd>
        </div>
      ))}
    </dl>
  )
}
