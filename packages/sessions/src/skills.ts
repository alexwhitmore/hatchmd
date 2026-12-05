import { hash } from './corrections.ts'
import { clip } from './types.ts'

/**
 * One source for skills: the person writes each skill once, as a note in the
 * vault's "Agent skills" folder, and Hatch copies it into every Claude Code
 * account's `skills` folder and Codex's, as `<name>/SKILL.md`.
 *
 * Hatch only touches skills it wrote. In each it keeps `.hatch-skill`: a hash
 * of what it wrote, and which vault it came from. A folder without it is the
 * person's own, and a SKILL.md that no longer matches was edited by hand.
 * Both are left alone and reported. A note that's gone takes its copy with
 * it only when the copy came from the same vault, is still exactly what Hatch
 * wrote, and its folder holds nothing else.
 */

export const SKILLS_FOLDER = 'Agent skills'
export const SKILL_MARK = '.hatch-skill'
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/
const MAX_BODY = 100_000
const MAX_DESCRIPTION = 1000

export interface SkillSource {
  name: string
  description: string
  body: string
}

/** "Release checklist.md" as "release-checklist" */
export function skillName(path: string): string {
  const base = path.split('/').pop()!.replace(/\.md$/i, '')
  return base
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64)
}

/** Why a skill can't be written, or null when it can */
export function skillProblem(s: SkillSource): string | null {
  if (!NAME.test(s.name)) return 'its name needs letters or numbers'
  if (!s.description.trim() || /[\r\n]/.test(s.description) || s.description.length > MAX_DESCRIPTION) return 'it needs a one-line description saying when to use it'
  if (!s.body.trim()) return 'it’s empty'
  if (s.body.length > MAX_BODY) return 'it’s over 100,000 characters'
  return null
}

/** `description:` from front matter: a plain or quoted value, or a `>` / `|` block */
function frontDescription(fm: string): string {
  const lines = fm.split(/\r?\n/)
  const i = lines.findIndex((l) => l.startsWith('description:'))
  if (i < 0) return ''
  const value = lines[i]!.replace(/^description:[ \t]*/, '').trim()
  if (/^[>|][+-]?$/.test(value)) {
    const block: string[] = []
    for (const l of lines.slice(i + 1)) {
      if (!/^\s+\S/.test(l)) break
      block.push(l.trim())
    }
    return block.join(' ')
  }
  const q = /^(["'])(.*)\1$/.exec(value)
  if (!q) return value
  return q[1] === '"' ? q[2]!.replace(/\\(["\\])/g, '$1') : q[2]!.replace(/''/g, "'")
}

/** A skill from its note: `description:` in the front matter, or else the first plain line */
export function readSkill(path: string, text: string): SkillSource | { error: string } {
  let body = text.replace(/^\uFEFF/, '')
  let description = ''
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(body)
  if (fm) {
    body = body.slice(fm[0].length)
    description = frontDescription(fm[1]!)
  }
  body = body.trim()
  if (!description)
    description =
      body
        .split('\n')
        .find((l) => l.trim() && !/^(?:#|```|[-*>|])/.test(l.trim()))
        ?.trim() ?? ''
  const s = { name: skillName(path), description: clip(description.replace(/\s+/g, ' ').trim(), MAX_DESCRIPTION), body }
  const problem = skillProblem(s)
  return problem ? { error: problem } : s
}

/** The SKILL.md Hatch writes. Values are quoted the JSON way, which YAML reads too, so a name like "no" stays text */
export function skillFile(s: SkillSource): string {
  return `---\nname: ${JSON.stringify(s.name)}\ndescription: ${JSON.stringify(s.description)}\n---\n\n${s.body}\n`
}

export const skillHash = (text: string) => hash(text)

/** The marker: the hash of what Hatch wrote, then which vault it came from */
export const skillMark = (text: string, source: string) => `${skillHash(text)}\n${source}\n`

/** What's in one target folder now, per skill folder name (lowercase: macOS and Windows ignore case) */
export interface SkillOnDisk {
  /** The SKILL.md, or null when the folder has none */
  text: string | null
  /** Hatch's marker as written, or null when Hatch didn't write this one */
  mark: string | null
  /** A link, not a folder: never written through */
  link?: boolean
  /** Other files the person put in the folder */
  extra?: boolean
  /** Its name isn't exactly the lowercase one, or two folders differ only in case */
  odd?: boolean
}

export type SkillAction = { name: string; do: 'add' | 'update' | 'remove' } | { name: string; do: 'skip'; why: 'yours' | 'edited' | 'link' }

const markHash = (mark: string) => mark.split('\n')[0]!.trim()
const markSource = (mark: string) => mark.split('\n')[1]?.trim() ?? ''

/** What to do in one target folder to make it match the notes. `source` names the vault; `keep` are notes that exist but couldn't be read */
export function planSkills(sources: SkillSource[], disk: Map<string, SkillOnDisk>, source: string, keep: string[] = []): SkillAction[] {
  const out: SkillAction[] = []
  const wanted = new Set<string>()
  for (const s of sources) {
    if (wanted.has(s.name)) continue
    wanted.add(s.name)
    const now = disk.get(s.name)
    const text = skillFile(s)
    if (!now) out.push({ name: s.name, do: 'add' })
    else if (now.link) out.push({ name: s.name, do: 'skip', why: 'link' })
    else if (now.mark === null || now.odd) out.push({ name: s.name, do: 'skip', why: 'yours' })
    else if (now.text === text) continue
    else if (now.text !== null && skillHash(now.text) !== markHash(now.mark)) out.push({ name: s.name, do: 'skip', why: 'edited' })
    else out.push({ name: s.name, do: 'update' })
  }
  for (const [name, now] of disk) {
    if (wanted.has(name) || keep.includes(name) || now.link || now.odd || now.extra || now.mark === null || markSource(now.mark) !== source) continue
    // Gone from the notes: take Hatch's copy out, unless it was edited since
    if (now.text === null || skillHash(now.text) === markHash(now.mark)) out.push({ name, do: 'remove' })
  }
  return out
}
