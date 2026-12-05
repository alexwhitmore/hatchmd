import { type httpSites, RemoteError, type RemoteSite, type SiteDomain } from '@hatch/publish'
import { useEffect, useId, useState } from 'react'
import { useDraft } from '../hooks.ts'
import { useAppState, useStore } from '../store.ts'
import { Icon } from './Icon.tsx'
import { Button, Confirm } from './ui.tsx'

type Sites = ReturnType<typeof httpSites>

/** How often to look again while the records aren't in place, and for how long */
const RECHECK_MS = 30_000
const RECHECKS = 20
/** The feature's title in the server's plan list */
const FEATURE = 'Custom domains'

/**
 * A site on a domain its owner has, like blog.example.com. They add two DNS
 * records: a CNAME that sends visitors here and a TXT record that proves the
 * domain is theirs. Once the TXT record shows up the site moves there.
 */
export function SiteDomainSettings({ sites, site, onChange }: { sites: Sites; site: RemoteSite; onChange(): void }) {
  const store = useStore()
  const billing = useAppState((s) => s.account.user?.billing)
  // With billing on, the plan says whether domains are included. The cheapest plan that has them is the one to offer.
  const current = billing?.plans.find((p) => p.id === billing.plan)
  const offer = billing && !current?.features.includes(FEATURE) ? billing.plans.filter((p) => p.features.includes(FEATURE)).toSorted((a, b) => a.price - b.price)[0] : undefined
  const [needsPlan, setNeedsPlan] = useState(false)
  // The site list carries its domain, so this shows at once. Checks fill in what only DNS knows.
  const [domain, setDomain] = useDraft<SiteDomain | null>(site.domain ?? null, (a, b) => a?.domain === b?.domain && a?.verified === b?.verified)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [rechecks, setRechecks] = useState(0)
  const ids = { h: useId(), input: useId(), help: useId() }

  // DNS changes take a while to show: look now, then now and then while this is open
  const waiting = !!domain && !domain.verified && !offer
  useEffect(() => {
    const look = async () => {
      setRechecks((n) => n + 1)
      try {
        const d = await sites.checkDomain(site.id)
        setDomain(d)
        if (d.verified) onChange()
      } catch {
        // The next look tries again
      }
    }
    const t = waiting && rechecks < RECHECKS ? setTimeout(() => void look(), rechecks ? RECHECK_MS : 0) : undefined
    return () => clearTimeout(t)
  }, [waiting, rechecks, sites, site.id, onChange, setDomain])

  const act = async (label: string, fn: () => Promise<void>) => {
    setBusy(label)
    setError(null)
    try {
      await fn()
    } catch (e) {
      if (e instanceof RemoteError && e.code === 'plan') setNeedsPlan(true)
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }
  const add = () =>
    act('add', async () => {
      const d = await sites.setDomain(site.id, draft)
      setDomain(d)
      setDraft('')
      // The server just checked: wait before the next look
      setRechecks(1)
      if (d.verified) onChange()
    })
  const check = () =>
    act('check', async () => {
      const d = await sites.checkDomain(site.id)
      setDomain(d)
      setRechecks(1)
      if (d.verified) onChange()
    })
  const copy = (value: string) => void navigator.clipboard?.writeText(value).then(() => setCopied(value))

  // What's still missing, once a check has looked
  const missing = !domain || domain.verified ? [] : [...(domain.pointing === false ? ['CNAME'] : []), ...(domain.proof === false ? ['TXT'] : [])]

  return (
    <section className="h-publish-section" id="h-publish-domain" aria-labelledby={ids.h}>
      <h3 id={ids.h}>Domain</h3>
      {!domain && offer ? (
        <>
          <p className="h-help">Put this site on a domain you own, like blog.example.com. Custom domains come with {offer.title}.</p>
          <div className="h-row-actions">
            <Button onClick={() => store.openSettings('plan')}>See plans</Button>
          </div>
        </>
      ) : !domain ? (
        <form
          className="h-field"
          onSubmit={(e) => {
            e.preventDefault()
            if (draft.trim() && !busy) void add()
          }}
        >
          <label htmlFor={ids.input}>Your own domain</label>
          <div className="h-publish-slug">
            <input
              id={ids.input}
              className="h-input"
              value={draft}
              placeholder="blog.example.com"
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              aria-describedby={ids.help}
              onChange={(e) => setDraft(e.target.value)}
            />
            <Button type="submit" aria-disabled={!draft.trim() || !!busy} loading={busy === 'add'}>
              Add domain
            </Button>
          </div>
          <small id={ids.help} className="h-help">
            Use a domain or subdomain you own. You’ll add two records where you manage its DNS.
          </small>
        </form>
      ) : (
        <>
          <div className="h-publish-row">
            <span className="h-publish-domain-name">{domain.domain}</span>
            {offer ? (
              <span className="h-badge">Not on your plan</span>
            ) : domain.verified ? (
              <span className="h-badge success">Connected</span>
            ) : (
              <span className="h-badge warning">Waiting for DNS</span>
            )}
          </div>
          {offer ? (
            <p className="h-help">
              Your plan doesn’t include custom domains, so the site is on its Hatch address for now. It moves back to {domain.domain} on {offer.title}.
            </p>
          ) : domain.verified ? (
            <p className="h-help">Your site is live at {domain.domain}, and its old address sends visitors there. Keep both records in place. Hatch checks them every day.</p>
          ) : (
            <p className="h-help">
              Add these records where you manage DNS for {domain.domain}. {missing.length === 1 ? `The ${missing[0]} record isn’t showing yet. ` : ''}Changes can take up to an hour to show. Hatch
              keeps checking while this page is open.
            </p>
          )}
          <dl className="h-publish-records">
            {domain.records.map((r) => (
              <div key={r.type} className="h-publish-record">
                <dt>{r.type}</dt>
                <dd>
                  <span className="h-publish-record-label">Name</span>
                  <code>{r.name}</code>
                </dd>
                <dd>
                  <span className="h-publish-record-label">{r.type === 'TXT' ? 'Value' : 'Points to'}</span>
                  <code>{r.value}</code>
                  <button type="button" className="h-icon-btn sm" aria-label={`Copy the ${r.type} value`} data-tip="Copy" onClick={() => copy(r.value)}>
                    <Icon name={copied === r.value ? 'check' : 'copy'} size={14} />
                  </button>
                </dd>
              </div>
            ))}
          </dl>
          {!domain.verified && domain.addresses.length > 0 && (
            <p className="h-help">
              For a root domain like example.com, most DNS providers don’t allow a CNAME. Use an ALIAS record if yours has one, or A records to {domain.addresses.join(' and ')}.
            </p>
          )}
          <div className="h-row-actions">
            {offer && <Button onClick={() => store.openSettings('plan')}>See plans</Button>}
            {!domain.verified && !offer && (
              <Button loading={busy === 'check'} aria-disabled={!!busy} onClick={() => !busy && void check()}>
                Check now
              </Button>
            )}
            <Button className="danger-text" aria-disabled={!!busy} onClick={() => !busy && setConfirm(true)}>
              Remove domain
            </Button>
          </div>
        </>
      )}
      <p className="sr-only" role="status">
        {copied ? 'Copied.' : ''}
      </p>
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
      <Confirm
        open={confirm}
        title={`Remove ${domain?.domain ?? 'the domain'}?`}
        body={`The site goes back to its Hatch address right away, and ${domain?.domain ?? 'the domain'} stops showing it. You can add the domain again later.`}
        action="Remove"
        onResult={(ok) => {
          setConfirm(false)
          if (ok)
            void act('remove', async () => {
              await sites.removeDomain(site.id)
              setDomain(null)
              onChange()
            })
        }}
      />
    </section>
  )
}
