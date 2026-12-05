// Hidden grader for the server-clear-votes eval task. Copied into apps/server/src before grading.
import { describe, expect, it } from 'vitest'
import { httpSites } from '../../../packages/publish/src/index.ts'
import { createSitesStore } from './sites.ts'
import { testApp } from './testing.ts'
import { createVotesStore } from './votes.ts'

const API = 'http://localhost:8787'

async function setup() {
  let votes!: ReturnType<typeof createVotesStore>
  const t = await testApp(({ db, blobs }) => {
    votes = createVotesStore(db)
    return { sites: createSitesStore(db, blobs), sitesHost: 'sites.test', votes }
  })
  const alex = await t.user('alex@example.com', { verified: true })
  const eve = await t.user('eve@example.com', { verified: true })
  const site = await httpSites(alex.request, API).create('acme-rm', 'Acme roadmap')
  for (const v of ['v1', 'v2', 'v3']) votes.add(site.id, 'sync', v, `ip-${v}`)
  votes.add(site.id, 'canvas', 'v1', 'ip-v1')
  return { t, alex, eve, site, votes }
}

describe('eval: clearing the votes on one roadmap item', () => {
  it('removes every vote on that item and says how many', async () => {
    const { alex, site, votes } = await setup()
    const res = await alex.request(`/api/sites/${site.id}/votes/sync`, { method: 'DELETE' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ removed: 3 })
    expect(votes.counts(site.id)).toEqual({ canvas: 1 })
    const after = await alex.request(`/api/sites/${site.id}/votes`)
    expect(((await after.json()) as { votes: Record<string, number> }).votes).toEqual({ canvas: 1 })
  })

  it('answers removed 0 for an item nobody voted for', async () => {
    const { alex, site } = await setup()
    const res = await alex.request(`/api/sites/${site.id}/votes/nothing-here`, { method: 'DELETE' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ removed: 0 })
  })

  it('refuses strangers and signed-out callers, and leaves the votes alone', async () => {
    const { t, eve, site, votes } = await setup()
    expect([403, 404]).toContain((await eve.request(`/api/sites/${site.id}/votes/sync`, { method: 'DELETE' })).status)
    expect((await t.fetch(`${API}/api/sites/${site.id}/votes/sync`, { method: 'DELETE' })).status).toBe(401)
    expect(votes.counts(site.id)).toEqual({ sync: 3, canvas: 1 })
  })

  it('stress: leaves the same item on another site alone, and a second clear removes 0', async () => {
    const { alex, site, votes } = await setup()
    const other = await httpSites(alex.request, API).create('acme-two', 'Acme two')
    votes.add(other.id, 'sync', 'v9', 'ip-v9')
    const first = await alex.request(`/api/sites/${site.id}/votes/sync`, { method: 'DELETE' })
    expect(await first.json()).toEqual({ removed: 3 })
    const again = await alex.request(`/api/sites/${site.id}/votes/sync`, { method: 'DELETE' })
    expect(await again.json()).toEqual({ removed: 0 })
    expect(votes.counts(other.id)).toEqual({ sync: 1 })
  })

  it('errors use the shared shape', async () => {
    const { eve, site } = await setup()
    const body = (await (await eve.request(`/api/sites/${site.id}/votes/sync`, { method: 'DELETE' })).json()) as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual(expect.arrayContaining(['code', 'message', 'requestId', 'retryable']))
  })
})
