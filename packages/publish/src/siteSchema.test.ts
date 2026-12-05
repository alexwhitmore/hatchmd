import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { readSiteConfig, writeSiteConfig } from './config.ts'
import { SITE_SCHEMA_FILE } from './siteSchema.ts'

describe('site settings schema', () => {
  it('site.json points at a schema written next to it, and reading leaves "$schema" out', async () => {
    const vault = await Vault.open(new MemoryFileSystem({}))
    await writeSiteConfig(vault, { title: 'Cabin', kind: 'docs', folders: ['Docs'], accent: '#16a34a' })
    const saved = JSON.parse(await vault.fs.readText('.hatch/site.json'))
    expect(Object.keys(saved)[0]).toBe('$schema')
    expect(saved.$schema).toBe('./site.schema.json')
    const schema = JSON.parse(await vault.fs.readText(SITE_SCHEMA_FILE))
    expect(schema.properties.accent.description).toMatch(/accent color/)
    expect(schema.additionalProperties).toBe(false)
    // Every key a saved file has is one the schema knows
    for (const k of Object.keys(saved)) expect(schema.properties).toHaveProperty([k])
    const read = await readSiteConfig(vault)
    expect(read).not.toHaveProperty('$schema')
    expect(read?.title).toBe('Cabin')
  })

  it("keeps settings it doesn't know, and leaves an up-to-date schema alone", async () => {
    const vault = await Vault.open(new MemoryFileSystem({ '.hatch/site.json': '{"title":"T","kind":"blog","future":1}' }))
    const config = (await readSiteConfig(vault))!
    await writeSiteConfig(vault, config)
    expect(JSON.parse(await vault.fs.readText('.hatch/site.json')).future).toBe(1)
    let writes = 0
    const write = vault.fs.writeText.bind(vault.fs)
    vault.fs.writeText = async (p, t) => {
      if (p === SITE_SCHEMA_FILE) writes++
      return write(p, t)
    }
    await writeSiteConfig(vault, config)
    expect(writes).toBe(0)
  })
})
