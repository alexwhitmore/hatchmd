import { type httpSites, type RemoteSite } from '@hatch/publish'
import { useId, useState } from 'react'
import { useDraft } from '../hooks.ts'
import { Icon } from './Icon.tsx'
import { Button, Confirm } from './ui.tsx'

type Sites = ReturnType<typeof httpSites>

/**
 * A webhook: each new form response on the site is POSTed as JSON to an
 * address the owner gives, signed with the site's secret, so tools like
 * Zapier, Slack or their own server hear about it right away. Responses still
 * come into the vault as notes too.
 */
export function SiteWebhookSettings({ sites, site }: { sites: Sites; site: RemoteSite }) {
  // The site list carries its webhook, so this shows at once
  const [hook, setHook] = useDraft<{ url: string } | null>(site.webhook ?? null, (a, b) => a?.url === b?.url)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [confirm, setConfirm] = useState(false)
  const ids = { h: useId(), input: useId(), help: useId() }

  const act = async (label: string, fn: () => Promise<void>) => {
    setBusy(label)
    setError(null)
    setNote('')
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }
  const save = () =>
    act('save', async () => {
      const { url } = await sites.setWebhook(site.id, draft.trim())
      setHook({ url })
      setDraft('')
      setEditing(false)
    })
  const test = () =>
    act('test', async () => {
      await sites.testWebhook(site.id)
      setNote('A test response went through.')
    })
  // The secret isn't in the site list: fetch it fresh when it's copied
  const copySecret = () =>
    act('copy', async () => {
      // A pending item keeps the click's permission to write while the secret loads (Safari needs that)
      const secret = sites.webhook(site.id).then((h) => {
        if (!h) throw new Error('The webhook was removed.')
        return new Blob([h.secret], { type: 'text/plain' })
      })
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': secret })])
      setNote('Secret copied.')
    })

  return (
    <section className="h-publish-section" aria-labelledby={ids.h}>
      <h3 id={ids.h}>Webhook</h3>
      {!hook || editing ? (
        <form
          className="h-field"
          onSubmit={(e) => {
            e.preventDefault()
            if (draft.trim() && !busy) void save()
          }}
        >
          <label htmlFor={ids.input}>Send new form responses to</label>
          <div className="h-publish-slug">
            <input
              id={ids.input}
              className="h-input"
              value={draft}
              placeholder="https://hooks.example.com/…"
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              aria-describedby={ids.help}
              onChange={(e) => setDraft(e.target.value)}
            />
            <Button type="submit" aria-disabled={!draft.trim() || !!busy} loading={busy === 'save'}>
              {hook ? 'Save' : 'Add webhook'}
            </Button>
            {hook && (
              <Button variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            )}
          </div>
          <small id={ids.help} className="h-help">
            Each response is posted there as JSON the moment it comes in, for tools like Zapier, Slack or your own server. Responses still come into your vault as notes.
          </small>
        </form>
      ) : (
        <>
          <div className="h-publish-url">
            <Icon name="link" size={14} />
            <span className="h-publish-domain-name">{hook.url}</span>
          </div>
          <p className="h-help">
            Each new form response is posted here as JSON. Check the X-Hatch-Signature header with the secret to know it came from your site: it’s an HMAC-SHA256 of the X-Hatch-Timestamp header, a
            dot, and the body.
          </p>
          <div className="h-row-actions">
            <Button loading={busy === 'test'} aria-disabled={!!busy} onClick={() => !busy && void test()}>
              Send a test
            </Button>
            <Button icon="copy" aria-disabled={!!busy} onClick={() => !busy && void copySecret()}>
              Copy secret
            </Button>
            <Button
              onClick={() => {
                setDraft(hook.url)
                setEditing(true)
              }}
            >
              Change address
            </Button>
            <Button className="danger-text" aria-disabled={!!busy} onClick={() => !busy && setConfirm(true)}>
              Remove
            </Button>
          </div>
        </>
      )}
      <p className="h-help" role="status">
        {note}
      </p>
      {error && (
        <p className="h-form-error" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
      <Confirm
        open={confirm}
        title="Remove the webhook?"
        body="New form responses stop going to that address. They still come into your vault."
        action="Remove"
        onResult={(ok) => {
          setConfirm(false)
          if (ok)
            void act('remove', async () => {
              await sites.removeWebhook(site.id)
              setHook(null)
            })
        }}
      />
    </section>
  )
}
