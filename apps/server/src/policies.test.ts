import { describe, expect, it } from 'vitest'
import { httpSites } from '../../../packages/publish/src/index.ts'
import { httpSyncAccount } from '../../../packages/sync/src/index.ts'
import { createAnalyticsStore } from './analytics.ts'
import { createCareersStore } from './careers.ts'
import { createDomainsStore } from './domains.ts'
import { createFormsStore } from './forms.ts'
import { createNotifyStore } from './notify.ts'
import { createNewsletterStore } from './newsletter.ts'
import { createSitesStore } from './sites.ts'
import { createSyncStore } from './sync.ts'
import { API, testApp } from './testing.ts'
import { createVotesStore } from './votes.ts'

/**
 * Every route on someone's site or vault refuses everyone else, including
 * routes added later: this walks the app's own route list, so a new route
 * that forgets its ownership check fails here without a test of its own.
 * It makes a real invite, subscriber, form response and application, so
 * routes that name one of those are reached too.
 */
describe('who may touch a site or a vault', () => {
  it('only its owner, on every route that names one', async () => {
    const t = await testApp(({ db, blobs }) => ({
      sync: createSyncStore(db, blobs),
      sites: createSitesStore(db, blobs),
      sitesHost: 'sites.test',
      newsletter: createNewsletterStore(db),
      careers: createCareersStore(db, blobs),
      forms: createFormsStore(db, blobs),
      votes: createVotesStore(db),
      domains: createDomainsStore(db),
      analytics: createAnalyticsStore(db),
      notify: { store: createNotifyStore(db), db },
    }))
    const alex = await t.user('alex@example.com', { verified: true })
    const eve = await t.user('eve@example.com', { verified: true })
    const site = await httpSites(alex.request, API).create('alex-docs', 'Docs')
    const vault = await httpSyncAccount(alex.request).create('Notes')

    const named = t.app.routes.filter((r) => r.method !== 'ALL' && (r.path.startsWith('/api/sites/:id') || r.path.startsWith('/api/sync/vaults/:vault')))
    expect(named.length).toBeGreaterThan(20)
    // Real things under them, so the owner reaches each one and a stranger's refusal means something
    const invite = await httpSyncAccount(alex.request).invite(vault.id, 'kim@example.com')
    t.db.prepare(`insert into subscriber (id, site_id, email, status, created_at) values ('sub1', ?, 'sam@example.com', 'active', 0)`).run(site.id)
    const inbox = t.db.prepare(`insert into inbox (id, site_id, kind, ref, email, data, bytes, created_at) values (?, ?, ?, 'x', 'sam@example.com', '{}', 2, 0)`)
    inbox.run('form1', site.id, 'form')
    inbox.run('app1', site.id, 'application')
    const child: Record<string, string> = { invites: invite.id, subscribers: 'sub1', submissions: 'form1', applications: 'app1' }
    const fill = (path: string) =>
      path
        .replace(':id', site.id)
        .replace(':vault', vault.id)
        .replace(/(\w+)\/:\w+/g, (_, parent: string) => `${parent}/${child[parent] ?? 'x'}`)
        .replace('*', 'note.md')
    const call = (who: typeof alex | null, r: (typeof named)[number]) => {
      const init = { method: r.method, headers: { 'content-type': 'application/json' }, body: r.method === 'GET' || r.method === 'HEAD' ? undefined : '{}' }
      return who ? who.request(fill(r.path), init) : t.fetch(`${API}${fill(r.path)}`, init)
    }
    for (const r of named) {
      expect([401, 403, 404], `${r.method} ${r.path} as someone else`).toContain((await call(eve, r)).status)
      expect([401, 403, 404], `${r.method} ${r.path} signed out`).toContain((await call(null, r)).status)
    }
    // The owner gets past the check on each one, so a refusal above came from the check, not from a made-up id.
    // Deleting the site or vault itself goes last, or the rest would 404.
    const last = (r: (typeof named)[number]) => (r.method === 'DELETE' && (r.path === '/api/sites/:id' || r.path === '/api/sync/vaults/:vault') ? 1 : 0)
    const notFound: string[] = []
    for (const r of [...named].sort((a, b) => last(a) - last(b))) {
      const status = (await call(alex, r)).status
      expect([401, 403], `${r.method} ${r.path} as its owner`).not.toContain(status)
      if (status === 404) notFound.push(`${r.method} ${r.path}`)
    }
    // The few the owner can't reach here: each is covered by its own test with a real one. A new route that lands
    // here needs that too, and a line below saying where.
    expect(notFound.sort()).toEqual(
      [
        'DELETE /api/sync/vaults/:vault/people/:user', // needs a member; sharing.test.ts has a member try it
        'GET /api/sites/:id/applications/:aid/resume', // needs an uploaded resume; careers.test.ts
        'POST /api/sites/:id/domain/check', // needs a domain; domains.test.ts
      ].sort(),
    )
  })
})
