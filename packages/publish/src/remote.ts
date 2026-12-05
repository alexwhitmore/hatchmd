import { ApiFailure, codeFor, createApi, type Out, type Routes } from '@hatch/api'

/**
 * Talks to a Hatch server's site hosting. Pass the account client's `request`.
 * Every call goes through the API contract in @hatch/api, so these types are
 * the server's own.
 */

export type RemoteSite = Out<Routes['createSite']>['site']
export type Visibility = RemoteSite['visibility']
/** What the server can do: private sites need their own domain, invites need email */
export type SiteFeatures = Out<Routes['sites']>['features']
/** Visits to a site, counted on the server without cookies */
export type SiteStats = Out<Routes['stats']>
/** A site's own domain and the DNS records that connect it */
export type SiteDomain = Out<Routes['setDomain']>['domain']
/** Signs each delivery: X-Hatch-Signature is sha256=<HMAC-SHA256 of "<X-Hatch-Timestamp>.<body>"> */
export type SiteWebhook = Out<Routes['setWebhook']>['webhook']
/** How a site's owner hears about form responses and applications */
export type SiteNotify = Out<Routes['notifications']>
export type NewsletterInfo = Out<Routes['newsletter']>
export type RemoteApplication = Out<Routes['applications']>['applications'][number]
export type RemoteSubmission = Out<Routes['submissions']>['submissions'][number]

type Request = (path: string, init?: RequestInit) => Promise<Response>

/** A failed request, with the server's message, its status and its code if it sent one */
export { ApiFailure as RemoteError }

export function httpSites(request: Request, baseUrl: string) {
  const api = createApi(request)
  return {
    async list(): Promise<RemoteSite[]> {
      return (await this.overview()).sites
    },
    overview: () => api.sites(),
    create: async (slug: string, title: string) => (await api.createSite({ body: { slug, title } })).site,
    update: async (id: string, patch: { title?: string; visibility?: Visibility; invites?: string[]; newKey?: boolean; newsletter?: boolean }) =>
      (await api.updateSite({ params: { id }, body: patch })).site,
    async remove(id: string) {
      await api.deleteSite({ params: { id } })
    },
    deploy: async (id: string, zip: Uint8Array) => (await api.deploy({ params: { id }, bytes: zip as Uint8Array<ArrayBuffer> })).site,
    domain: async (id: string) => (await api.domain({ params: { id } })).domain,
    setDomain: async (id: string, domain: string) => (await api.setDomain({ params: { id }, body: { domain } })).domain,
    checkDomain: async (id: string) => (await api.checkDomain({ params: { id } })).domain,
    async removeDomain(id: string) {
      await api.removeDomain({ params: { id } })
    },
    setWebhook: async (id: string, url: string) => (await api.setWebhook({ params: { id }, body: { url } })).webhook,
    /** The webhook with its secret, asked for only when needed so the secret isn't kept around */
    webhook: async (id: string) => (await api.webhook({ params: { id } })).webhook,
    async removeWebhook(id: string) {
      await api.removeWebhook({ params: { id } })
    },
    async testWebhook(id: string) {
      await api.testWebhook({ params: { id } })
    },
    notifications: (id: string) => api.notifications({ params: { id } }),
    setNotifications: (id: string, patch: { email: boolean }) => api.setNotifications({ params: { id }, body: patch }),
    /** Visits over the last `days` days (7, 30 or 90) */
    stats: (id: string, days: number) => api.stats({ params: { id }, query: { days } }),
    /** The address people visit; for "link" sites it includes the secret key */
    url(site: RemoteSite) {
      const u = site.url || `${baseUrl.replace(/\/$/, '')}/s/${site.slug}/`
      return site.visibility === 'link' ? `${u}?key=${encodeURIComponent(site.key)}` : u
    },
  }
}

export interface IssueMail {
  subject: string
  html: string
  text: string
  url: string
  path: string
}

/** Newsletter calls for a hosted site */
export function httpNewsletter(request: Request) {
  const api = createApi(request)
  return {
    info: (siteId: string) => api.newsletter({ params: { id: siteId } }),
    async remove(siteId: string, subscriberId: string) {
      await api.removeSubscriber({ params: { id: siteId, sid: subscriberId } })
    },
    async test(siteId: string, mail: IssueMail): Promise<{ to: string }> {
      const r = await api.sendIssue({ params: { id: siteId }, body: { ...mail, test: true } })
      return { to: 'to' in r ? r.to : '' }
    },
    /** Ask for a new email confirmation link (Better Auth's route, outside the contract) */
    async resendConfirmation(email: string) {
      const res = await request('/api/auth/send-verification-email', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string; code?: string }
        throw new ApiFailure(res.status, body.message ?? `Request failed (${res.status})`, body.code ?? codeFor(res.status), body)
      }
    },
    async send(siteId: string, mail: IssueMail, again = false) {
      const r = await api.sendIssue({ params: { id: siteId }, body: { ...mail, again } })
      if (!('issue' in r)) throw new Error('The server sent a test instead of the issue')
      return r.issue
    },
  }
}

/** Job applications waiting on the server for a careers site */
export function httpCareers(request: Request) {
  const api = createApi(request)
  return {
    list: async (siteId: string) => (await api.applications({ params: { id: siteId } })).applications,
    async resume(siteId: string, id: string): Promise<Uint8Array> {
      const res = await api.resume({ params: { id: siteId, aid: id } })
      return new Uint8Array(await res.arrayBuffer())
    },
    async remove(siteId: string, id: string) {
      await api.removeApplication({ params: { id: siteId, aid: id } })
    },
    /** The owner makes a synced vault's people the site's hiring team (null stops it) */
    async linkVault(siteId: string, vaultId: string | null) {
      await api.siteVault({ params: { id: siteId }, body: { vault: vaultId ?? undefined } })
    },
    /** The careers site a shared vault's team works on */
    teamSite: (vaultId: string) => api.vaultCareers({ params: { vault: vaultId } }),
  }
}

/** Form submissions waiting on the server for a site */
export function httpForms(request: Request) {
  const api = createApi(request)
  return {
    list: async (siteId: string) => (await api.submissions({ params: { id: siteId } })).submissions,
    async remove(siteId: string, id: string) {
      await api.removeSubmission({ params: { id: siteId, sid: id } })
    },
  }
}

/** Upvote counts for a roadmap site's items, keyed by item key */
export async function remoteVotes(request: Request, siteId: string): Promise<Record<string, number>> {
  return (await createApi(request).votes({ params: { id: siteId } })).votes
}
