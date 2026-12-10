/*
This oracle owns what happens to links when a note or a folder moves:
`moveWithLinks(vault, from, to)` moves the files and rewrites every link that
pointed at them. It owns `src/moves.ts#moveWithLinks` and the link fixing in
`src/vault.ts#Vault.planLinkFixes`.

```ts
await moveWithLinks(vault, 'P/Cabin.md', 'Q/Lake cabin.md')
// [[Cabin#Roof|the roof]] → [[Lake cabin#Roof|the roof]]
// [x](../P/Cabin.md)      → [x](../Q/Lake%20cabin.md), from a note one folder down
// `[[Cabin]]` in code     → left as it is
// a note that links to nothing that moved → not written at all
```

Renaming is where a notes app loses a person's work without a sound: one
link that now goes nowhere, or a file rewritten that had nothing to change.
What makes it hard: a link can be written as a name (`[[Cabin]]`), a path
(`[[P/Cabin]]`), a Markdown link relative to the note it is in
(`[x](../P/Cabin.md)`), URL-encoded or in angle brackets, with a heading,
block or alias after it. Two notes can share a name, and then a name alone
picks one of them. The note that holds the link can move too, which changes
what a relative link means. And a folder move moves many notes at once.

The laws. For every vault of notes in nested folders (names shared across
folders included), every set of links among them in each spelling above,
and every legal rename of a note or move of a folder: after
`moveWithLinks`, every link that found a note before finds the same note
where it is now, read the way the app reads links (`resolveLink`), with its
heading and alias as they were (moves.ts: "fix what would break: links in
other notes, in the notes that moved"). Every line that holds no link is
byte for byte the same, and so is every link inside code. A note that
didn't move and holds no link to anything that moved is never written
(AGENTS.md: "Never rewrite a file the user didn't change").

How the oracle knows: the model tracks notes by identity through the move,
so it knows which note each link meant without reading any link. The driver
moves the files in a vault on a memory file system, then reads every note
back and asks `resolveLink` where each link goes.

Limits: canvases, collections and other rewriters, a note's `.assets` and
pages folders, and moves onto a name that differs only in capitals are not
generated. Links whose target was ambiguous or missing before the move are
not generated (no promise covers where they should go).
*/

import { differs, oracleProperty, pass } from '@tanstack/oracles'
import fc from 'fast-check'
import { MemoryFileSystem } from './fs.ts'
import { moveWithLinks } from './moves.ts'
import { Vault } from './vault.ts'

const DIRS = ['', 'P', 'Q', 'P/S'] as const
/** Where moves can put a note or a folder; R and T start empty */
const DEST_DIRS = ['', 'P', 'Q', 'P/S', 'R', 'T/U'] as const
/** Names: A is in two folders, so a link by name alone means the one a name finds */
const NOTES = ['A.md', 'Cabin.md', 'P/A.md', 'P/Lake trip.md', 'P/S/Roof.md', 'Q/Plan.md', 'Q/B.md'] as const
const NEW_NAMES = ['Cabin 2', 'Lake cabin', 'Z', 'A', 'Notes (old)'] as const

type Spelling = 'name' | 'path' | 'path.md' | 'md-path' | 'md-relative' | 'md-encoded' | 'md-angle' | 'embed'
const SPELLINGS: Spelling[] = ['name', 'path', 'path.md', 'md-path', 'md-relative', 'md-encoded', 'md-angle', 'embed']
type Link = { note: number; spelling: number; heading: boolean; alias: boolean; code: boolean }
type Move = { kind: 'note'; note: number; dir: number; name: number } | { kind: 'folder'; from: number; to: number }
type History = { links: Link[][]; move: Move }

const dir = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
const base = (p: string) => p.slice(p.lastIndexOf('/') + 1)
const stem = (p: string) => base(p).replace(/\.md$/, '')
const join = (d: string, f: string) => (d ? `${d}/${f}` : f)
const moved = (p: string, from: string, to: string) => (p === from ? to : p.startsWith(`${from}/`) ? to + p.slice(from.length) : p)
function relative(fromDir: string, to: string): string {
  const a = fromDir ? fromDir.split('/') : []
  const b = to.split('/')
  let i = 0
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++
  return '../'.repeat(a.length - i) + b.slice(i).join('/')
}

interface Written {
  /** The line as written, with a marker so the check can find it after the move */
  line: string
  /** The note the link means, by its path before the move; null for a line in code */
  target: string | null
  /** The text after the target that must survive: heading, alias */
  tail: string
}
interface Plan {
  files: Record<string, string>
  /** For each note (by its path before), its lines in order */
  lines: Map<string, Written[]>
  from: string
  to: string
}

/** A link to `target` written from `source` in one spelling, or null when that spelling would be ambiguous */
function spell(target: string, source: string, spelling: Spelling, heading: boolean, alias: boolean): { text: string; tail: string } | null {
  const unique = NOTES.filter((n) => stem(n) === stem(target)).length === 1
  const anchor = heading ? '#Roof' : ''
  if (spelling === 'name' || spelling === 'embed') {
    if (!unique) return null
    const tail = `${anchor}${alias ? '|the roof' : ''}`
    return { text: `${spelling === 'embed' ? '!' : ''}[[${stem(target)}${tail}]]`, tail }
  }
  if (spelling === 'path' || spelling === 'path.md') {
    const t = spelling === 'path' ? target.replace(/\.md$/, '') : target
    const tail = `${anchor}${alias ? '|the roof' : ''}`
    return { text: `[[${t}${tail}]]`, tail }
  }
  const href = spelling === 'md-relative' ? relative(dir(source), target) : target
  // A relative link from the top folder is a plain path: only kept as relative when it goes somewhere else
  if (spelling === 'md-relative' && !dir(source)) return null
  // A path from the vault's top wins over one relative to the note: such a relative link means another note
  if (spelling === 'md-relative' && href !== target && NOTES.includes(href as (typeof NOTES)[number])) return null
  const tail = heading ? '#Roof' : ''
  // Inside angle brackets the heading goes inside too
  if (spelling === 'md-angle') return { text: `[link](<${href}${tail}>)`, tail }
  const dest = spelling === 'md-encoded' ? encodeURI(href) : href.replace(/ /g, '%20')
  return { text: `[link](${dest}${tail})`, tail }
}

function resolve(h: History): Plan | null {
  let from: string
  let to: string
  if (h.move.kind === 'note') {
    from = NOTES[h.move.note % NOTES.length]!
    to = join(DEST_DIRS[h.move.dir]!, `${NEW_NAMES[h.move.name]}.md`)
    if (NOTES.some((n) => n.toLowerCase() === to.toLowerCase())) return null
  } else {
    from = DIRS[1 + (h.move.from % 3)]!
    to = DEST_DIRS[h.move.to]!
    if (!to || to === from || to.startsWith(`${from}/`) || from.startsWith(`${to}/`) || NOTES.some((n) => n.startsWith(`${to}/`))) return null
  }
  const files: Record<string, string> = { 'P/pic.png': 'png' }
  const lines = new Map<string, Written[]>()
  NOTES.forEach((source, i) => {
    const mine: Written[] = [{ line: `# ${stem(source)}`, target: null, tail: '' }]
    for (const [k, l] of (h.links[i] ?? []).entries()) {
      const target = NOTES[l.note % NOTES.length]!
      const spelling = SPELLINGS[l.spelling]!
      if (spelling === 'embed' && target === source) continue
      const s = spell(target, source, spelling, l.heading, l.alias)
      if (!s) continue
      const marker = `L${k}:`
      if (l.code) mine.push({ line: `${marker} \`${s.text}\``, target: null, tail: '' })
      else mine.push({ line: `${marker} ${s.text}`, target, tail: s.tail })
    }
    mine.push({ line: 'The end, with [a site](https://example.com/P/A.md) and #tag.', target: null, tail: '' })
    lines.set(source, mine)
    files[source] = mine.map((w) => w.line).join('\n\n') + '\n'
  })
  return { files, lines, from, to }
}

type Want = Map<string, { now: string; untouched: boolean; lines: { marker: string | null; line: string | null; dest: string | null; tail: string }[] }>

/** Where each note is after the move, and for each line what must hold: its text, or where its link goes */
function model(plan: Plan): Want {
  const want: Want = new Map()
  for (const [source, lines] of plan.lines) {
    const now = moved(source, plan.from, plan.to)
    const touches = lines.some((w) => w.target !== null && moved(w.target, plan.from, plan.to) !== w.target)
    want.set(source, {
      now,
      // Untouched: it didn't move, and nothing it links to did
      untouched: now === source && !touches,
      lines: lines.map((w) =>
        w.target === null ? { marker: null, line: w.line, dest: null, tail: '' } : { marker: /^L\d+:/.exec(w.line)![0], line: null, dest: moved(w.target, plan.from, plan.to), tail: w.tail },
      ),
    })
  }
  return want
}

const LINK = /!?\[\[([^\]|#]*)((?:#[^\]|]*)?(?:\|[^\]]*)?)\]\]|\[[^\]]*\]\(<([^>#]*)([^>]*)>\)|\[[^\]]*\]\(([^)#\s]*)([^)\s]*)\)/

async function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void) {
  const fs = new MemoryFileSystem({ ...plan.files })
  const vault = await Vault.open(fs, 'Test')
  const writes = new Set<string>()
  const writeText = fs.writeText.bind(fs)
  fs.writeText = async (path: string, text: string) => {
    writes.add(path)
    return writeText(path, text)
  }
  try {
    await moveWithLinks(vault, plan.from, plan.to)
  } catch (e) {
    observe('threw', String(e))
    return
  }
  for (const source of plan.lines.keys()) {
    const now = moved(source, plan.from, plan.to)
    let text: string
    try {
      text = await vault.read(now)
    } catch {
      observe('note', { source, missing: true })
      continue
    }
    const lines = text.replace(/\n$/, '').split('\n\n')
    const read = lines.map((line) => {
      const m = LINK.exec(line)
      if (!/^L\d+: [^`]/.test(line) || !m) return { line, dest: null, tail: '' }
      const target = m[1] ?? m[3] ?? m[5] ?? ''
      const tail = m[2] ?? m[4] ?? m[6] ?? ''
      let decoded = target
      try {
        decoded = decodeURI(target)
      } catch {}
      return { line, marker: /^L\d+:/.exec(line)![0], dest: vault.resolveLink(decoded, now), tail }
    })
    observe('note', { source, written: writes.has(now) || writes.has(source), read })
  }
}

type Read = { line: string; marker?: string; dest: string | null; tail: string }
type Seen = { source: string; missing?: boolean; written?: boolean; read?: Read[] }

const link: fc.Arbitrary<Link> = fc.record({ note: fc.nat({ max: NOTES.length - 1 }), spelling: fc.nat({ max: SPELLINGS.length - 1 }), heading: fc.boolean(), alias: fc.boolean(), code: fc.boolean() })
const move: fc.Arbitrary<Move> = fc.oneof(
  fc.record({ kind: fc.constant('note' as const), note: fc.nat({ max: NOTES.length - 1 }), dir: fc.nat({ max: DEST_DIRS.length - 1 }), name: fc.nat({ max: NEW_NAMES.length - 1 }) }),
  fc.record({ kind: fc.constant('folder' as const), from: fc.nat({ max: 2 }), to: fc.nat({ max: DEST_DIRS.length - 1 }) }),
)
const arbitrary: fc.Arbitrary<History> = fc.record({ links: fc.array(fc.array(link, { maxLength: 5 }), { minLength: NOTES.length, maxLength: NOTES.length }), move })

/** Rename Cabin to a name with a space while P/Lake trip links to it by name, by path and relatively */
const renameCabin = (): History => ({
  links: NOTES.map((_, i) =>
    i === 3
      ? [
          { note: 1, spelling: 0, heading: true, alias: true, code: false },
          { note: 1, spelling: 5, heading: false, alias: false, code: false },
          { note: 1, spelling: 4, heading: true, alias: false, code: false },
          { note: 1, spelling: 0, heading: false, alias: false, code: true },
        ]
      : [],
  ),
  move: { kind: 'note', note: 1, dir: 4, name: 1 },
})

/** Move folder P, which holds notes that link out of it relatively and are linked to by path */
const movePFolder = (): History => ({
  links: NOTES.map((_, i) =>
    i === 2
      ? [
          { note: 5, spelling: 4, heading: false, alias: false, code: false },
          { note: 4, spelling: 1, heading: false, alias: false, code: false },
        ]
      : i === 5
        ? [
            { note: 2, spelling: 1, heading: false, alias: true, code: false },
            { note: 3, spelling: 6, heading: true, alias: false, code: false },
          ]
        : [],
  ),
  move: { kind: 'folder', from: 0, to: 5 },
})

const law = (statement: string, authority: string) => ({
  statement,
  authority,
  limits: "Canvases and other rewriters, a note's .assets and pages folders, case-only renames, and links that were ambiguous or broken before the move are not generated.",
})

const notes = (seen: readonly { checkpoint: string; value: unknown }[]) => new Map(seen.filter((o) => o.checkpoint === 'note').map((o) => [(o.value as Seen).source, o.value as Seen]))

const histories = {
  arbitrary,
  runs: 150,
  fixedSeeds: [20261210],
  states: ['a renamed note', 'a moved folder'],
  constructed: [
    { name: 'rename with every spelling', enters: ['a renamed note'], build: renameCabin },
    { name: 'folder move with relative links', enters: ['a moved folder'], build: movePFolder },
  ],
}

const reached = (plan: Plan) => [plan.from.endsWith('.md') ? 'a renamed note' : 'a moved folder']

oracleProperty({
  id: 'moves-links-follow',
  law: law(
    'For every legal rename or folder move, every link that found a note before finds the same note after moveWithLinks, with its heading and alias kept.',
    'moves.ts moveWithLinks: "fix what would break: links in other notes, in the notes that moved"',
  ),
  owns: ['src/moves.ts#moveWithLinks', 'src/vault.ts#Vault.planLinkFixes'],
  histories,
  resolve: (h) => resolve(h) ?? resolve({ ...h, move: { kind: 'note', note: 1, dir: 4, name: 1 } })!,
  model,
  reached,
  driver,
  check: (_plan, seen, want) => {
    const threw = seen.find((o) => o.checkpoint === 'threw')
    if (threw) return differs('threw', 'links follow', threw.value, 'no throw') ?? pass
    const got = notes(seen)
    for (const [source, w] of want) {
      const g = got.get(source)
      if (!g || g.missing) return differs(`note ${source}`, 'links follow', 'missing', w.now) ?? pass
      for (const line of w.lines) {
        if (line.marker === null) continue
        const r = g.read!.find((x) => x.marker === line.marker)
        const v = differs(`${source} ${line.marker}`, 'links follow', r ? { dest: r.dest, tail: r.tail } : null, { dest: line.dest, tail: line.tail })
        if (v) return v
      }
    }
    return pass
  },
  calibrations: [
    {
      name: 'a link left pointing at the old name',
      law: 'links follow',
      history: { constructed: 'rename with every spelling' },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === 'note' && (o.value as Seen).source === 'P/Lake trip.md'
            ? { ...o, value: { ...(o.value as Seen), read: (o.value as Seen).read!.map((r) => (r.marker ? { ...r, dest: null } : r)) } }
            : o,
        ),
    },
  ],
})

oracleProperty({
  id: 'moves-rest-untouched',
  law: law(
    "For every legal rename or folder move, every line without a link, and every link in code, is byte for byte the same after moveWithLinks, and a note that didn't move and links to nothing that moved is never written.",
    'AGENTS.md: "Never rewrite a file the user didn\'t change"',
  ),
  owns: ['src/moves.ts#moveWithLinks', 'src/vault.ts#Vault.planLinkFixes'],
  histories,
  resolve: (h) => resolve(h) ?? resolve({ ...h, move: { kind: 'note', note: 1, dir: 4, name: 1 } })!,
  model,
  reached,
  driver,
  check: (_plan, seen, want) => {
    const threw = seen.find((o) => o.checkpoint === 'threw')
    if (threw) return differs('threw', 'rest untouched', threw.value, 'no throw') ?? pass
    const got = notes(seen)
    for (const [source, w] of want) {
      const g = got.get(source)
      if (!g || g.missing) return differs(`note ${source}`, 'rest untouched', 'missing', w.now) ?? pass
      if (w.untouched && g.written) return differs(`${source} written`, 'rest untouched', true, false) ?? pass
      const plain = w.lines.filter((l) => l.marker === null).map((l) => l.line)
      const kept = g.read!.filter((r) => !r.marker).map((r) => r.line)
      const v = differs(`${source} lines`, 'rest untouched', kept, plain)
      if (v) return v
    }
    return pass
  },
  calibrations: [
    {
      name: 'a code span rewritten',
      law: 'rest untouched',
      history: { constructed: 'rename with every spelling' },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === 'note' && (o.value as Seen).source === 'P/Lake trip.md'
            ? { ...o, value: { ...(o.value as Seen), read: (o.value as Seen).read!.map((r) => (r.line.includes('`') ? { ...r, line: r.line.replace('Cabin', 'Lake cabin') } : r)) } }
            : o,
        ),
    },
  ],
})
