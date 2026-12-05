/**
 * Agent rules live in one note in the vault, so they can be read, edited,
 * searched and kept in History like any note:
 *
 *   # Agent rules
 *
 *   ## Everywhere
 *   - Only run the affected tests.
 *
 *   ## In ~/dev/hatch
 *   - Use clock.now(), never Date.now(), in the server.
 *
 * Hatch copies them into each tool's personal instructions file
 * (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.grok/AGENTS.md`), between
 * markers, only when the person presses Update and sees the change. Those
 * files belong to the person, not to any repo, so nothing lands in a pull
 * request or reaches a teammate.
 */

export const RULES_NOTE = 'Agent rules.md'

export const START = '<!-- hatch:rules start: copied by Hatch from the note "Agent rules". Edit them there. -->'
export const END = '<!-- hatch:rules end -->'

export interface RuleSection {
  /** Undefined for "Everywhere", else the folder the rules apply in */
  folder?: string
  rules: string[]
}

const NEW_NOTE = `# Agent rules

Rules every coding agent on this computer follows: Claude Code, Codex and Grok. Hatch copies them into each tool's own instructions when you press Update agents in Sessions.

## Everywhere
`

export function readRules(note: string): RuleSection[] {
  const out: RuleSection[] = []
  let cur: RuleSection | null = null
  for (const line of note.split('\n')) {
    const h = /^##\s+(.+?)\s*$/.exec(line)
    if (h) {
      const name = h[1]!
      const folder = /^In\s+(.+)$/i.exec(name)?.[1]?.replace(/^`|`$/g, '')
      cur = /^everywhere$/i.test(name) ? { rules: [] } : folder ? { folder, rules: [] } : null
      if (cur) out.push(cur)
      continue
    }
    const item = /^\s*[-*]\s+(?:\[[ x]\]\s+)?(.+?)\s*$/.exec(line)
    if (cur && item) cur.rules.push(item[1]!)
  }
  return out.filter((s) => s.rules.length)
}

/** The note with one more rule in the right section, made when needed */
export function addRule(note: string | null, rule: string, folder?: string): string {
  let text = note ?? NEW_NOTE
  const heading = folder ? `## In ${folder}` : '## Everywhere'
  const lines = text.split('\n')
  const at = lines.findIndex((l) => l.trim().toLowerCase() === heading.toLowerCase())
  if (at < 0) {
    text = text.replace(/\s*$/, '\n')
    return `${text}\n${heading}\n\n- ${rule}\n`
  }
  // After the last item of that section
  let end = at + 1
  for (let i = at + 1; i < lines.length; i++) {
    if (/^#{1,2}\s/.test(lines[i]!)) break
    if (lines[i]!.trim()) end = i + 1
  }
  if (end === at + 1) lines.splice(end, 0, '', `- ${rule}`)
  else lines.splice(end, 0, `- ${rule}`)
  return lines.join('\n')
}

/** What goes between the markers */
export function renderBlock(sections: RuleSection[], home?: string): string {
  const out = [START, '## Rules from Hatch', '']
  const everywhere = sections.filter((s) => !s.folder).flatMap((s) => s.rules)
  for (const r of everywhere) out.push(`- ${r}`)
  for (const s of sections.filter((x) => x.folder)) {
    const f = s.folder!
    const folder = home && (f === home || f.startsWith(home + '/') || f.startsWith(home + '\\')) ? '~' + f.slice(home.length) : f
    out.push('', `### When working in ${folder}`, '')
    for (const r of s.rules) out.push(`- ${r}`)
  }
  out.push(END)
  return out.join('\n')
}

/** The file with the block put in, replaced, or (for an empty block) taken out */
export function withBlock(file: string, block: string | null): string {
  const s = file.indexOf(START.slice(0, 22))
  const e = file.indexOf(END)
  const has = s >= 0 && e > s
  if (has) {
    const before = file.slice(0, s).replace(/\n*$/, '')
    const after = file.slice(e + END.length).replace(/^\n*/, '')
    if (!block) return before + (before && after ? '\n\n' : '') + after
    return (before ? before + '\n\n' : '') + block + (after ? '\n\n' + after : '\n')
  }
  if (!block) return file
  return file.trim() ? file.replace(/\n*$/, '') + '\n\n' + block + '\n' : block + '\n'
}

/** Hatch's block in a file, or '' when it has none */
export function ruleBlock(file: string): string {
  const s = file.indexOf(START.slice(0, 22))
  const e = file.indexOf(END)
  return s >= 0 && e > s ? file.slice(s, e + END.length) + '\n' : ''
}

const strip = (s: string) =>
  s
    .replace(/<!--|-->/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Sections as they came over IPC, made safe to write: strings only, one line
 * each, a sane number, and nothing that could close Hatch's markers early
 * (in a rule or in a folder name).
 */
export function cleanSections(raw: unknown): RuleSection[] {
  return (Array.isArray(raw) ? raw : []).slice(0, 50).map((s) => {
    const r = (s ?? {}) as Record<string, unknown>
    const rules = (Array.isArray(r.rules) ? r.rules : [])
      .filter((x): x is string => typeof x === 'string')
      .map((x) => strip(x).slice(0, 500))
      .filter(Boolean)
      .slice(0, 100)
    const folder = typeof r.folder === 'string' ? strip(r.folder).slice(0, 300) : ''
    return { ...(folder ? { folder } : {}), rules }
  })
}
