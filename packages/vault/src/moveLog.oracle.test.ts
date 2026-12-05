/*
This oracle owns the move log's promise that an old path still finds its
note: `followMoves(records, path, exists)` returns where the note that last
had `path` is now. It owns `src/moveLog.ts#followMoves`.

```ts
followMoves(log, 'Projects/Cabin.md', exists) // → where the newest note named Projects/Cabin.md is now
followMoves(log, 'projects/cabin', exists) // → the same note, read the way an address writes it
followMoves(log, 'Never/Moved.md', exists) // → null when no note ever had that path
```

Rename `Projects/Cabin.md` to `Old cabin.md`, rename `Lake.md` to
`Cabin.md`, then move `Projects` to `Archive`. Which note should an old link
to `Projects/Cabin.md` open? The newest one, `Archive/Cabin.md`, even though
the move that took it away was a folder move and the older one was a move of
the file itself.

Three things make this hard. The log holds only moves: a note's identity is
never written down, so the newest holder of a path has to be worked out
from the order of the moves. A folder move moves every path under it at
once, so one record can be the newest move of many paths. And a folder that
moves in after a note left takes nothing to that path, so not every folder
move of a path carried a note.

For every legal sequence of renames and folder moves in a vault, and every
path that some note had and none has now, `followMoves` with `exists` set to
the vault's notes returns the current path of the newest note that had it
(moveLog.ts: "a name used twice means the latest note that had it", and
"Where `path` is now, following every move made after it was last moved
away from"). For the same sequences, the path written as an address, in
lower case, dashes for spaces and no `.md` (moveLog.ts: "as an address
writes it"), leads to the same note: the result names it under address
rules, since parts that didn't move keep the address's spelling. For every
path that no move ever left, it returns null ("Null when no move applies").

The model never reads the log. It tracks notes by identity through the same
moves, records which note last held each path, and reads off where that
note is now. The histories start from a vault where every name in every
folder holds a note, plus two empty folders, so a path that no logged move
reached really did hold a note before the log began, which is what
`followMoves` must assume. Renames pick a free path; folder moves pick a
free destination. The driver records `followMoves`'s answer for every
vacated path in exact and address spelling, and for paths never used. For
an address, `exists` finds a note the way addresses compare, as the router's does.

Limits: notes made or deleted after the log began are not generated (the
log doesn't record them, so `followMoves` can't know of them). Names that
differ only in case are not generated: addresses compare in any case, so
two such notes are one path to an address. Calls without `exists`, which
return the first chain even when it ends nowhere, are not checked here.
*/

import { differs, oracleProperty, pass } from '@tanstack/oracles'
import fc from 'fast-check'
import { followMoves, type MoveRecord } from './moveLog.ts'

const FOLDERS = ['P', 'Q', 'P/S', 'R', 'T'] as const
/** Every one of these holds every name at the start. R and T start empty */
const FULL = ['', 'P', 'Q', 'P/S'] as const
const NAMES = ['A', 'B', 'Big cabin', 'D'] as const
/** Where a rename can put a note */
const DIRS = [...FULL, 'R', 'T'] as const

type Action = { kind: 'rename'; note: number; dir: number; name: number } | { kind: 'folder'; from: number; to: number }
type History = { actions: Action[] }
interface Plan {
  start: string[]
  moves: [from: string, to: string][]
  /** The notes' paths at the end: what `exists` answers */
  now: string[]
  /** Every path a note had and none has now */
  vacated: string[]
  /** Paths no note ever had */
  unused: string[]
}

const file = (dir: string, name: string) => (dir ? `${dir}/${name}.md` : `${name}.md`)
const inside = (path: string, folder: string) => path.startsWith(`${folder}/`)
const moved = (path: string, from: string, to: string) => (path === from ? to : inside(path, from) ? to + path.slice(from.length) : null)

/** The legal moves a history asks for: a rename to a free path, or a folder that holds notes to a free place */
function resolve(h: History): Plan {
  const start = FULL.flatMap((d) => NAMES.map((n) => file(d, n)))
  const here = new Set(start)
  const ever = new Set(start)
  const moves: [string, string][] = []
  for (const a of h.actions) {
    let from: string
    let to: string
    if (a.kind === 'rename') {
      from = [...here].sort()[a.note % here.size]!
      to = file(DIRS[a.dir]!, NAMES[a.name]!)
      if (here.has(to)) continue
    } else {
      from = FOLDERS[a.from]!
      to = FOLDERS[a.to]!
      if (from === to || inside(to, from) || inside(from, to) || ![...here].some((p) => inside(p, from)) || [...here].some((p) => inside(p, to))) continue
    }
    for (const p of [...here]) {
      const next = moved(p, from, to)
      if (next === null) continue
      here.delete(p)
      here.add(next)
      ever.add(next)
    }
    moves.push([from, to])
  }
  const unused = ['', ...DIRS.flatMap((d) => [file(d, 'Never'), file(d, 'Big cabin 2')])]
  return { start, moves, now: [...here].sort(), vacated: [...ever].filter((p) => !here.has(p)).sort(), unused }
}

/** For each vacated path, where the note that had it last is now. Notes by identity: it never reads the log */
function model(plan: Plan): Map<string, string> {
  const at = plan.start.slice()
  const last = new Map(plan.start.map((p, id) => [p, id]))
  for (const [from, to] of plan.moves) {
    at.forEach((p, id) => {
      const next = moved(p, from, to)
      if (next === null) return
      at[id] = next
      last.set(next, id)
    })
  }
  return new Map(plan.vacated.map((p) => [p, at[last.get(p)!]!]))
}

/** How an address writes a path, and how addresses compare one */
const address = (p: string) => p.replace(/\.md$/, '').toLowerCase().replaceAll(' ', '-')

/** The log as the app writes it, one second apart, and `followMoves` asked about every path */
function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void) {
  const records: MoveRecord[] = plan.moves.map(([from, to], i) => ({ at: new Date(Date.UTC(2026, 11, 3, 0, 0, i)).toISOString(), from, to }))
  const now = new Set(plan.now)
  const exists = (p: string) => now.has(p)
  // An address finds a note the way addresses compare, as the app's router asks
  const addresses = new Set(plan.now.map(address))
  const found = (p: string) => addresses.has(address(p))
  // A throw is an answer too, and never the right one
  const ask = (path: string, has: (p: string) => boolean) => {
    try {
      return followMoves(records, path, has)
    } catch (e) {
      return { threw: String(e) }
    }
  }
  for (const path of plan.vacated) {
    observe('exact', { path, got: ask(path, exists) })
    observe('address', { path, got: ask(address(path), found) })
  }
  for (const path of plan.unused) observe('unused', { path, got: ask(path, exists) })
}

type Seen = { checkpoint: string; value: unknown }
const answers = (seen: readonly Seen[], checkpoint: string) =>
  new Map(seen.filter((o) => o.checkpoint === checkpoint).map((o) => [(o.value as { path: string }).path, (o.value as { got: unknown }).got]))

const action: fc.Arbitrary<Action> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ kind: fc.constant('rename' as const), note: fc.nat({ max: 40 }), dir: fc.nat({ max: DIRS.length - 1 }), name: fc.nat({ max: NAMES.length - 1 }) }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('folder' as const), from: fc.nat({ max: FOLDERS.length - 1 }), to: fc.nat({ max: FOLDERS.length - 1 }) }) },
)
const arbitrary: fc.Arbitrary<History> = fc.record({ actions: fc.array(action, { maxLength: 10 }) })

/** Rename P/A away, rename another note to P/A, then move P: the newest P/A leaves with the folder */
const renamedThenFolder = (): History => ({
  actions: [
    { kind: 'rename', note: 4, dir: 4, name: 0 }, // P/A.md → R/A.md (P/A.md is the fifth path in sorted order)
    { kind: 'rename', note: 0, dir: 1, name: 0 }, // A.md → P/A.md
    { kind: 'folder', from: 0, to: 4 }, // P → T
  ],
})

/** Rename P/A away, move P (which still holds other notes), then rename a note to where P/A would have gone with it */
const folderAfterItLeft = (): History => ({
  actions: [
    { kind: 'rename', note: 4, dir: 4, name: 0 }, // P/A.md → R/A.md
    { kind: 'folder', from: 0, to: 4 }, // P → T, without P/A
    { kind: 'rename', note: 0, dir: 5, name: 0 }, // A.md → T/A.md
  ],
})

/** A folder moves in carrying a note to a path that a rename had emptied, then moves on: it took that note along */
const folderBroughtItIn = (): History => ({
  actions: [
    { kind: 'rename', note: 4, dir: 4, name: 0 }, // P/A.md → R/A.md
    { kind: 'rename', note: 15, dir: 1, name: 0 }, // R/A.md → P/A.md, so R/A was emptied by a rename
    { kind: 'folder', from: 1, to: 3 }, // Q → R brings Q/A to R/A
    { kind: 'folder', from: 3, to: 4 }, // R → T takes it on to T/A
  ],
})

/** The first move a path ever had was a folder move, and a later folder move of it came after its note had gone */
const firstMoveByFolder = (): History => ({
  actions: [
    { kind: 'folder', from: 0, to: 4 }, // P → T takes P/A to T/A
    { kind: 'rename', note: 0, dir: 1, name: 1 }, // A.md → P/B.md, so P is back without P/A
    { kind: 'folder', from: 0, to: 3 }, // P → R, which held no P/A
    { kind: 'rename', note: 0, dir: 4, name: 0 }, // B.md → R/A.md, where that chain would end
  ],
})

const histories = {
  arbitrary,
  runs: 200,
  fixedSeeds: [20261203],
  states: ['folder move after a rename in', 'folder move after the note left', 'folder move after a folder brought it in', 'a folder left twice'],
  constructed: [
    { name: 'folder move after a rename in', enters: ['folder move after a rename in'], build: (): History => renamedThenFolder() },
    { name: 'folder move after the note left', enters: ['folder move after the note left'], build: (): History => folderAfterItLeft() },
    { name: 'folder brought a note in', enters: ['folder move after a folder brought it in'], build: (): History => folderBroughtItIn() },
    { name: 'first move by folder', enters: ['a folder left twice'], build: (): History => firstMoveByFolder() },
  ],
}

/** What came before each folder move: a rename into it or out of it, a folder moved in at its place, or an earlier move of the same folder */
function reached(plan: Plan): string[] {
  const out = new Set<string>()
  plan.moves.forEach(([from], i) => {
    if (!(FOLDERS as readonly string[]).includes(from)) return
    for (let j = i - 1; j >= 0; j--) {
      const [f, t] = plan.moves[j]!
      if (inside(t, from) && !(FOLDERS as readonly string[]).includes(t)) out.add('folder move after a rename in')
      if (inside(f, from) && !(FOLDERS as readonly string[]).includes(f)) out.add('folder move after the note left')
      if (t === from) out.add('folder move after a folder brought it in')
      if (f === from) out.add('a folder left twice')
    }
  })
  return [...out]
}

const law = (statement: string, authority: string) => ({
  statement,
  authority,
  limits: 'Notes made or deleted after the log began, names that differ only in case, and calls without `exists` are not generated.',
})

oracleProperty({
  id: 'move-log-newest-note',
  law: law(
    'For every legal sequence of renames and folder moves, and every path some note had and none has now, followMoves with exists returns where the newest note that had it is now.',
    'moveLog.ts followMoves: "a name used twice means the latest note that had it"; "Where `path` is now"',
  ),
  owns: ['src/moveLog.ts#followMoves'],
  // The shortcuts in matching parts are owed: losing one does more work for the same answers
  work: { ratio: 1.01 },
  histories,
  resolve,
  model: (plan) => model(plan),
  reached: (plan) => reached(plan),
  driver,
  check: (plan, seen, want) => {
    const got = answers(seen, 'exact')
    for (const [path, where] of want) {
      const verdict = differs(`exact ${path}`, 'newest note', got.get(path) ?? null, where)
      if (verdict) return verdict
    }
    return pass
  },
  calibrations: [
    {
      name: 'the older note instead of the newest',
      law: 'newest note',
      history: { constructed: 'folder move after a rename in' },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === 'exact' ? { ...o, value: { ...(o.value as object), got: 'Somewhere else.md' } } : o)),
    },
  ],
})

oracleProperty({
  id: 'move-log-address-spelling',
  law: law(
    'For every legal sequence of renames and folder moves, and every vacated path, the path written as an address (any case, dashes for spaces, no .md) leads to the same note as the exact path, compared the way addresses compare.',
    'moveLog.ts followMoves: "`path` may be exact (`Projects/Cabin.md`) or as an address writes it (`projects/cabin`): parts it didn\'t move keep its spelling"',
  ),
  owns: ['src/moveLog.ts#followMoves'],
  // The shortcuts in matching parts are owed: losing one does more work for the same answers
  work: { ratio: 1.01 },
  histories,
  resolve,
  model: (plan) => model(plan),
  reached: (plan) => reached(plan),
  driver,
  check: (plan, seen, want) => {
    const got = answers(seen, 'address')
    for (const [path, where] of want) {
      const g = got.get(path) ?? null
      const verdict = differs(`address ${path}`, 'address spelling', typeof g === 'string' ? address(g) : g, address(where))
      if (verdict) return verdict
    }
    return pass
  },
  calibrations: [
    {
      name: 'an address that finds nothing',
      law: 'address spelling',
      history: { constructed: 'folder move after a rename in' },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === 'address' ? { ...o, value: { ...(o.value as object), got: null } } : o)),
    },
  ],
})

oracleProperty({
  id: 'move-log-unused-paths',
  law: law('For every legal sequence of renames and folder moves, and every path no note ever had, followMoves returns null.', 'moveLog.ts followMoves: "Null when no move applies"'),
  owns: ['src/moveLog.ts#followMoves'],
  // The shortcuts in matching parts are owed: losing one does more work for the same answers
  work: { ratio: 1.01 },
  histories,
  resolve,
  model: (plan) => plan.unused.map((path) => [path, null] as const),
  reached: (plan) => reached(plan),
  driver,
  check: (plan, seen, want) => {
    const got = answers(seen, 'unused')
    for (const [path, where] of want) {
      const verdict = differs(`unused ${path}`, 'unused path', got.get(path) ?? null, where)
      if (verdict) return verdict
    }
    return pass
  },
  calibrations: [
    {
      name: 'an unused path that leads somewhere',
      law: 'unused path',
      history: { constructed: 'folder move after a rename in' },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === 'unused' ? { ...o, value: { ...(o.value as object), got: 'A.md' } } : o)),
    },
  ],
})
