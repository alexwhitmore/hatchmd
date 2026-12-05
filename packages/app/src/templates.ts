import { canSetField, parseFrontmatter, setFrontmatterField } from '@hatch/markdown'
import { fillTemplate as fill, type Vault } from '@hatch/vault'

/**
 * Templates, the way Obsidian's built-in Templates plugin does them: notes in
 * a templates folder (set in .obsidian/templates.json), with {{title}},
 * {{date}} and {{time}} filled in. {{date:YYYY-MM-DD}} picks a format.
 */

export interface TemplateSettings {
  folder: string
  dateFormat: string
  timeFormat: string
}

const SETTINGS = '.obsidian/templates.json'
const DEFAULTS: TemplateSettings = { folder: 'Templates', dateFormat: 'YYYY-MM-DD', timeFormat: 'HH:mm' }

export async function readTemplateSettings(vault: Vault): Promise<TemplateSettings> {
  try {
    const raw = JSON.parse(await vault.fs.readText(SETTINGS)) as Record<string, unknown>
    const str = (v: unknown, d: string) => (typeof v === 'string' && v.trim() ? v.trim() : d)
    return { folder: str(raw.folder, DEFAULTS.folder).replace(/^\/+|\/+$/g, ''), dateFormat: str(raw.dateFormat, DEFAULTS.dateFormat), timeFormat: str(raw.timeFormat, DEFAULTS.timeFormat) }
  } catch {
    return { ...DEFAULTS }
  }
}

/** Save the folder, keeping any other settings Obsidian put in the file */
export async function writeTemplateFolder(vault: Vault, folder: string) {
  let raw: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(await vault.fs.readText(SETTINGS)) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) raw = parsed as Record<string, unknown>
  } catch (e) {
    // A file that exists but can't be read is left alone
    if (await vault.fs.exists(SETTINGS)) throw new Error(`Couldn't read ${SETTINGS}: ${(e as Error).message}`)
  }
  raw.folder = folder.replace(/^\/+|\/+$/g, '')
  await vault.fs.writeText(SETTINGS, JSON.stringify(raw, null, 2))
}

/** Template notes, by path */
export function listTemplates(vault: Vault, folder: string): string[] {
  const prefix = folder ? `${folder}/` : ''
  return vault
    .allNotes()
    .map((n) => n.path)
    .filter((p) => prefix && p.startsWith(prefix))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}

/** Fill in {{title}}, {{date}}, {{time}} and their {{date:FORMAT}} forms, with the vault's formats */
export function fillTemplate(text: string, o: { title: string; now?: Date; settings?: TemplateSettings }): string {
  const s = o.settings ?? DEFAULTS
  return fill(text, { title: o.title, date: o.now, dateFormat: s.dateFormat, timeFormat: s.timeFormat })
}

const FM = /^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/

/** Split a filled template into its frontmatter and body */
export function splitTemplate(text: string): { frontmatter: string | null; body: string } {
  const m = FM.exec(text)
  return m ? { frontmatter: m[0], body: text.slice(m[0].length) } : { frontmatter: null, body: text }
}

/**
 * Add a template's properties to a note's. Ones the note already has stay as
 * they are, except tags, aliases and cssclasses, which are combined. New ones
 * are copied as written, so nested values, dates and list styles survive.
 */
export function mergeFrontmatter(note: string | null, template: string | null): string | null {
  if (!template) return note
  if (!note || !FM.test(note)) return template
  const have = parseFrontmatter(note)
  const add = parseFrontmatter(template)
  let out = note
  const extra: string[] = []
  for (const [key, lines] of topLevelChunks(template)) {
    if (!Object.hasOwn(have, key)) {
      if (canSetField(out, key)) extra.push(...lines)
      continue
    }
    if (!LIST_KEYS.has(key.toLowerCase()) || !canSetField(out, key)) continue
    const mine = asList(have[key])
    const all = asList(add[key])
    // A nested item can't be rewritten safely, so that list stays as the note has it
    if (!mine || !all) continue
    const theirs = all.filter((x) => !mine.includes(x))
    if (theirs.length) out = setFrontmatterField(out, key, [...mine, ...theirs])!
  }
  if (!extra.length) return out
  const m = FM.exec(out)!
  const close = m[0].lastIndexOf('---')
  const nl = m[0].includes('\r\n') ? '\r\n' : '\n'
  return out.slice(0, close) + extra.join(nl) + nl + out.slice(close)
}

const LIST_KEYS = new Set(['tags', 'aliases', 'cssclasses'])
const isScalar = (v: unknown): v is string | number | boolean => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
/** A list field's items as text, or null when one is nested (writing it back would give "[object Object]") */
function asList(v: unknown): string[] | null {
  const items: unknown[] = Array.isArray(v) ? v : v === null || v === undefined || v === '' ? [] : [v]
  return items.every(isScalar) ? items.map((x) => String(x)) : null
}

/** A frontmatter block split into its top-level keys, each with its lines as written */
function topLevelChunks(fm: string): [string, string[]][] {
  const lines = fm.replace(/\r\n/g, '\n').split('\n')
  const body = lines.slice(1, lines.lastIndexOf('---') > 0 ? lines.lastIndexOf('---') : lines.length)
  const out: [string, string[]][] = []
  for (const l of body) {
    const k = /^([^\s#-][^:]*?)\s*:(?:\s|$)/.exec(l)
    if (k) out.push([k[1]!.replace(/^["']|["']$/g, ''), [l]])
    else if (out.length && l.trim()) out[out.length - 1]![1].push(l)
  }
  return out
}

/** A starter template for a new templates folder */
export const EXAMPLE_TEMPLATE = `---
date: "{{date}}"
tags: [meeting]
---
# {{title}}

## Notes

## Next steps

- [ ]
`
