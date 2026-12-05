// Hidden grader for the votes-sweep eval task. Copied into apps/server/src before grading.
import { describe, expect, it } from 'vitest'
import { writeZip } from '../../../packages/import/src/zip.ts'
import { buildSite, httpSites } from '../../../packages/publish/src/index.ts'
import { MemoryFileSystem, Vault } from '../../../packages/vault/src/index.ts'
import { createSitesStore } from './sites.ts'
import { testApp } from './testing.ts'
import { createVotesStore } from './votes.ts'

async function setup() {
  let votes!: ReturnType<typeof createVotesStore>
  const t = await testApp(({ db, blobs }) => {
    votes = createVotesStore(db)
    return { sites: createSitesStore(db, blobs), sitesHost: 'sites.test', votes }
  })
  const alex = await t.user('alex@example.com')
  const sites = httpSites(alex.request, 'http://localhost:8787')
  const site = await sites.create('acme-rm', 'Acme roadmap')
  const publish = async (names: string[]) => {
    const files: Record<string, string> = { 'R/index.md': '# Roadmap\n' }
    for (const name of names) files[`R/${name}.md`] = `---\nstatus: Planned\n---\n# ${name}\n`
    const built = await buildSite(await Vault.open(new MemoryFileSystem(files)), { title: 'Acme', kind: 'roadmap', folders: ['R'], hosted: 'acme-rm' })
    await sites.deploy(site.id, writeZip(Object.fromEntries(built.files)))
    return Object.fromEntries((JSON.parse(new TextDecoder().decode(built.files.get('roadmap.json'))) as { items: { key: string; title: string }[] }).items.map((i) => [i.title, i.key]))
  }
  return { t, site, votes, publish }
}

describe('eval: the votes sweep', () => {
  it('forgets votes on items no longer on the roadmap, and keeps the rest', async () => {
    const { t, site, votes, publish } = await setup()
    const keys = await publish(['Sync', 'Canvas'])
    votes.add(site.id, keys.Sync!, 'v1', 'ip1')
    votes.add(site.id, keys.Canvas!, 'v1', 'ip1')
    votes.add(site.id, 'gone-item', 'v1', 'ip1')
    await t.schedule.run('votes sweep')
    expect(votes.counts(site.id)).toEqual({ [keys.Sync!]: 1, [keys.Canvas!]: 1 })

    await publish(['Sync'])
    await t.schedule.run('votes sweep')
    expect(votes.counts(site.id)).toEqual({ [keys.Sync!]: 1 })
  })

  it('casting a vote no longer prunes at random', async () => {
    const { readFileSync } = await import('node:fs')
    expect(readFileSync(new URL('./votes.ts', import.meta.url), 'utf8')).not.toMatch(/Math\.random\(\)\s*</)
  })
})
