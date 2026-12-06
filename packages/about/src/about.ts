import { STOPWORDS, tokenize } from '@hatch/search'
import { CAPABILITIES_MD } from './capabilities.gen.ts'

/** One area of Hatch, as `docs/capabilities.md` describes it */
export interface Area {
  title: string
  /** One line: what this area is */
  summary: string
  /** What people might call it, for search */
  words: string[]
  /** Guides in `docs/`, like `docs/ai.md` */
  guides: string[]
  /** What Hatch does here, and what it doesn't (those start with "No:") */
  lines: string[]
}

/** Words every question about Hatch has, which say nothing about which area it means */
const FILLER = new Set('hatch can could does did it its is there any way support supports possible able let lets use using get have has want need yes no'.split(' '))
/** Words of a question about Hatch as a whole ("what can Hatch do?"), answered with every area */
const GENERAL = new Set('features feature overview everything things stuff product app offer offers good main list'.split(' '))
/** At most this many areas answer one question */
const MAX_AREAS = 3
/** An area answers only when it scores at least this share of the best one */
const CLOSE = 0.45

const plain = (s: string) =>
  s
    .replace(/\*\*No\*\*:/g, 'No:')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim()

/** The areas in a capabilities page, in order. The text before the first `## ` is the page's own intro */
export function parseCapabilities(md: string): { intro: string; areas: Area[] } {
  const [head = '', ...parts] = md.split(/^## /m)
  const intro = plain(
    head
      .replace(/^# .*$/m, '')
      .split(/\n\s*\n/)
      .find((p) => p.trim()) ?? '',
  )
  const areas = parts.map((part): Area => {
    const [title = '', ...rest] = part.split('\n')
    const area: Area = { title: title.trim(), summary: '', words: [], guides: [], lines: [] }
    for (const raw of rest) {
      const line = raw.trim()
      if (!line) continue
      if (line.startsWith('Words:'))
        area.words = line
          .slice(6)
          .split(',')
          .map((w) => w.trim())
          .filter(Boolean)
      else if (line.startsWith('Guides:')) area.guides = [...line.matchAll(/\]\(([^)]+)\)/g)].map((m) => `docs/${m[1]}`)
      else if (line.startsWith('- ')) area.lines.push(plain(line.slice(2)))
      else if (!area.summary) area.summary = plain(line)
    }
    return area
  })
  return { intro, areas }
}

const PAGE = parseCapabilities(CAPABILITIES_MD)

/** Every area of Hatch, in the order the page lists them */
export const areas = (): readonly Area[] => PAGE.areas

/** A word cut to its stem, so "notes", "syncing" and "exported" meet "note", "sync" and "export" */
const stem = (w: string) => w.replace(/(ings?|ions?|ed|es|s)$/, '') || w

interface Indexed {
  area: Area
  /** Stems in the title and the Words line, which count most */
  names: Set<string>
  /** Stems in the summary and the lines */
  body: Set<string>
}

let indexed: Indexed[] | null = null
/** How many areas each stem appears in, for weighing rare words above common ones */
let spread = new Map<string, number>()
function index(): Indexed[] {
  if (indexed) return indexed
  const stems = (s: string) => new Set(tokenize(s).map((w) => stem(w)))
  indexed = PAGE.areas.map((area) => ({ area, names: stems(`${area.title} ${area.words.join(' ')}`), body: stems([area.summary, ...area.lines].join(' ')) }))
  spread = new Map()
  for (const i of indexed) for (const w of new Set([...i.names, ...i.body])) spread.set(w, (spread.get(w) ?? 0) + 1)
  return indexed
}

/** Whether a set holds a stem, or (for a stem of 5 letters or more) a longer word it starts ("encrypt" for "encryption") */
const holds = (set: Set<string>, w: string) => set.has(w) || (w.length >= 5 && [...set].some((x) => x.startsWith(w)))

const areaText = (a: Area) => [`## ${a.title}`, a.summary, ...a.lines.map((l) => `- ${l}`), a.guides.length ? `Guides: ${a.guides.join(', ')}` : ''].filter(Boolean).join('\n')

/** The areas that answer a question, best first. Empty when none does */
export function matchAreas(question: string): Area[] {
  const words = [...new Set(tokenize(question).filter((w) => !FILLER.has(w) && !STOPWORDS.has(w)))]
  if (!words.length) return []
  const all = index()
  const stems = words.map((w) => stem(w))
  const scored = all
    .map((i) => {
      let score = 0
      for (const w of stems) {
        // A word in every area says little: weigh by how few areas have it
        const rarity = Math.log(1 + all.length / (spread.get(w) ?? 1))
        if (holds(i.names, w)) score += 3 * rarity
        else if (holds(i.body, w)) score += rarity
      }
      return { area: i.area, score }
    })
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_AREAS)
  const best = scored[0]?.score ?? 0
  return scored.filter((h) => h.score >= best * CLOSE).map((h) => h.area)
}

const ANSWER_RULE = 'Lines that start with "No:" are things Hatch does not do. Anything not listed is something Hatch does not do today: say so plainly instead of guessing.'

/**
 * What Hatch can do, for an AI answering a person. With no question, every
 * area in one line each. With one, the areas that answer it in full, with
 * their guides, and a reminder that what isn't listed isn't there.
 */
export function aboutHatch(question?: string): string {
  const all = PAGE.areas.map((a) => `- ${a.title}: ${a.summary}`).join('\n')
  const q = question?.trim() ?? ''
  const meaningful = tokenize(q).some((w) => !FILLER.has(w) && !STOPWORDS.has(w) && !GENERAL.has(w))
  if (!meaningful) return `${PAGE.intro}\n\nAreas:\n${all}\n\nAsk with a question, like "can Hatch export to PDF?", for what each area does and doesn't do.`
  const found = matchAreas(q)
  if (!found.length) return `Nothing in Hatch's list of what it can do matches "${q}". Hatch most likely does not do this. Say so plainly, then mention the closest area if one fits.\n\nAreas:\n${all}`
  const others = PAGE.areas.filter((a) => !found.includes(a)).map((a) => a.title)
  return `${found.map((a) => areaText(a)).join('\n\n')}\n\n${ANSWER_RULE}\nOther areas: ${others.join(', ')}.`
}
