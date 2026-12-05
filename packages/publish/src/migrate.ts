import { importFiles, type ImportResult, type InputFile, writeImport } from '@hatch/import'
import type { Vault } from '@hatch/vault'
import { readSiteConfig, type SiteConfig, writeSiteConfig } from './config.ts'
import { buildSite, type BuiltSite } from './site.ts'

/**
 * Moving a docs site to Hatch in one step, for people and for agents: import the source, keep its
 * settings, build the site to check it, and write a report of anything that needs a look.
 * The app's import dialog and the hatch-migrate command both use this.
 */

/** A docs import's settings (logo, color, links, redirects…) as the site config for the folder it went into */
export function importedSiteConfig(result: ImportResult, dest: string): SiteConfig | null {
  if (!result.site) return null
  const { title, logo, logoDark, accent, tabs, variants, links, redirects, favicon, footer } = result.site
  const at = (p: string | undefined) => p && `${dest}/${p}`
  return {
    title: title || dest.charAt(0).toUpperCase() + dest.slice(1),
    kind: 'docs',
    folders: [dest],
    home: result.files.has('index.md') ? `${dest}/index.md` : undefined,
    logo: at(logo),
    logoDark: at(logoDark),
    favicon: at(favicon),
    accent,
    tabs,
    variants,
    links,
    redirects,
    footer,
  }
}

export interface Migration {
  /** The vault folder the pages went into */
  dest: string
  result: ImportResult
  /** Whether the site settings were written (a vault that already has a site keeps its own) */
  configured: boolean
  site: BuiltSite | null
  /** Markdown: what came over, what needs a look, and what to do next */
  report: string
}

/** Import a docs site into the vault, set up its site, build it once to check, and report */
export async function migrateDocs(vault: Vault, files: InputFile[], opts: { folder?: string } = {}): Promise<Migration> {
  const result = await importFiles(files)
  const dest = await writeImport(vault, opts.folder?.trim() || result.site?.title || 'Docs', result)
  const existing = await readSiteConfig(vault)
  const config = existing ?? importedSiteConfig(result, dest)
  if (!existing && config) await writeSiteConfig(vault, config)
  let site: BuiltSite | null = null
  let failed = ''
  if (config) {
    try {
      site = await buildSite(vault, config)
    } catch (e) {
      failed = e instanceof Error ? e.message : String(e)
    }
  }
  return { dest, result, configured: !existing && !!config, site, report: migrationReport({ dest, result, existing: !!existing, site, failed }) }
}

const dec = new TextDecoder()

function migrationReport(o: { dest: string; result: ImportResult; existing: boolean; site: BuiltSite | null; failed: string }): string {
  const { result } = o
  const notes = [...result.files].filter(([p]) => p.endsWith('.md')).map(([p, d]) => [p, dec.decode(d)] as const)
  const kept = notes.filter(([, t]) => /^---\n[\s\S]*?^slug: \//m.test(t)).length
  const unlisted = notes.filter(([, t]) => /^---\n[\s\S]*?^unlisted: true$/m.test(t)).length
  const lines = [
    '# Migration report',
    '',
    `- Pages: ${result.notes}, in the folder “${o.dest}”. Pictures and files: ${result.attachments}.`,
    `- Kind: ${result.source === 'docs' ? 'a docs site' : result.source}.`,
    `- Addresses: every page keeps the address it had. ${kept} carry it in a \`slug\` property because their place in the vault would give another one.`,
    result.site?.redirects?.length ? `- Redirects carried over: ${result.site.redirects.length}.` : null,
    unlisted ? `- Pages outside the sidebar (\`unlisted: true\`): ${unlisted}. They are published and found by search.` : null,
    `- Site settings: ${o.existing ? 'this vault already had a site, so its settings stay. The new folder is not published until you add it to that site.' : result.site ? 'written to .hatch/site.json (name, logo, color, header and footer links, redirects).' : 'none, since this wasn’t a docs site.'}`,
    '',
    '## Needs a look',
    '',
    ...(result.warnings.length ? result.warnings.map((w) => `- ${w}`) : ['- Nothing. Every page and component came over.']),
    '',
    '## Site check',
    '',
    o.failed ? `- The site didn’t build: ${o.failed}` : o.site ? `- Built ${o.site.pages.length} pages.` : '- Not built: there are no site settings to build with.',
    ...(o.site?.warnings.map((w) => `- ${w}`) ?? []),
    '',
    '## Next steps',
    '',
    '1. Open each page named under Needs a look. A component with no Hatch match kept only its text: rebuild it with a Hatch block (the table in Hatch’s docs/migrate-docs.md), or as a custom component in .hatch/components.',
    '2. Links that go nowhere point outside the docs (a blog, an app, an API reference). Make them full addresses, or bring those pages over too.',
    '3. Publish, then open a few pages next to the original site: the sidebar, code blocks, callouts, tabs and pictures should match.',
    '',
  ]
  return lines.filter((l) => l !== null).join('\n')
}
