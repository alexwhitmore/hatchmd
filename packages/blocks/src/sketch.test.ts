import fc from 'fast-check'
import { beforeAll, describe, expect, it } from 'vitest'
import { componentGuide } from './guide.ts'
import { renderBlock } from './render.ts'
import { layoutSketch } from './sketch.ts'
import { loadSketch, parseSketch, sketchProblems } from './sketchParse.ts'

const ctx = { link: () => null, markdown: (s: string) => s, headings: [], id: 'hb1' }
const draw = (src: string) => renderBlock('sketch', src, ctx)

describe('reading a sketch', () => {
  it('reads chains, shapes, colored things, notes on arrows and settings', () => {
    const s = parseSketch('title: How we ship\nidea -> draft -> *ship*\ndraft <- (feedback): again\n<ok?> <-> b -- c\nalone')
    expect(s.title).toBe('How we ship')
    expect(s.nodes.map((n) => [n.label, n.shape, n.mark])).toEqual([
      ['idea', 'box', false],
      ['draft', 'box', false],
      ['ship', 'box', true],
      ['feedback', 'round', false],
      ['ok?', 'diamond', false],
      ['b', 'box', false],
      ['c', 'box', false],
      ['alone', 'box', false],
    ])
    const name = (i: number) => s.nodes[i]!.label
    expect(s.edges.map((e) => `${name(e.from)}>${name(e.to)}:${e.head ? 'h' : ''}${e.tail ? 't' : ''}:${e.label}`)).toEqual([
      'idea>draft:h:',
      'draft>ship:h:',
      // "a <- b" points back at a
      'feedback>draft:h:again',
      'ok?>b:ht:',
      'b>c::',
    ])
  })

  it('is the same thing whatever the case, and an arrow written twice is drawn once', () => {
    const s = parseSketch('Idea -> Draft\nidea -> draft')
    expect(s.nodes).toHaveLength(2)
    expect(s.edges).toHaveLength(1)
  })

  it('reads what people actually type', () => {
    const s = parseSketch('(a) and (b) --> c\nc -- d\nc -> d\nd -> e: \u201cfine\u201d \u2014 ship it\u2026')
    expect(s.nodes.map((n) => [n.label, n.shape])).toEqual([
      ['(a) and (b)', 'box'],
      ['c', 'box'],
      ['d', 'box'],
      ['e', 'box'],
    ])
    // "c -- d" then "c -> d" is one line, with the arrowhead
    expect(s.edges.map((e) => [e.from, e.to, e.head, e.label])).toEqual([
      [0, 1, true, ''],
      [1, 2, true, ''],
      [2, 3, true, '"fine" - ship it...'],
    ])
    expect(parseSketch(`a -> b: ${'x'.repeat(80)}`).edges[0]!.label).toHaveLength(40)
    expect(sketchProblems('animate: maybe\na')[0]).toMatchObject({ severity: 'warning' })
  })

  it('marks a missing name and too many things as problems', () => {
    // Half typed: a warning, and what is there still draws
    expect(sketchProblems('a ->')[0]).toMatchObject({ line: 0, severity: 'warning' })
    expect(sketchProblems('-> b')[0]).toMatchObject({ severity: 'warning' })
    expect(parseSketch('idea -> draft ->').nodes.map((n) => n.label)).toEqual(['idea', 'draft'])
    expect(sketchProblems(Array.from({ length: 31 }, (_, i) => `n${i}`).join('\n'))[0]).toMatchObject({ line: 30, severity: 'error' })
    expect(sketchProblems('')[0]).toMatchObject({ severity: 'warning' })
  })
})

describe('drawing a sketch', () => {
  beforeAll(() => loadSketch())

  it('writes text as pen strokes, the same every time, with what it shows in words for screen readers', () => {
    const html = draw('idea -> draft -> *ship*')
    expect(html).toBe(draw('idea -> draft -> *ship*'))
    expect(html).not.toContain('<text')
    expect(html).not.toContain('data-hb-wait')
    expect(html).toContain('role="img"')
    expect(html).toContain('<title id="hb1-r-t">Sketch: idea to draft, draft to ship</title>')
    expect(html).not.toMatch(/NaN|Infinity|undefined/)
  })

  it('sets words the handwriting has no letters for in the interface font', () => {
    const html = draw('東京 -> caf\u00e9')
    expect(html).toMatch(/<text [^>]*>東京<\/text>/)
    expect(html).not.toContain('>café<')
  })

  it('never lets a name out of the drawing as HTML', () => {
    const html = draw('"><img src=x onerror=alert(1)> -> b & c\ntitle: </title><script>x</script>')
    expect(html).not.toMatch(/<img|<script/)
  })

  it('brings a version that flows down for narrow screens when it is wide', () => {
    expect(draw('a -> b')).not.toContain('hb-sk-down')
    expect(draw('Monday -> Tuesday -> Wednesday -> Thursday')).toContain('hb-sk-both')
    expect(draw('direction: right\nMonday -> Tuesday -> Wednesday -> Thursday')).not.toContain('hb-sk-down')
  })

  it('never puts two things on top of each other, flowing right or down', () => {
    const name = fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f', 'a long name that wraps here', '(round)', '<pick?>')
    fc.assert(
      fc.property(fc.array(fc.tuple(name, fc.constantFrom('->', '<-', '--', '<->'), name), { minLength: 1, maxLength: 12 }), fc.boolean(), (lines, down) => {
        const src = lines.map((l) => l.join(' ')).join('\n')
        expect(draw(src)).not.toMatch(/NaN|Infinity/)
        const { boxes } = layoutSketch(parseSketch(src), down)
        for (let i = 0; i < boxes.length; i++)
          for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i]!
            const b = boxes[j]!
            const apart = Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2
            expect(apart, `${i} and ${j}`).toBe(true)
          }
      }),
      { numRuns: 80 },
    )
  })
})

it('tells agents how to write one', () => {
  const guide = componentGuide(['sketch'])
  expect(guide).toContain('a -> b -> c')
  expect(guide).not.toContain('Everything inside is Markdown')
})
