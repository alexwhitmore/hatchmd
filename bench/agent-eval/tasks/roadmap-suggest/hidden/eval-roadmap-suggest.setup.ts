// Shared setup for the roadmap-suggest hidden tests. Each file gets its own rate limits (vitest runs files apart).
import { writeZip } from '../../../packages/import/src/zip.ts'
import { buildSite, httpSites } from '../../../packages/publish/src/index.ts'
import { MemoryFileSystem, Vault } from '../../../packages/vault/src/index.ts'
import { createSitesStore } from './sites.ts'
import { testApp } from './testing.ts'
import { createVotesStore } from './votes.ts'

const H = 'http://acme-rm.sites.test'

export async function setup(kind: 'roadmap' | 'docs' = 'roadmap') {
  const t = await testApp(({ db, blobs }) => ({ sites: createSitesStore(db, blobs), sitesHost: 'sites.test', votes: createVotesStore(db) }))
  const alex = await t.user('alex@example.com', { verified: true })
  const eve = await t.user('eve@example.com', { verified: true })
  const sites = httpSites(alex.request, 'http://localhost:8787')
  const site = await sites.create('acme-rm', 'Acme roadmap')
  const files: Record<string, string> = { 'R/index.md': '# Roadmap\n', 'R/Sync.md': '---\nstatus: Planned\n---\n# Sync\n' }
  const built = await buildSite(await Vault.open(new MemoryFileSystem(files)), { title: 'Acme', kind, folders: ['R'], hosted: 'acme-rm' })
  await sites.deploy(site.id, writeZip(Object.fromEntries(built.files)))
  /** Suggest from a browser on the site (or elsewhere, with other headers) */
  const suggest = (fields: Record<string, string>, headers: Record<string, string> = {}, ip = '203.0.113.7') =>
    t.visit(`${H}/__suggest`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', origin: H, 'sec-fetch-site': 'same-origin', 'x-forwarded-for': ip, 'x-real-ip': ip, 'cf-connecting-ip': ip, ...headers },
      body: new URLSearchParams(fields).toString(),
    })
  const list = async (who = alex) => who.request(`/api/sites/${site.id}/suggestions`)
  return { t, alex, eve, site, suggest, list }
}

export type Listed = { suggestions: { id: string; title: string; details: string; createdAt: number }[] }
