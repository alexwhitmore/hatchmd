import type { Page } from './templates.ts'

/*
 * A docs site as an agent skill (agentskills.io), found the way
 * `npx skills add docs.example.com` looks for one: an index at
 * .well-known/agent-skills/index.json (Agent Skills Discovery 0.2.0) that
 * points at one SKILL.md. The skill holds the site's name, what it covers and
 * a line per page. The pages themselves stay on the site, so the agent reads
 * them fresh with curl and a docs fix reaches every project on its next task,
 * with nothing to reinstall. Only written when the site's address is known:
 * an installed skill needs full links.
 */

const SKILL_SCHEMA = 'https://schemas.agentskills.io/discovery/0.2.0/schema.json'
export const SKILL_INDEX = '.well-known/agent-skills/index.json'

/** site.json `skill`: false leaves it out, or a name and description in place of the ones made from the site */
export interface SkillConfig {
  name?: string
  description?: string
}

type Listed = Pick<Page, 'title' | 'url' | 'description' | 'noindex' | 'deck'>

/** A skill name: 1 to 64 of a-z, 0-9 and single hyphens, not at either end */
function skillName(text: string): string {
  const name = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 64)
    .replace(/^-+|-+$/g, '')
  return name || 'docs'
}

const isSkillName = (s: string) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s) && s.length <= 64

const line = (s: string) => s.replace(/\s+/g, ' ').trim()
const label = (s: string) => line(s).replace(/[\\[\]]/g, '\\$&')

/** When an agent should load the skill, under the 1024 characters the spec allows */
function describe(title: string, about: string): string {
  const what = about ? `${about.replace(/[.\s]+$/, '')}. ` : ''
  const text = `${what}Use when a task involves ${title}: setting it up, using it, or answering questions about it. Reads the current ${title} docs instead of relying on memory.`
  return text.length > 1024 ? `${text.slice(0, 1023).trimEnd()}…` : text
}

/**
 * SKILL.md for a docs site. `md(page)` is the page's Markdown copy from the site's root
 * (guides/start.md). The description is a JSON string, which YAML reads as written.
 */
function skillMarkdown(
  site: { title: string; description: string; url: string },
  pages: Listed[],
  md: (p: Listed) => string,
  opts: SkillConfig = {},
): { name: string; description: string; text: string } {
  const title = line(site.title) || 'these docs'
  const base = site.url.endsWith('/') ? site.url : `${site.url}/`
  const name = typeof opts.name === 'string' && isSkillName(opts.name) ? opts.name : skillName(site.title)
  const description = (typeof opts.description === 'string' ? line(opts.description) : '') || describe(title, line(site.description))
  const listed = pages.filter((p) => !p.noindex)
  const lines = [
    '---',
    `name: ${name}`,
    `description: ${JSON.stringify(description.slice(0, 1024))}`,
    '---',
    '',
    `# ${title}`,
    '',
    ...(line(site.description) ? [line(site.description), ''] : []),
    `The docs live at ${base}. Read the page a task needs before you answer or write code, because they change. Don't work from memory.`,
    '',
    `- Fetch a page as Markdown with \`curl -fsSL <address>\`, using the addresses below. A browsing tool hands back a summary, which drops code and tables.`,
    `- The index of every page is ${base}llms.txt, and every page in one file is ${base}llms-full.txt. Read single pages when you can: the whole file is large.`,
    `- With no network, say so and ask for the page, rather than guess.`,
    '',
    '## Pages',
    '',
    ...listed.map((p) => {
      const about = line(p.description ?? '')
      return `- [${label(p.title) || 'Untitled'}](${new URL(p.deck ? p.url : md(p), base).href})${about ? `: ${about}` : ''}`
    }),
    '',
  ]
  return { name, description, text: lines.join('\n') }
}

/** SHA-256 of the bytes, as the index wants it: sha256:<64 hex> */
async function sha256(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))
  return `sha256:${[...hash].map((b) => b.toString(16).padStart(2, '0')).join('')}`
}

/** Writes the skill and its index, and says whether it did. Nothing when the site has no address or `skill` is false */
export async function writeSkill(
  site: { title: string; description: string; url?: string },
  pages: Listed[],
  md: (p: Listed) => string,
  config: SkillConfig | boolean | null | undefined,
  put: (path: string, text: string) => void,
): Promise<boolean> {
  if (config === false || typeof site.url !== 'string' || !/^https?:\/\//i.test(site.url)) return false
  try {
    new URL(site.url)
  } catch {
    return false
  }
  const opts: SkillConfig = config && typeof config === 'object' ? config : {}
  // A name that breaks the spec's rule (site.schema.json flags it) gives way to one made from the title
  const skill = skillMarkdown({ ...site, url: site.url }, pages, md, opts)
  const path = `.well-known/agent-skills/${skill.name}/SKILL.md`
  put(path, skill.text)
  const index = {
    $schema: SKILL_SCHEMA,
    skills: [{ name: skill.name, type: 'skill-md', description: skill.description.slice(0, 1024), url: `${skill.name}/SKILL.md`, digest: await sha256(new TextEncoder().encode(skill.text)) }],
  }
  put(SKILL_INDEX, `${JSON.stringify(index, null, 2)}\n`)
  return true
}
