import { NOT_A_PERSON, TURNSTILE_FIELD, type HumanCheck } from './turnstile.ts'
import type Database from 'better-sqlite3'
import type { BlobStore } from './blobs.ts'
import { createInboxStore } from './inbox.ts'
import { text } from './input.ts'
import type { Context } from 'hono'
import { clientIp, PLAIN_EMAIL, rateLimit } from './mail.ts'
import { clock } from './clock.ts'
import { FEATURES, limit, type SiteModule, type ModuleContext } from './features.ts'
import { EMBEDDABLE } from './sites.ts'
import { UNREADABLE_SECRET } from './sealed.ts'
import { createWebhookStore, type Deliver, DeliveryError, deliver, signature, webhookProblem } from './webhooks.ts'
import { routes as contract, type SiteId } from '@hatch/api'
import { api } from './api.ts'

/**
 * Submissions to forms on published sites. Like job applications, they wait
 * here only until the owner's app brings them into the vault as notes.
 */

const MAX_WAITING = limit(FEATURES.forms.limits.waiting)

interface FormField {
  name: string
  label: string
  type: 'text' | 'long' | 'email' | 'checkbox' | 'choice'
  required: boolean
  options: string[]
}
export interface FormDef {
  id: string
  title: string
  folder: string
  fields: FormField[]
  thanks: string
  /** The page it's on, as analytics count it ("/contact/") */
  page?: string
}

export interface Submission {
  id: string
  form: FormDef
  values: Record<string, string>
  createdAt: number
}

/** Form responses, kept in the shared inbox as kind "form" */
export function createFormsStore(db: Database.Database, blobs: BlobStore, o: { deliver?: Deliver } = {}) {
  const inbox = createInboxStore(db, blobs)
  const KIND = 'form'
  return {
    /** Where new responses are POSTed */
    webhooks: createWebhookStore(db),
    deliver: o.deliver ?? deliver,
    add: (siteId: string, form: FormDef, values: Record<string, string>) => inbox.add(siteId, KIND, { ref: form.id, data: { form, values } }),
    waiting: (siteId: string) => inbox.count(siteId, KIND),
    bytes: (siteId: string) => inbox.bytes(siteId, KIND),
    list: (siteId: string): Submission[] =>
      inbox.list<{ form: FormDef; values: Record<string, string> }>(siteId, KIND).map((r) => ({ id: r.id, form: r.data.form, values: r.data.values, createdAt: r.createdAt })),
    remove: (siteId: string, id: string) => inbox.remove(siteId, KIND, id),
  }
}

export type FormsStore = ReturnType<typeof createFormsStore>

/** Read forms.json from a published site, checking every part. */
function readForms(file: Buffer | null): FormDef[] | null {
  if (!file) return null
  try {
    const raw = (JSON.parse(file.toString()) as { forms?: unknown }).forms
    if (!Array.isArray(raw)) return null
    const one = (s: unknown, max: number) =>
      typeof s === 'string'
        ? s
            .replace(/[\r\n\x00-\x1f]+/g, ' ')
            .trim()
            .slice(0, max)
        : ''
    return raw.slice(0, 50).flatMap((f): FormDef[] => {
      if (!f || typeof f !== 'object') return []
      const x = f as Record<string, unknown>
      const fields = (Array.isArray(x.fields) ? x.fields : []).slice(0, 20).flatMap((d): FormField[] => {
        if (!d || typeof d !== 'object') return []
        const y = d as Record<string, unknown>
        const type = ['text', 'long', 'email', 'checkbox', 'choice'].includes(String(y.type)) ? (y.type as FormField['type']) : 'text'
        const name = one(y.name, 40)
        if (!/^[a-z0-9-]+$/.test(name)) return []
        return [
          {
            name,
            label: one(y.label, 200) || name,
            type,
            required: y.required === true,
            options: (Array.isArray(y.options) ? y.options : [])
              .slice(0, 30)
              .map((o) => one(o, 100))
              .filter(Boolean),
          },
        ]
      })
      const id = one(x.id, 60)
      if (!id || !fields.length) return []
      const page = one(x.page, 300)
      return [{ id, title: one(x.title, 200), folder: one(x.folder, 200), fields, thanks: one(x.thanks, 300) || 'Thanks. It came through.', ...(page.startsWith('/') ? { page } : {}) }]
    })
  } catch {
    return null
  }
}

const limits = { ip: rateLimit('form:ip', 30, 60 * 60_000) }
/** A ceiling per site per day, so a flood of spam can't keep filling the vault */
const perSite = rateLimit('form:site', limit(FEATURES.forms.limits.perDay), 24 * 60 * 60_000)

interface FormsContext {
  store: FormsStore
  page(title: string, body: string): string
  escHtml(s: string): string
  forms(siteId: string): Promise<FormDef[] | null>
  budget(siteId: SiteId): number
  sandboxed: boolean
  /** A response came in: tell the site's webhook, if it has one */
  received?(form: FormDef, values: Record<string, string>, id: string): void
  /** Count the response in the site's analytics */
  counted?(formId: string): void
}

/** POST <site>/__form */
async function handleForm(c: Context, n: FormsContext, site: { id: SiteId; title: string }, base: string, check: HumanCheck | null): Promise<Response | null> {
  const forms = await n.forms(site.id)
  if (!forms?.length) return null
  if (c.req.method !== 'POST') return c.redirect(base)
  const headers = { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'", 'cache-control': 'no-store' }
  // A form sent from its embed (?embed=1) answers inside the other site's frame, with a way back to the form once it's known
  const embedded = c.req.query('embed') === '1'
  let back = ''
  const msg = (h: string, text: string, status: 200 | 400 | 429 | 503 = 200) =>
    embedded
      ? c.html(n.page(n.escHtml(h), `<h1>${n.escHtml(h)}</h1><p>${n.escHtml(text)}</p>${back ? `<p><a href="${base}${back}">Back to the form</a></p>` : ''}`), status, {
          ...headers,
          'content-security-policy': headers['content-security-policy'].replace("frame-ancestors 'none'", EMBEDDABLE),
        })
      : c.html(n.page(n.escHtml(h), `<h1>${n.escHtml(h)}</h1><p>${n.escHtml(text)}</p><p><a href="${base}">Back to ${n.escHtml(site.title)}</a></p>`), status, headers)

  const fetchSite = c.req.header('sec-fetch-site')
  const origin = c.req.header('origin')
  const originHost = (() => {
    try {
      return origin && origin !== 'null' ? new URL(origin).host : null
    } catch {
      return 'bad'
    }
  })()
  const sameSite = fetchSite ? fetchSite === 'same-origin' || (n.sandboxed && origin === 'null') : originHost === null || originHost === c.req.header('host')
  if (!sameSite) return msg('That didn’t work', 'Send the form from the site.', 400)
  // Before reading the body, so a flood costs as little as possible
  if (!limits.ip(clientIp(c))) return msg('Too many tries', 'Wait a while and try again.', 429)

  const body = await c.req.parseBody().catch(() => null)
  if (!body) return msg('That didn’t work', 'The form didn’t come through. Try again.', 400)
  const form = forms.find((f) => f.id === text(body._form))
  if (!form) return msg('That form is gone', 'It may have been taken down.', 400)
  if (/^[a-z0-9-]+$/.test(form.id)) back = `embed/form-${form.id}.html`
  if (body._hp) return msg('Sent', form.thanks)

  const values: Record<string, string> = {}
  for (const f of form.fields) {
    const raw = Object.hasOwn(body, f.name) ? body[f.name] : undefined
    const v = typeof raw === 'string' ? raw.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim() : ''
    let val = f.type === 'long' ? v.slice(0, 5000) : v.replace(/[\r\n\t]+/g, ' ').slice(0, f.type === 'email' ? 254 : 300)
    if (f.type === 'checkbox') val = val ? 'yes' : ''
    if (f.type === 'email' && val && !PLAIN_EMAIL.test(val)) return msg('That email doesn’t look right', 'Go back and check it.', 400)
    if (f.type === 'choice' && val && !f.options.includes(val)) return msg('That choice isn’t on the list', 'Go back and pick one of the options.', 400)
    if (f.required && !val) return msg('Something is missing', `Go back and fill in “${f.label}”.`, 400)
    if (val) values[f.name] = val
  }
  if (!Object.keys(values).length) return msg('Something is missing', 'Go back and fill in the form.', 400)
  const size = JSON.stringify(values).length + JSON.stringify(form).length
  if (n.store.waiting(site.id) >= MAX_WAITING || n.budget(site.id) < size) return msg('This form is paused', 'It isn’t taking anything right now. Try again later.', 503)
  // Last, just before keeping it: the token works once, so a mistake above can be fixed and sent again
  if (check && !(await check.verify(body[TURNSTILE_FIELD], c.req.header('host') ?? ''))) return msg(NOT_A_PERSON.title, NOT_A_PERSON.text, 400)
  // Counted only for responses that are kept, so sends that fail the check can't pause the form for everyone
  if (!perSite(site.id)) return msg('This form is paused', 'It’s had a lot of responses today. Try again tomorrow.', 503)
  const id = await n.store.add(site.id, form, values)
  n.received?.(form, values, id)
  n.counted?.(form.id)
  return msg('Sent', form.thanks)
}

/** A queued webhook delivery (see queue.ts). The body is fixed when the response comes in. */
interface WebhookJob {
  siteId: SiteId
  body: string
}

const WEBHOOK_TRIES = 4

/** Test deliveries per site per hour: enough to set one up, not to aim the server at someone */
const testLimit = rateLimit('webhook-test', 10, 60 * 60_000)

/** Forms on public sites (POST <site>/__form), the waiting responses for the owner, and webhooks */
export function formsModule(store: FormsStore): SiteModule {
  let queue: ModuleContext['queue'] | null = null
  const send = async (siteId: string, body: string) => {
    const hook = store.webhooks.get(siteId)
    // Removed since: nothing to send
    if (!hook) return
    if (hook.secret === null) throw new DeliveryError(UNREADABLE_SECRET, true)
    await store.deliver(hook.url, body, signature(hook.secret, body))
  }
  return {
    feature: 'forms',
    bytes: (siteId) => store.bytes(siteId),
    siteInfo: (siteId) => {
      const hook = store.webhooks.get(siteId)
      // The secret stays off the site list: it's fetched (uncached) only when the owner copies it
      return { webhook: hook ? { url: hook.url } : null }
    },
    exportData: (siteId) => {
      const hook = store.webhooks.get(siteId)
      return { submissions: store.list(siteId), ...(hook ? { webhook: { url: hook.url, createdAt: new Date(hook.createdAt).toISOString() } } : {}) }
    },
    routes(app, host, { queue: q, audit }) {
      queue = q
      // A few tries over about a quarter of an hour, then it's dropped (the response is in the vault either way)
      q.handle<WebhookJob>(
        'forms.webhook',
        async (job, { attempt }) => {
          const owner = host.sites.ownerId(job.siteId)
          const site = owner ? host.sites.get(owner, job.siteId) : null
          if (!site || site.takenDown) return
          try {
            await send(job.siteId, job.body)
          } catch (e) {
            // A refusal, or the last try: the job ends here, so no copy of the response lingers in a failed job.
            // The receiver is the owner's to fix, so it isn't reported as a server error either.
            if ((e instanceof DeliveryError && e.permanent) || attempt >= WEBHOOK_TRIES) {
              console.warn(`Webhook for site ${job.siteId} dropped: ${(e as Error).message}`)
              return
            }
            throw e
          }
        },
        { tries: WEBHOOK_TRIES, backoff: 60_000 },
      )
      api(app, contract.webhook, (c, { site: s }) => {
        const got = store.webhooks.get(s.id)
        // A secret that won't open is lost for good, and the owner is here to copy one: make a new one
        const hook = got && (got.secret === null ? store.webhooks.set(s.id, got.url) : { url: got.url, secret: got.secret })
        c.header('cache-control', 'no-store')
        return { webhook: hook ? { url: hook.url, secret: hook.secret } : null }
      })
      api(app, contract.setWebhook, (c, { user, site: s, body }) => {
        const url = (body.url ?? '').trim()
        const problem = webhookProblem(url)
        if (problem) return c.json({ message: problem }, 400)
        const hook = store.webhooks.set(s.id, url)
        audit.record(user, { site: s.id }, 'site.webhook', new URL(url).hostname)
        c.header('cache-control', 'no-store')
        return { webhook: { url: hook.url, secret: hook.secret } }
      })
      api(app, contract.removeWebhook, (_c, { user, site: s }) => {
        if (store.webhooks.remove(s.id)) audit.record(user, { site: s.id }, 'site.webhook', '')
        return { ok: true as const }
      })
      // Send a made-up response now, so the owner sees it arrive (or why it didn't)
      api(app, contract.testWebhook, async (c, { site: s }) => {
        if (!store.webhooks.get(s.id)) return c.json({ message: 'Add an address first' }, 400)
        if (!testLimit(s.id)) return c.json({ message: 'You’ve sent a few tests this hour. Try again later.' }, 429)
        const event = {
          type: 'form.response',
          test: true,
          id: 'test',
          createdAt: new Date(clock.now()).toISOString(),
          site: { id: s.id, slug: s.slug, title: s.title },
          form: { id: 'test', title: 'Test' },
          values: { name: 'Test response' },
        }
        try {
          await send(s.id, JSON.stringify(event))
          return { ok: true as const }
        } catch (e) {
          // Only what deliver says (never a raw network error), so the test can't probe the server's network
          return c.json({ message: `It didn’t go through: ${e instanceof DeliveryError ? e.message : 'the address couldn’t be reached'}.` }, 502)
        }
      })
      api(app, contract.submissions, (_c, { site }) => ({ submissions: store.list(site.id) }))
      api(app, contract.removeSubmission, async (c, { site: s, params }) => {
        return (await store.remove(s.id, params.sid)) ? { ok: true as const } : c.json({ message: 'Not found' }, 404)
      })
    },
    visit: async (c, host, site, _rest, base) =>
      site.visibility === 'public'
        ? handleForm(
            c,
            {
              store,
              page: host.page,
              escHtml: host.escHtml,
              sandboxed: host.sandboxed,
              forms: async (siteId) => readForms((await host.sites.file(siteId, 'forms.json'))?.data ?? null),
              budget: (siteId) => host.budget(siteId),
              counted: (formId) => host.countResponse(site.id, formId),
              received: (form, values, id) => {
                if (!queue || !store.webhooks.get(site.id)) return
                const event = {
                  type: 'form.response',
                  id,
                  createdAt: new Date(clock.now()).toISOString(),
                  site: { id: site.id, slug: site.slug, title: site.title },
                  form: { id: form.id, title: form.title },
                  values,
                }
                queue.push('forms.webhook', { siteId: site.id, body: JSON.stringify(event) } satisfies WebhookJob)
              },
            },
            site,
            base,
            host.humanCheck(c),
          )
        : null,
  }
}
