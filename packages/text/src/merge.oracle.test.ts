/*
This oracle owns the three-way merge that sync uses when two devices changed
one note: `mergeText(base, ours, theirs)` returns both sides' edits in one
text, or null when they changed the same place. It owns
`src/merge.ts#mergeText`.

```ts
mergeText('b0\nb1\nb2', 'a0\nb0\nb1\nb2', 'b0\nb1\nt0') // → 'a0\nb0\nb1\nt0': both edits
mergeText('b0\nb1', 'a0\nb1', 't0\nb1') // → null: both changed b0
mergeText(base, base, theirs) // → theirs
```

A merge that guesses loses someone's writing without a word, and one that
gives up too often turns every sync into a conflict copy. The laws already
live as property tests in merge.laws.test.ts; this oracle states the two
that decide what a person sees, with a model that says exactly which lines
the merge must hold, so the gap check can tell which parts of the merge no
law looks at.

The laws. Every line is unique (base b0.., ours a0.., theirs t0..), and
each side keeps, deletes or replaces each base line and may insert lines
before it. When the two sides' changed stretches of base are at least one
unchanged line apart, the merge succeeds, and its result is exactly the
model's: base's lines that both kept, with each side's inserted and
replacing lines in place, in base's order (merge.laws.test.ts laws 2 to 4
and 7: "Edits far apart always merge", "Nothing lost", "Nothing invented",
"Order"). When one side deletes or replaces a base line the other side also
deleted or replaced differently, the merge gives up with null (law 6: "No
guessing"). Swapping ours and theirs gives the same answer (law 5).

How the oracle knows: the model walks base line by line and builds the
merge from each side's edit list, which it knows by construction, without
diffing anything.

Limits: only line edits of prose are generated: properties, code blocks and
word merges inside one line are covered by merge.laws.test.ts. Edits that
touch (no unchanged line between them) but don't overlap may merge or give
up: both are allowed.
*/

import { differs, oracleProperty, pass } from '@tanstack/oracles'
import fc from 'fast-check'
import { mergeText } from './merge.ts'

const N = 8
/** 0 keep, 1 delete, 2 replace, 3 insert before and keep */
type Side = number[]
type History = { n: number; ours: Side; theirs: Side }

const side = fc.array(
  fc.oneof({ weight: 6, arbitrary: fc.constant(0) }, { weight: 1, arbitrary: fc.constant(1) }, { weight: 1, arbitrary: fc.constant(2) }, { weight: 1, arbitrary: fc.constant(3) }),
  { minLength: N + 1, maxLength: N + 1 },
)
const arbitrary: fc.Arbitrary<History> = fc.record({ n: fc.nat({ max: N }), ours: side, theirs: side })

/** One side's text: entry i acts on base line i; the entry past the last line can only insert */
function text(n: number, edits: Side, tag: string): string[] {
  const out: string[] = []
  let fresh = 0
  for (let i = 0; i <= n; i++) {
    const e = edits[i]!
    if (e === 3) out.push(`${tag}${fresh++}`)
    if (i === n) break
    if (e === 0 || e === 3) out.push(`b${i}`)
    else if (e === 2) out.push(`${tag}${fresh++}`)
  }
  return out
}

/** The base lines a side changed, as stretches: an insert before line i touches the gap at i */
const changed = (n: number, edits: Side) => Array.from({ length: n + 1 }, (_, i) => (i === n ? edits[i] === 3 : edits[i] !== 0))

type Want = { kind: 'merged'; lines: string[] } | { kind: 'conflict' } | { kind: 'either' }

function model(h: History): Want {
  const { n } = h
  const ours = h.ours.map((e, i) => (i === n && e !== 3 ? 0 : e))
  const theirs = h.theirs.map((e, i) => (i === n && e !== 3 ? 0 : e))
  const a = changed(n, ours)
  const t = changed(n, theirs)
  // The same base line deleted or replaced on both sides: a conflict, unless both deleted it
  for (let i = 0; i < n; i++) {
    const both = (ours[i] === 1 || ours[i] === 2) && (theirs[i] === 1 || theirs[i] === 2)
    if (both && !(ours[i] === 1 && theirs[i] === 1)) return { kind: 'conflict' }
  }
  // Changed stretches that meet or sit side by side: the merge may go either way
  for (let i = 0; i <= n; i++) if ((a[i] && (t[i] || t[i - 1] || t[i + 1])) || (t[i] && (a[i - 1] || a[i + 1]))) return { kind: 'either' }
  const out: string[] = []
  const fresh = { a: 0, t: 0 }
  for (let i = 0; i <= n; i++) {
    for (const [tag, e] of [
      ['a', ours[i]],
      ['t', theirs[i]],
    ] as const)
      if (e === 3) out.push(`${tag}${fresh[tag]++}`)
    if (i === n) break
    const o = ours[i]
    const th = theirs[i]
    if (o === 2) out.push(`a${fresh.a++}`)
    else if (th === 2) out.push(`t${fresh.t++}`)
    else if (o !== 1 && th !== 1) out.push(`b${i}`)
  }
  return { kind: 'merged', lines: out }
}

const join = (lines: string[]) => lines.join('\n')
const run = (base: string, ours: string, theirs: string) => {
  try {
    const r = mergeText(base, ours, theirs)
    return r === null ? null : r === '' ? [] : r.split('\n')
  } catch (e) {
    return { threw: String(e) }
  }
}

function driver(h: History, observe: (checkpoint: string, value: unknown) => void) {
  const base = join(Array.from({ length: h.n }, (_, i) => `b${i}`))
  const ours = join(text(h.n, h.ours, 'a'))
  const theirs = join(text(h.n, h.theirs, 't'))
  observe('merge', run(base, ours, theirs))
  observe('swapped', run(base, theirs, ours))
}

const law = (statement: string, authority: string) => ({
  statement,
  authority,
  limits: 'Only line edits of prose are generated (properties, code blocks and word merges are in merge.laws.test.ts). Edits that touch without overlapping may merge or give up.',
})

const farApart: History = { n: 6, ours: [3, 0, 0, 0, 0, 0, 0, 0, 0], theirs: [0, 0, 0, 0, 0, 2, 0, 0, 0] }
const sameLine: History = { n: 3, ours: [2, 0, 0, 0, 0, 0, 0, 0, 0], theirs: [1, 0, 0, 0, 0, 0, 0, 0, 0] }

oracleProperty({
  id: 'merge-far-apart',
  law: law(
    "For every two line edits of a note whose changes are at least one unchanged line apart, mergeText returns base's kept lines with both sides' new lines in place, in base's order.",
    'merge.laws.test.ts law 7: "Edits far apart always merge", laws 2 to 4',
  ),
  owns: ['src/merge.ts#mergeText'],
  histories: { arbitrary, runs: 400, fixedSeeds: [20261210], fixed: [{ name: 'far apart', history: farApart }] },
  model,
  driver,
  check: (_h, seen, want) => {
    if (want.kind !== 'merged') return pass
    const got = seen.find((o) => o.checkpoint === 'merge')?.value
    return differs('merge', 'far apart', got, want.lines) ?? pass
  },
  calibrations: [{ name: 'a lost line', law: 'far apart', history: { fixed: 'far apart' }, corrupt: (trace) => trace.map((o) => (o.checkpoint === 'merge' ? { ...o, value: ['b0'] } : o)) }],
})

oracleProperty({
  id: 'merge-no-guessing',
  law: law(
    'For every two line edits where both sides deleted or replaced the same base line differently, mergeText returns null, and swapping the sides gives the same answer.',
    'merge.laws.test.ts law 6: "No guessing", law 5: symmetry',
  ),
  owns: ['src/merge.ts#mergeText'],
  histories: { arbitrary, runs: 400, fixedSeeds: [20261210], fixed: [{ name: 'same line', history: sameLine }] },
  model,
  driver,
  check: (_h, seen, want) => {
    const got = seen.find((o) => o.checkpoint === 'merge')?.value as string[] | null
    const swapped = seen.find((o) => o.checkpoint === 'swapped')?.value as string[] | null
    if (want.kind === 'conflict') {
      const v = differs('merge', 'no guessing', got, null)
      if (v) return v
    }
    // The lines are the same text whichever side is called ours, so the same set of lines comes back
    const flip = Array.isArray(swapped) ? [...swapped].sort() : swapped
    return differs('swapped', 'no guessing', flip, Array.isArray(got) ? [...got].sort() : got) ?? pass
  },
  calibrations: [{ name: 'a guess', law: 'no guessing', history: { fixed: 'same line' }, corrupt: (trace) => trace.map((o) => ({ ...o, value: ['a0', 'b1', 'b2'] })) }],
})
