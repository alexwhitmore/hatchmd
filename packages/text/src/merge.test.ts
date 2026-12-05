import { describe, expect, it } from 'vitest'
import { mergeText } from './index.ts'

const base = '---\nstatus: Doing\ntags: [cabin]\n---\n# Cabin\n\nThe roof needs work.\n\n- [ ] Call the builder\n- [ ] Order wood\n\nBudget is 10k.\n'

describe('three-way merge', () => {
  it('keeps both sides when they change different lines', () => {
    const ours = base.replace('status: Doing', 'status: Done').replace('The roof needs work.', 'The roof needs work before winter.')
    const theirs = base.replace('Budget is 10k.', 'Budget is 12k.').replace('tags: [cabin]', 'tags: [cabin, build]')
    expect(mergeText(base, ours, theirs)).toBe(
      base
        .replace('status: Doing', 'status: Done')
        .replace('The roof needs work.', 'The roof needs work before winter.')
        .replace('Budget is 10k.', 'Budget is 12k.')
        .replace('tags: [cabin]', 'tags: [cabin, build]'),
    )
  })

  it('keeps both additions at the same spot, ours first', () => {
    const ours = base.replace('- [ ] Order wood\n', '- [ ] Order wood\n- [ ] Book the skip\n')
    const theirs = base.replace('- [ ] Order wood\n', '- [ ] Order wood\n- [ ] Check permits\n')
    expect(mergeText(base, ours, theirs)).toBe(base.replace('- [ ] Order wood\n', '- [ ] Order wood\n- [ ] Book the skip\n- [ ] Check permits\n'))
  })

  it('appends from both ends of a note without a final newline', () => {
    expect(mergeText('Log', 'Log\nmorning', 'Log\nevening')).toBe('Log\nmorning\nevening')
  })

  it('makes the same change once', () => {
    const both = base.replace('- [ ] Call', '- [x] Call')
    expect(mergeText(base, both, both)).toBe(both)
    const ours = both.replace('Budget is 10k.', 'Budget is 9k.')
    expect(mergeText(base, ours, both)).toBe(ours)
  })

  it('gives up when both change the same line', () => {
    expect(mergeText(base, base.replace('10k', '11k'), base.replace('10k', '12k'))).toBeNull()
    // One edits a line the other deleted
    expect(mergeText(base, base.replace('- [ ] Order wood\n', ''), base.replace('Order wood', 'Order oak'))).toBeNull()
  })

  it('treats a code block as one piece', () => {
    const code = 'Intro\n\n```js\nconst a = 1\nconst b = 2\n```\n\nEnd\n'
    // Different lines inside the same block still conflict: half of each would be neither's code
    expect(mergeText(code, code.replace('a = 1', 'a = 3'), code.replace('b = 2', 'b = 4'))).toBeNull()
    expect(mergeText(code, code.replace('a = 1', 'a = 3'), code.replace('End', 'Done'))).toBe(code.replace('a = 1', 'a = 3').replace('End', 'Done'))
  })

  it('treats a code block in a list item or a callout as one piece too', () => {
    for (const code of ['- Step\n\n    ```sh\n    one\n    two\n    ```\n\nEnd\n', '> [!note]\n> ```js\n> one\n> two\n> ```\n\nEnd\n']) {
      expect(mergeText(code, code.replace('one', 'uno'), code.replace('two', 'dos'))).toBeNull()
      expect(mergeText(code, code.replace('one', 'uno'), code.replace('End', 'Done'))).toBe(code.replace('one', 'uno').replace('End', 'Done'))
    }
  })

  it('takes one side when only that side changed, whatever it holds', () => {
    expect(mergeText(base, base, 'anything\r\n')).toBe('anything\r\n')
    expect(mergeText(base, base.replace('\n', '\r\n'), base.replace('10k', '12k'))).toBeNull()
  })

  it('merges different words of one line', () => {
    const line = 'The roof needs work before the long winter.\n'
    expect(mergeText(line, line.replace('roof', 'porch'), line.replace('long', 'cold'))).toBe('The porch needs work before the cold winter.\n')
    // Same word changed both ways, or both sides adding at one spot
    expect(mergeText(line, line.replace('roof', 'porch'), line.replace('roof', 'deck'))).toBeNull()
    expect(mergeText(line, line.replace('work ', 'work soon '), line.replace('work ', 'work now '))).toBeNull()
    // Edits that touch with no word between them are one change
    expect(mergeText(line, line.replace('roof', 'porch'), line.replace('needs', 'wants'))).toBeNull()
    expect(mergeText(line, line.replace('winter.', 'winter!'), line.replace('long winter', 'long dark'))).toBeNull()
  })

  it('leaves links, code and table rows whole', () => {
    for (const line of [
      'See [[Roof plan]] and the budget sheet today.\n',
      'See [plan](plan.md) and the budget sheet today.\n',
      'Run `make roof` and the budget sheet today.\n',
      '| Roof plan | and the budget sheet today |\n',
    ]) {
      const ours = line.replace('budget', 'cost')
      const theirs = line.replace('today', 'soon')
      expect(mergeText(line, ours, theirs), line).toBeNull()
    }
  })

  it('merges changes to different properties, even ones over several lines', () => {
    const note = '---\ntitle: Cabin\ntags:\n  - cabin\n  - build\nstatus: Doing\n---\nBody\n'
    const ours = note.replace('  - build\n', '  - build\n  - roof\n')
    const theirs = note.replace('status: Doing', 'status: Done')
    expect(mergeText(note, ours, theirs)).toBe(note.replace('  - build\n', '  - build\n  - roof\n').replace('status: Doing', 'status: Done'))
    // A property value is never merged word by word
    const one = '---\nsummary: the roof needs work\n---\n'
    expect(mergeText(one, one.replace('roof', 'porch'), one.replace('work', 'paint'))).toBeNull()
  })

  it('gives up when both add the same property', () => {
    const note = '---\ntitle: Cabin\n---\nBody\n'
    expect(mergeText(note, note.replace('title: Cabin\n', 'title: Cabin\nstatus: Doing\n'), note.replace('title: Cabin\n', 'title: Cabin\nstatus: Done\n'))).toBeNull()
    expect(mergeText(note, note.replace('title: Cabin\n', 'status: Doing\ntitle: Cabin\n'), note.replace('title: Cabin\n', 'title: Cabin\nstatus: Done\n'))).toBeNull()
  })

  it('never word-merges what review found unsafe', () => {
    const cases: [string, string, string, string][] = [
      // Lines paired by position: theirs' edit would land on ours' new line
      [
        'lines moved',
        '- Mon: call Alice about budget\n- Tue: call Bob about hiring\nend',
        '- Tue: email Bob about hiring\n- Wed: call Bob about hiring\nend',
        '- Mon: call Alice about budget\n- Tue: call Bob about firing\nend',
      ],
      ['url', 'See https://example.com/docs/v1/intro for details', 'See https://example.org/docs/v1/intro for details', 'See https://example.com/docs/v2/intro for details'],
      ['number', 'Budget: 1,000,000 USD', 'Budget: 2,000,000 USD', 'Budget: 1,000,500 USD'],
      ['date', 'Due 2026-12-04 at noon', 'Due 2027-12-04 at noon', 'Due 2026-12-05 at noon'],
      ['combining marks', 'the किताब is here', 'the खिताब is here', 'the किताम is here'],
      ['emphasis', 'a b c d e', '**a b c** d e', 'a b *c d e*'],
      ['footnotes', 'claim[^1] and other[^2] thing', 'claim[^3] and other[^2] thing', 'claim[^1] and other[^3] thing'],
      ['math', 'so $x + y = z$ here', 'so $a + y = z$ here', 'so $x + y = b$ here'],
      ['html', '<span class="red big" title="x">t</span>', '<span class="blue big" title="x">t</span>', '<span class="red big" title="y">t</span>'],
      ['indented code', '    foo(a, b, c)', '    bar(a, b, c)', '    foo(a, b, d)'],
      ['link definition', '[1]: https://a.com/x/y "T"', '[1]: https://b.com/x/y "T"', '[1]: https://a.com/x/z "T"'],
      ['properties fence with a space', '---\ntitle: Alpha beta gamma\n--- \nbody', '---\ntitle: Alpha2 beta gamma\n--- \nbody', '---\ntitle: Alpha beta gamma2\n--- \nbody'],
      ['properties added on both sides', 'body', '---\ntitle: A\n---\nbody', '---\ntags: [x]\n---\nbody'],
      ['quoted key twice', '---\na: 1\n---\nbody', '---\na: 1\ntitle: A\n---\nbody', '---\na: 1\n"title": B\n---\nbody'],
      ['indented key twice', '---\n a: 1\n---\nbody', '---\n a: 1\n title: A\n---\nbody', '---\n a: 1\n title: B\n---\nbody'],
      ['block value with a blank line', '---\ndesc: |\n  one\n\n  two\nk: v\n---\n', '---\ndesc: >\n  one\n\n  two\nk: v\n---\n', '---\ndesc: |\n  one\n\n  two three\nk: v\n---\n'],
      ['display math', '$$\nx + y = z\n$$\n', '$$\na + y = z\n$$\n', '$$\nx + y = b\n$$\n'],
      ['html block', '<script>\nlet a = 1, b = 2, c = 3\n</script>\n', '<script>\nlet a = 9, b = 2, c = 3\n</script>\n', '<script>\nlet a = 1, b = 2, c = 7\n</script>\n'],
      ['table without outer pipes', 'Alice | 10 | x | done', 'Alice | 20 | x | done', 'Alice | 10 | x | todo'],
      ['number with spaces', 'Budget is 1 000 000 in total', 'Budget is 2 000 000 in total', 'Budget is 1 000 500 in total'],
      ['date in words', 'Due 4 December 2026 at noon', 'Due 5 December 2026 at noon', 'Due 4 December 2027 at noon'],
    ]
    for (const [name, b, o, t] of cases) expect(mergeText(b, o, t), name).toBeNull()
  })

  it('word-merges plain prose with punctuation', () => {
    const line = 'Ask Sam, then order the oak boards (twelve of them) by Friday.\n'
    expect(mergeText(line, line.replace('Sam,', 'Priya,'), line.replace('Friday.', 'Monday.'))).toBe('Ask Priya, then order the oak boards (twelve of them) by Monday.\n')
    const nested = '- Shop\n\t- buy milk and eggs today\n'
    expect(mergeText(nested, nested.replace('milk', 'oat milk'), nested.replace('today', 'tomorrow'))).toBe('- Shop\n\t- buy oat milk and eggs tomorrow\n')
    const money = 'Lunch cost $20 at the new place downtown'
    expect(mergeText(money, money.replace('Lunch', 'Dinner'), money.replace('downtown', 'uptown'))).toBe('Dinner cost $20 at the new place uptown')
  })

  it('merges a note with a huge properties block', () => {
    const note = `---\n${Array.from({ length: 200_000 }, (_, i) => `k${i}: v`).join('\n')}\n---\nend`
    expect(mergeText(note, note.replace('k5: v', 'k5: w'), `${note}!`)).toBe(`${note.replace('k5: v', 'k5: w')}!`)
  })

  it('reads a long note with blank lines in its properties quickly', () => {
    const note = `---\n${'a: 1\n'.repeat(5)}${'para one\npara two\n\n'.repeat(40_000)}---\nbody\n`
    const start = performance.now()
    mergeText(note, note.replace('body', 'ours'), note.replace('a: 1', 'a: 2'))
    expect(performance.now() - start).toBeLessThan(2000)
  })

  it('merges random edits to different halves exactly', () => {
    let seed = 7
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return seed % n
    }
    for (let run = 0; run < 300; run++) {
      const lines = Array.from({ length: 20 + rnd(30) }, (_, i) => `line ${i} ${rnd(5)}`)
      const mid = Math.floor(lines.length / 2)
      const edit = (from: number, to: number, tag: string) => {
        const out = lines.map((l) => [l])
        for (let k = 0; k < 4; k++) {
          const at = from + rnd(to - from)
          const op = rnd(3)
          if (op === 0) out[at] = [`${tag} changed ${k}`]
          else if (op === 1) out[at] = []
          else out[at] = [...out[at]!, `${tag} added ${k}`]
        }
        return out
      }
      const a = edit(0, mid - 1, 'A')
      const b = edit(mid + 1, lines.length, 'B')
      const ours = a.flat().join('\n')
      const theirs = b.flat().join('\n')
      const want = lines.flatMap((_, i) => (i < mid ? a[i]! : b[i]!)).join('\n')
      expect(mergeText(lines.join('\n'), ours, theirs), `run ${run}`).toBe(want)
    }
  })
})

describe('big notes', () => {
  const lines = Array.from({ length: 10_000 }, (_, i) => `line ${i}`)
  it('diffs two small edits in a 10,000 line note as two small changes, quickly', async () => {
    const { diffLines } = await import('./diff.ts')
    const b = [...lines]
    b[10] = 'changed near the top'
    b[9990] = 'changed near the end'
    const start = performance.now()
    const d = diffLines(lines.join('\n'), b.join('\n'))
    expect(performance.now() - start).toBeLessThan(500)
    expect(d.filter((l) => l.kind !== 'same')).toEqual([
      { kind: 'del', text: 'line 10' },
      { kind: 'add', text: 'changed near the top' },
      { kind: 'del', text: 'line 9990' },
      { kind: 'add', text: 'changed near the end' },
    ])
  })

  it('merges edits far apart in a big note instead of making a conflict copy', () => {
    const ours = [...lines]
    const theirs = [...lines]
    for (let i = 0; i < 3000; i += 5) ours[i] = `ours ${i}`
    theirs[9999] = 'theirs at the end'
    const merged = mergeText(lines.join('\n'), ours.join('\n'), theirs.join('\n'))
    expect(merged).not.toBeNull()
    expect(merged!.split('\n')[5]).toBe('ours 5')
    expect(merged!.split('\n')[9999]).toBe('theirs at the end')
  })
})
