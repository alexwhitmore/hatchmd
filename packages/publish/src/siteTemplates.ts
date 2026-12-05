import type { Vault } from '@hatch/vault'
import type { SiteConfig } from './config.ts'
import { checkStyle, type OwnTemplate, type SiteStyle, TEMPLATE_IDS, type TemplateId } from './siteStyle.ts'

/*
 * Templates people save in their own vault. Each is one small JSON file in
 * .hatch/site-templates, named by its id: a name, a line about it, the built-in it
 * starts from and the settings on top. A site picks it like a built-in
 * (`"template": "my-look"`), so a look can be reused across sites and vaults by
 * copying one file, and an agent can write one with the same checked settings.
 */

export const SITE_TEMPLATES_DIR = '.hatch/site-templates'
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** The id a template's name gets: lowercase words joined by dashes, never a built-in's, short enough for a -2 */
export function templateId(name: string, taken: readonly string[] = []): string {
  const base =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36)
      .replace(/-+$/, '') || 'my-look'
  const used = new Set<string>([...TEMPLATE_IDS, ...taken])
  if (!used.has(base)) return base
  for (let i = 2; ; i++) if (!used.has(`${base}-${i}`)) return `${base}-${i}`
}

/** What's wrong with one saved template file, in plain words. Empty when it's fine */
export function checkTemplate(id: string, data: unknown): string[] {
  const at = `${SITE_TEMPLATES_DIR}/${id}.json`
  if (!ID.test(id) || id.length > 40) return [`${at}: the file name should be lowercase letters, numbers and dashes, like my-look.json.`]
  if ((TEMPLATE_IDS as readonly string[]).includes(id)) return [`${at}: "${id}" is a built-in template's name. Rename the file.`]
  if (!isObj(data)) return [`${at} should be { "name", "help", "base", "style" }.`]
  const out: string[] = []
  if (typeof data.name !== 'string' || !data.name.trim() || data.name.length > 40) out.push(`${at}: name should be text of 1 to 40 characters.`)
  if (data.help !== undefined && (typeof data.help !== 'string' || data.help.length > 120)) out.push(`${at}: help should be text of at most 120 characters.`)
  if (data.base !== undefined && !(typeof data.base === 'string' && (TEMPLATE_IDS as readonly string[]).includes(data.base)))
    out.push(`${at}: base should be one of ${TEMPLATE_IDS.map((x) => `"${x}"`).join(', ')}.`)
  for (const p of checkStyle(undefined, data.style ?? {})) out.push(`${at}: ${p}`)
  for (const k of Object.keys(data)) if (!['name', 'help', 'base', 'style'].includes(k)) out.push(`${at}: ${k} isn't a template setting (name, help, base, style).`)
  return out
}

/**
 * Every template saved in the vault, sorted by name, and what's wrong with any of
 * them. A file with problems still loads with what can be used, like site.json
 */
export async function readSiteTemplates(vault: Pick<Vault, 'fs'>): Promise<{ templates: OwnTemplate[]; problems: string[]; ids: string[] }> {
  const templates: OwnTemplate[] = []
  const problems: string[] = []
  /** Every template file's id, broken or not: a plugin's look never takes one */
  const ids: string[] = []
  let files: string[] = []
  try {
    files = (await vault.fs.list(SITE_TEMPLATES_DIR))
      .filter((e) => e.kind === 'file' && e.path.startsWith(`${SITE_TEMPLATES_DIR}/`) && e.path.endsWith('.json') && !e.path.slice(SITE_TEMPLATES_DIR.length + 1).includes('/'))
      .map((e) => e.path)
  } catch {
    return { templates, problems, ids }
  }
  for (const path of files.sort()) {
    const id = path.slice(SITE_TEMPLATES_DIR.length + 1, -'.json'.length)
    ids.push(id.toLowerCase())
    let data: unknown
    try {
      data = JSON.parse(await vault.fs.readText(path))
    } catch {
      problems.push(`${path} isn't valid JSON.`)
      continue
    }
    const found = checkTemplate(id, data)
    problems.push(...found)
    if (!ID.test(id) || (TEMPLATE_IDS as readonly string[]).includes(id) || !isObj(data)) continue
    const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 40) : id
    const help = typeof data.help === 'string' ? data.help.slice(0, 120) : ''
    const base = typeof data.base === 'string' && (TEMPLATE_IDS as readonly string[]).includes(data.base) ? (data.base as TemplateId) : undefined
    templates.push({ id, name, help, ...(base ? { base } : {}), style: isObj(data.style) ? data.style : {} })
  }
  templates.sort((a, b) => a.name.localeCompare(b.name))
  return { templates, problems, ids }
}

/** Saves a template file and returns its id. A new name gets a new file; saving under a taken id replaces it */
export async function saveSiteTemplate(
  vault: Pick<Vault, 'fs'>,
  t: { id?: string; name: string; help?: string; base?: TemplateId; style: Partial<SiteStyle> },
  taken: readonly string[] = [],
): Promise<string> {
  // A new name never lands on a file that's there, even one that doesn't parse or a name in other case
  let existing: string[] = []
  try {
    existing = (await vault.fs.list(SITE_TEMPLATES_DIR))
      .filter((e) => e.path.startsWith(`${SITE_TEMPLATES_DIR}/`))
      .map((e) =>
        e.path
          .slice(SITE_TEMPLATES_DIR.length + 1)
          .replace(/\.json$/i, '')
          .toLowerCase(),
      )
  } catch {
    // No folder yet
  }
  const id = t.id && ID.test(t.id) && !(TEMPLATE_IDS as readonly string[]).includes(t.id) ? t.id : templateId(t.name, [...taken, ...existing])
  const file = { name: t.name.trim().slice(0, 40) || id, ...(t.help ? { help: t.help.slice(0, 120) } : {}), ...(t.base && t.base !== 'hatch' ? { base: t.base } : {}), style: t.style }
  await vault.fs.writeText(`${SITE_TEMPLATES_DIR}/${id}.json`, JSON.stringify(file, null, 2) + '\n')
  return id
}

/** The saved templates a site's build needs: none unless it picked one, whose file problems become publish warnings */
export async function savedTemplatesFor(vault: Pick<Vault, 'fs'>, config: SiteConfig, warnings: string[], looks: readonly OwnTemplate[] = []): Promise<OwnTemplate[]> {
  if (config.template === undefined || (TEMPLATE_IDS as readonly string[]).includes(config.template) || (config.kind !== 'blog' && config.kind !== 'portfolio')) return []
  const { templates, problems, ids } = await readSiteTemplates(vault)
  warnings.push(...problems.filter((p) => p.startsWith(`${SITE_TEMPLATES_DIR}/${config.template}.json`)))
  return [...templates, ...pluginLooks(looks, ids)]
}

/**
 * Looks from plugins, checked like a saved template: one with problems or an id a template
 * file in the vault already has (`ids` from readSiteTemplates, even a broken one) is left
 * out, so a plugin can never change a look the person made
 */
export function pluginLooks(looks: readonly OwnTemplate[], ids: readonly string[]): OwnTemplate[] {
  const taken = new Set(ids)
  const out: OwnTemplate[] = []
  for (const l of looks) {
    if (taken.has(l.id) || checkTemplate(l.id, { name: l.name, ...(l.help ? { help: l.help } : {}), ...(l.base ? { base: l.base } : {}), style: l.style }).length) continue
    taken.add(l.id)
    out.push(l)
  }
  return out
}
