// Builds one small site of every kind into a folder, for scripts/responsive-check.py.
// Usage: npx tsx scripts/responsive-sites.ts <spec.json> <out-dir>
// The spec is { sites: [{ name, config, files: { path: text } }], images: { path: base64 } }.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { MemoryFileSystem, Vault } from '../packages/vault/src/index.ts'
import { buildSite, type SiteConfig } from '../packages/publish/src/index.ts'

const [specPath, out] = process.argv.slice(2)
if (!specPath || !out) throw new Error('Usage: npx tsx scripts/responsive-sites.ts <spec.json> <out-dir>')
const spec = JSON.parse(readFileSync(specPath, 'utf8')) as { sites: { name: string; config: SiteConfig; files: Record<string, string>; images?: Record<string, string> }[] }
const pages: string[] = []
for (const site of spec.sites) {
  const fs = new MemoryFileSystem()
  for (const [path, text] of Object.entries(site.files)) await fs.writeText(path, text)
  for (const [path, b64] of Object.entries(site.images ?? {})) await fs.writeBinary(path, new Uint8Array(Buffer.from(b64, 'base64')))
  const vault = await Vault.open(fs)
  const built = await buildSite(vault, site.config)
  for (const [path, bytes] of built.files) {
    const to = join(out, site.name, path)
    mkdirSync(dirname(to), { recursive: true })
    writeFileSync(to, bytes)
    if (path.endsWith('.html')) pages.push(`${site.name}/${path}`)
  }
}
writeFileSync(join(out, 'pages.json'), JSON.stringify(pages))
console.log(`${pages.length} pages`)
