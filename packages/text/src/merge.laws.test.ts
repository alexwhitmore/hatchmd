/*
The laws `mergeText` keeps, checked over random edits (fast-check) instead of
hand-picked examples. Written the way Lean states a theorem: the claim first,
then the check. A failing run prints the smallest base, ours and theirs that
break a law.

Every line here is unique (base lines b0, b1..., lines ours adds a0, a1...,
theirs t0, t1...), so "which lines are in the result" says exactly whose edit
survived. The same edit made on both sides is law 1's last case.

1. Identity: nothing changed on one side gives the other side back exactly.
2. Nothing invented: every line of a merge is a line of base, ours or theirs.
3. Nothing lost: a merge keeps every line either side added, drops every line
   either side deleted, and keeps every line both left alone.
4. Order: lines both sides kept stay in base's order.
5. Symmetry: swapping ours and theirs merges or gives up the same way, with the
   same lines.
6. No guessing: when one side deletes or changes a line the other changed,
   the merge gives up (null) rather than pick one.
7. Edits far apart always merge.
*/
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { mergeText } from './merge.ts'

type Edit = { kind: 'keep' } | { kind: 'delete' } | { kind: 'replace' } | { kind: 'insert' }

/** One side's edit of base: what it does to each line, and lines it adds before each */
const sideEdits = (n: number) =>
  fc.array(
    fc.oneof(
      { weight: 6, arbitrary: fc.constant<Edit>({ kind: 'keep' }) },
      { weight: 1, arbitrary: fc.constant<Edit>({ kind: 'delete' }) },
      { weight: 1, arbitrary: fc.constant<Edit>({ kind: 'replace' }) },
      { weight: 1, arbitrary: fc.constant<Edit>({ kind: 'insert' }) },
    ),
    { minLength: n + 1, maxLength: n + 1 },
  )

/** Applies edits: entry i acts on base line i, the last entry may only insert at the end */
function apply(base: string[], edits: Edit[], tag: string): string[] {
  const out: string[] = []
  let fresh = 0
  edits.forEach((e, i) => {
    const line = base[i]
    if (e.kind === 'insert') out.push(`${tag}${fresh++}`)
    if (line === undefined) return
    if (e.kind === 'keep' || e.kind === 'insert') out.push(line)
    else if (e.kind === 'replace') out.push(`${tag}${fresh++}`)
  })
  return out
}

const scenario = fc
  .integer({ min: 0, max: 12 })
  .chain((n) => fc.record({ n: fc.constant(n), a: sideEdits(n), t: sideEdits(n) }))
  .map(({ n, a, t }) => {
    const base = Array.from({ length: n }, (_, i) => `b${i}`)
    return { base, ours: apply(base, a, 'a'), theirs: apply(base, t, 't') }
  })

const lines = (s: string) => (s === '' ? [] : s.split('\n'))
const text = (l: string[]) => l.join('\n')
const RUNS = Number(process.env.HATCH_FUZZ_RUNS ?? 2000)
/** The longest note the exhaustive check walks. The mutation check (scripts/mutation.mjs) uses 2: sixteen times fewer cases */
const SMALL = Number(process.env.HATCH_EXHAUSTIVE_LINES ?? 3)

/** Checks laws 2 to 5 for one merge. True when it merged (rather than gave up) */
function checkLaws(base: string[], ours: string[], theirs: string[]): boolean {
  const merged = mergeText(text(base), text(ours), text(theirs))
  const swapped = mergeText(text(base), text(theirs), text(ours))
  // 5. Symmetry: both give up or both merge, to the same lines
  expect(swapped === null).toBe(merged === null)
  if (merged === null || swapped === null) return false
  const m = lines(merged)
  expect([...m].sort()).toEqual([...lines(swapped)].sort())
  const inputs = new Set([...base, ...ours, ...theirs])
  // 2. Nothing invented, and nothing twice
  for (const l of m) expect(inputs.has(l), `invented ${l}`).toBe(true)
  expect(new Set(m).size).toBe(m.length)
  // 3. Nothing lost
  const want = new Set([...ours.filter((l) => !base.includes(l)), ...theirs.filter((l) => !base.includes(l)), ...base.filter((l) => ours.includes(l) && theirs.includes(l))])
  expect(new Set(m)).toEqual(want)
  // 4. Order: base lines in the merge appear in base's order
  const kept = m.filter((l) => l.startsWith('b')).map((l) => Number(l.slice(1)))
  expect(kept).toEqual([...kept].sort((x, y) => x - y))
  // Each side's own lines keep that side's order
  for (const side of [ours, theirs]) {
    const order = m.filter((l) => side.includes(l))
    expect(order).toEqual(side.filter((l) => m.includes(l)))
  }
  return true
}

describe('mergeText laws', () => {
  it('1. identity: an unchanged side gives back the other side', () => {
    fc.assert(
      fc.property(scenario, ({ base, ours }) => {
        expect(mergeText(text(base), text(ours), text(base))).toBe(text(ours))
        expect(mergeText(text(base), text(base), text(ours))).toBe(text(ours))
        expect(mergeText(text(base), text(ours), text(ours))).toBe(text(ours))
      }),
      { numRuns: RUNS },
    )
  })

  it('2-5. a merge invents nothing, loses nothing, keeps order and is symmetric', () => {
    let merges = 0
    fc.assert(
      fc.property(scenario, ({ base, ours, theirs }) => {
        if (checkLaws(base, ours, theirs)) merges++
      }),
      { numRuns: RUNS },
    )
    // A law that only ever meets conflicts proves nothing
    expect(merges).toBeGreaterThan(RUNS / 4)
  })

  it('2-5 hold for every edit of every note up to three lines, not just random ones', () => {
    // Like Lean's `decide`: a small enough world can be checked case by case, which is a proof for that world
    const kinds: Edit[] = [{ kind: 'keep' }, { kind: 'delete' }, { kind: 'replace' }, { kind: 'insert' }]
    const all = (n: number): Edit[][] => (n === 0 ? [[]] : all(n - 1).flatMap((rest) => kinds.map((k) => [k, ...rest])))
    let cases = 0
    for (let n = 0; n <= SMALL; n++) {
      const base = Array.from({ length: n }, (_, i) => `b${i}`)
      const sides = all(n + 1).map((e) => apply(base, e, 'x'))
      for (const a of sides)
        for (const t of sides) {
          checkLaws(
            base,
            a.map((l) => l.replace('x', 'a')),
            t.map((l) => l.replace('x', 't')),
          )
          cases++
        }
    }
    expect(cases).toBe([4 ** 2, 16 ** 2, 64 ** 2, 256 ** 2].slice(0, SMALL + 1).reduce((a, b) => a + b))
  })

  it('6. no guessing: a line deleted or changed on one side and changed on the other is a conflict', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 10 }), fc.nat(), fc.boolean(), (n, pick, del) => {
        const base = Array.from({ length: n }, (_, i) => `b${i}`)
        const at = pick % n
        const ours = base.map((l, i) => (i === at ? 'a0' : l))
        const theirs = del ? base.filter((_, i) => i !== at) : base.map((l, i) => (i === at ? 't0' : l))
        expect(mergeText(text(base), text(ours), text(theirs))).toBeNull()
      }),
      { numRuns: RUNS },
    )
  })

  it('7. edits at least one unchanged line apart always merge', () => {
    fc.assert(
      fc.property(fc.integer({ min: 3, max: 20 }), fc.nat(), fc.nat(), (n, p, q) => {
        const base = Array.from({ length: n }, (_, i) => `b${i}`)
        const i = p % n
        const j = q % n
        fc.pre(Math.abs(i - j) >= 2)
        const ours = base.map((l, k) => (k === i ? 'a0' : l))
        const theirs = base.map((l, k) => (k === j ? 't0' : l))
        expect(mergeText(text(base), text(ours), text(theirs))).toBe(text(base.map((l, k) => (k === i ? 'a0' : k === j ? 't0' : l))))
      }),
      { numRuns: RUNS },
    )
  })
})

describe('mergeText laws for words in one line of prose', () => {
  const line = fc
    .integer({ min: 1, max: 12 })
    .chain((n) => fc.record({ n: fc.constant(n), a: sideEdits(n), t: sideEdits(n) }))
    .map(({ n, a, t }) => {
      const base = Array.from({ length: n }, (_, i) => `b${i}`)
      return { base, ours: apply(base, a, 'a'), theirs: apply(base, t, 't') }
    })
  const words = (s: string) => s.split(' ').filter(Boolean)

  it('a word merge invents nothing, loses nothing, keeps order and is symmetric', () => {
    let merges = 0
    fc.assert(
      fc.property(line, fc.constantFrom('', 'Intro\n\n', '- '), ({ base, ours, theirs }, before) => {
        const w = (l: string[]) => before + l.join(' ')
        const merged = mergeText(w(base), w(ours), w(theirs))
        const swapped = mergeText(w(base), w(theirs), w(ours))
        expect(swapped === null).toBe(merged === null)
        if (merged === null || swapped === null) return
        merges++
        expect(merged.startsWith(before)).toBe(true)
        const m = words(merged.slice(before.length).replace(/^- /, ''))
        expect([...m].sort()).toEqual([...words(swapped.slice(before.length).replace(/^- /, ''))].sort())
        const want = new Set([...ours.filter((l) => !base.includes(l)), ...theirs.filter((l) => !base.includes(l)), ...base.filter((l) => ours.includes(l) && theirs.includes(l))])
        expect(new Set(m)).toEqual(want)
        expect(new Set(m).size).toBe(m.length)
        for (const side of [base, ours, theirs]) expect(m.filter((l) => side.includes(l))).toEqual(side.filter((l) => m.includes(l)))
      }),
      { numRuns: RUNS },
    )
    expect(merges).toBeGreaterThan(RUNS / 10)
  })
})

describe('mergeText laws for properties and code blocks', () => {
  /** A unit of a note: a property, a fenced code block (several lines) or a line of text */
  type Unit = { key: number; value: string } | { code: string[] } | { line: string }
  const show = (props: Unit[], body: Unit[]) => {
    const p = props.map((u) => ('key' in u ? `k${u.key}: ${u.value}` : ''))
    const b = body.flatMap((u) => ('code' in u ? ['```', ...u.code, '```'] : 'line' in u ? [u.line] : []))
    return [...(props.length ? ['---', ...p, '---'] : []), ...b].join('\n')
  }
  type Change = 'keep' | 'delete' | 'change' | 'insert'
  const change = fc.oneof({ weight: 5, arbitrary: fc.constant<Change>('keep') }, fc.constant<Change>('delete'), fc.constant<Change>('change'), fc.constant<Change>('insert'))

  function edit(units: Unit[], changes: Change[], tag: string, props: boolean): Unit[] {
    const out: Unit[] = []
    let fresh = 0
    const made = (): Unit =>
      props ? { key: 100 + fresh++ + (tag === 'a' ? 0 : 50), value: `${tag}${fresh}` } : fresh % 2 ? { code: [`${tag}${fresh++}`, `${tag}${fresh++}`] } : { line: `${tag}${fresh++}` }
    changes.forEach((c, i) => {
      const u = units[i]
      if (c === 'insert') out.push(made())
      if (!u) return
      if (c === 'keep' || c === 'insert') out.push(u)
      else if (c === 'change') {
        if ('key' in u) out.push({ key: u.key, value: `${tag}${fresh++}` })
        // Each side changes a different line of a block, so a merge that split blocks would mix them
        else if ('code' in u) out.push({ code: u.code.map((l, k) => (k === (tag === 'a' ? 0 : 2) ? `${tag}${fresh++}` : l)) })
        else out.push({ line: `${tag}${fresh++}` })
      }
    })
    return out
  }

  const note = fc
    .record({ p: fc.integer({ min: 1, max: 5 }), n: fc.integer({ min: 0, max: 6 }) })
    .chain(({ p, n }) =>
      fc.record({
        props: fc.constant(Array.from({ length: p }, (_, i): Unit => ({ key: i, value: `v${i}` }))),
        body: fc.constant(Array.from({ length: n }, (_, i): Unit => (i % 2 ? { code: [`c${i}x`, `c${i}y`, `c${i}z`] } : { line: `b${i}` }))),
        pa: fc.array(change, { minLength: p + 1, maxLength: p + 1 }),
        pt: fc.array(change, { minLength: p + 1, maxLength: p + 1 }),
        ba: fc.array(change, { minLength: n + 1, maxLength: n + 1 }),
        bt: fc.array(change, { minLength: n + 1, maxLength: n + 1 }),
      }),
    )
    .map(({ props, body, pa, pt, ba, bt }) => ({
      base: show(props, body),
      ours: show(edit(props, pa, 'a', true), edit(body, ba, 'a', false)),
      theirs: show(edit(props, pt, 't', true), edit(body, bt, 't', false)),
      props,
      oursProps: edit(props, pa, 'a', true),
      theirsProps: edit(props, pt, 't', true),
    }))

  const blocks = (s: string) => [...s.matchAll(/^```\n([\s\S]*?)\n```$/gm)].map((m) => m[1]!)
  const propsOf = (s: string) => {
    const m = /^---\n([\s\S]*?)\n---(\n|$)/.exec(s)
    return m ? m[1]!.split('\n').filter(Boolean) : []
  }

  it('keeps properties per key and code blocks whole', () => {
    let merges = 0
    fc.assert(
      fc.property(note, ({ base, ours, theirs, props, oursProps, theirsProps }) => {
        const merged = mergeText(base, ours, theirs)
        if (merged === null) return
        merges++
        // A code block in the merge is a block from one of the inputs, never halves of two
        const known = new Set([...blocks(base), ...blocks(ours), ...blocks(theirs)])
        for (const b of blocks(merged)) expect(known.has(b), `mixed block ${b}`).toBe(true)
        // Properties: each key once, with the value of whichever side changed it
        const got = propsOf(merged)
        const keys = got.map((l) => l.split(':')[0])
        expect(new Set(keys).size).toBe(keys.length)
        const value = (units: Unit[], key: number) => units.find((u): u is { key: number; value: string } => 'key' in u && u.key === key)?.value
        for (const p of props) {
          if (!('key' in p)) continue
          const a = value(oursProps, p.key)
          const t = value(theirsProps, p.key)
          const want = a === p.value ? t : t === p.value ? a : a === t ? a : 'conflict'
          expect(want).not.toBe('conflict')
          const line = got.find((l) => l.startsWith(`k${p.key}:`))
          expect(line?.slice(`k${p.key}: `.length)).toBe(want)
        }
      }),
      { numRuns: RUNS },
    )
    expect(merges).toBeGreaterThan(RUNS / 10)
  })
})
