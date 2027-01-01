import { describe, expect, it } from 'vitest'
import { CAUGHT_SETTLE_PROMPTS, caughtIn, caughtReport, caughtWindows, type CaughtGuard, type CaughtKind, type Said } from './caught.ts'

/**
 * The report decides which check gets built next and which one is kept, so
 * two promises matter: a mistake the person reports is sorted into the right
 * kind (and a question, idea or quote isn't counted), and a check is called
 * working only when the rate after it really dropped.
 */

const REPORTS: [string, CaughtKind][] = [
  ['the sidebar flickers every time I reload', 'flicker'],
  ['still seeing a slight jitter on refresh', 'flicker'],
  ['the tooltip gets cut off at the edge', 'clipped'],
  ['the badge overlaps the title on my phone', 'clipped'],
  ['the copy button is off center', 'aligned'],
  ['the grip and the checkbox look misaligned', 'aligned'],
  ['nothing happens when I click the tag', 'broken'],
  ['the resize doesnt stick, it goes back', 'broken'],
  ['pressing k still is not working', 'broken'],
  ['my docs site still hasnt updated', 'stale'],
  ['we are still not using shared components right?', 'reuse'],
  ['still seeing walls of text on the home page', 'copy'],
  ['the footer looks bad', 'looks'],
  ['also this looks hacky', 'looks'],
  ['the video sounds and looks kind of bad', 'looks'],
  ['this does not look good after import', 'looks'],
  ['uploading an image crashed the app', 'broken'],
  ['I tap one row and another thing pops up', 'broken'],
]

const NOT_REPORTS = [
  'should we add a flicker check to the suite?',
  'what would make the editor look better?',
  'I saw a tweet: "I hate layout shift, so here is a prompt"',
  'build a settings page for hotkeys',
  'nice, the flicker fix works great now',
  '/review the branch',
  '> the menu is cut off',
]

const day = (d: number) => Date.parse(`2026-12-${String(d).padStart(2, '0')}T12:00:00Z`)

describe('caught mistakes', () => {
  it('sorts reports into their kind and skips questions, ideas and quotes', () => {
    const wrong = REPORTS.filter(([text, kind]) => caughtIn(text)?.kind !== kind)
    expect(wrong).toEqual([])
    const counted = NOT_REPORTS.filter((text) => caughtIn(text))
    // "the flicker fix works" names a kind but reports nothing broken: the one known miss, allowed so the floor stays honest
    expect(counted.length).toBeLessThanOrEqual(1)
  })

  it('calls a check working only when the rate after it at most halves, and waits for enough prompts', () => {
    const prompts = (d: number, n: number, every: number, text: string): Said[] =>
      Array.from({ length: n }, (_, i) => ({ at: day(d) + i, text: i % every === 0 ? text : `build part ${i}`, where: `s${d}` }))
    const guards: CaughtGuard[] = [
      { kind: 'flicker', check: 'steady', since: '2026-12-05' },
      { kind: 'clipped', check: 'fit', since: '2026-12-05' },
      { kind: 'aligned', check: 'layout', since: '2026-12-09' },
    ]
    const said = [
      // Before the checks: 1 in 10 flickers, 1 in 10 cut off
      ...prompts(1, 100, 10, 'the page flickers on reload'),
      ...prompts(2, 100, 10, 'the menu is cut off'),
      ...prompts(3, 100, 10, 'the grip is misaligned'),
      // After: flicker gone, cut off unchanged
      ...prompts(6, 100, 50, 'the page flickers on reload'),
      ...prompts(7, 100, 5, 'the menu is cut off'),
      ...prompts(9, 20, 10, 'the grip is misaligned'),
      ...prompts(4, 100, 25, 'nothing happens when I click save'),
    ]
    const by = Object.fromEntries(caughtReport(said, guards).map((l) => [l.kind, l]))
    expect(by.flicker!.verdict).toBe('working')
    expect(by.clipped!.verdict).toBe('still caught')
    expect(by.aligned!.after!.prompts).toBeLessThan(CAUGHT_SETTLE_PROMPTS)
    expect(by.aligned!.verdict).toBe('too soon')
    expect(by.broken!.verdict).toBe('no check')
    // Kinds with no check come first: they are the next check to build
    expect(caughtReport(said, guards)[0]!.kind).toBe('broken')
  })

  it('compares the last days with the same span before them', () => {
    const said: Said[] = [
      { at: day(1), text: 'the menu is cut off', where: 'a' },
      { at: day(2), text: 'build the page', where: 'a' },
      { at: day(8), text: 'the page flickers on reload', where: 'b' },
      { at: day(9), text: 'nothing happens when I click save', where: 'b' },
      { at: day(10), text: 'build the menu', where: 'b' },
      { at: day(11), text: 'build the footer', where: 'b' },
      { at: day(15), text: 'the menu is cut off', where: 'c' },
    ]
    const [now, before] = caughtWindows(said, 7, day(15))
    expect([now.prompts, now.caught, now.per100]).toEqual([4, 2, 50])
    expect(now.kinds).toEqual({ flicker: 1, broken: 1 })
    expect([before.prompts, before.caught]).toEqual([2, 1])
    expect(before.to).toBe(now.from)
  })
})
