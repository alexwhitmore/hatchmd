import { similar, terms } from './corrections.ts'
import { addNote, cleanFact, NOTE_MAX } from './notes.ts'

/**
 * Rules files people already keep for their agents (CLAUDE.md, AGENTS.md,
 * Cursor rules), read into Agent notes: each tool reads only its own file, so
 * a rule in one of them never reaches the others. Only lines that say what to
 * do are taken, as plain facts. They land in the repo's note like any line
 * added by hand, and reach an agent once the person keeps them there.
 */

/** At the top of a repo. Cursor's own are every file in `.cursor/rules` */
export const RULE_FILES = ['CLAUDE.md', 'AGENTS.md', '.cursorrules']
export const CURSOR_RULES = '.cursor/rules'

/** From one repo at most: a note longer than this stops being read */
export const RULES_MAX = 40

export interface RepoRules {
  repo: string
  /** Where it was read, for the note and the list */
  folder: string
  files: { name: string; rules: string[] }[]
}

const DIRECTS = /\b(?:never|always|must|don'?t|do not|only|avoid|prefer|use|uses|run|keep|put|read|every|no|before|not|should|instead)\b/i
const STRONG = /\b(?:never|always|must|don'?t|do not|only|avoid|before)\b/i

/** Under a heading that turns its list around ("Don't use", "Out of scope"), an item on its own would say the opposite */
const TURNED = /\b(?:don'?ts?|do not|never|avoid|what not|not (?:to|in|allowed)|out of scope|anti-?patterns?|forbidden|bad)\b/i
const NEGATIVE = /\b(?:never|no|not|don'?t|avoid)\b/i
/** A line about where things are, not what to do */
const LAYOUT = /^`[^`]+`(?:,? (?:and )?`[^`]+`)*\s+(?:is|are|holds|reads|sends|builds|parses|has)\b/

/** Cut at the end of a sentence, so a rule is never half a rule. Null when even the first is too long */
function whole(text: string): string | null {
  if (text.length <= NOTE_MAX) return text
  const ends = [...text.matchAll(/[.!](?=\s)/g)].map((m) => m.index + 1).filter((i) => i <= NOTE_MAX)
  return ends.length ? text.slice(0, ends.at(-1)) : null
}

/** The rules in one file, in its order: list items that say what to do, without code, tables or headings */
export function rulesIn(text: string): string[] {
  const body = text.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '')
  const items: string[] = []
  const turnedItems = new Set<number>()
  let turned = false
  let fence = false
  let open = false
  for (const line of body.split('\n')) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      fence = !fence
      open = false
      continue
    }
    if (fence) continue
    const h = /^#{1,6}\s+(.+)$/.exec(line) ?? /^\*\*(.+)\*\*:?\s*$/.exec(line)
    if (h) turned = TURNED.test(h[1]!)
    const m = /^\s{0,3}(?:[-*+]|\d+[.)])\s+(?:\[[ x]\]\s+)?(.+)$/.exec(line)
    if (m) {
      items.push(m[1]!.replace(/^(?:❌|✅)\s*/u, ''))
      if (turned) turnedItems.add(items.length - 1)
      open = true
    } else if (open && /^\s+\S/.test(line) && !/^\s*(?:[-*+]|\d+[.)])\s/.test(line)) items[items.length - 1] += ` ${line.trim()}`
    else open = false
  }
  const out: string[] = []
  for (const [i, item] of items.entries()) {
    if (!DIRECTS.test(item) || LAYOUT.test(item) || /:\s*$/.test(item)) continue
    if (turnedItems.has(i) && !NEGATIVE.test(item)) continue
    // Code with a tag in it would lose the tag when cleaned, and the rule its point
    if (/`[^`]*<[^`]*`/.test(item)) continue
    const fact = cleanFact(whole(item.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()) ?? '')
    if (fact && !out.includes(fact)) out.push(fact)
  }
  return out
}

/** One repo's files without what is in its note already (or left out), the strongest rules first, each file in its own order */
export function newRules(files: { name: string; text: string }[], have: string[]): RepoRules['files'] {
  const seen = have.map(terms)
  const all = files.flatMap((f) =>
    rulesIn(f.text).flatMap((rule) => {
      const t = terms(rule)
      if (seen.some((s) => similar(s, t) >= 0.7)) return []
      seen.push(t)
      return [{ name: f.name, rule }]
    }),
  )
  const keep = new Set([...all.filter((r) => STRONG.test(r.rule)), ...all.filter((r) => !STRONG.test(r.rule))].slice(0, RULES_MAX))
  return files.flatMap((f) => {
    const rules = all.filter((r) => r.name === f.name && keep.has(r)).map((r) => r.rule)
    return rules.length ? [{ name: f.name, rules }] : []
  })
}

/** The repo's note with the rules added, under a heading per file */
export function addRuleFiles(note: string | null, r: RepoRules): string {
  // A folder's name can hold a new line, which would write front matter or a rule of its own
  if ([r.repo, r.folder, ...r.files.map((f) => f.name)].some((t) => /[\u0000-\u001f\u007f]/.test(t))) return note ?? ''
  let text = note
  for (const f of r.files) {
    const lines = f.rules.map((rule) => `- ${rule}`).join('\n')
    text = addNote(text, `\n## From ${f.name}\n\n${lines}`, r.repo, r.folder)
  }
  return text ?? ''
}
