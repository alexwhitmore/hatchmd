import { inFolder } from './shared.ts'

// The last two weeks, ending today. Today has only the walk ticked so far
const LOG: [number, boolean, boolean, boolean, boolean][] = [
  [-13, true, true, false, false],
  [-12, true, false, true, true],
  [-11, true, true, true, false],
  [-10, true, true, false, false],
  [-9, false, false, true, false],
  [-8, true, true, false, false],
  [-7, true, true, true, true],
  [-6, true, true, false, false],
  [-5, false, true, true, true],
  [-4, true, true, false, false],
  [-3, true, true, true, false],
  [-2, true, true, true, true],
  [-1, true, true, false, false],
  [0, true, false, false, false],
]

const NOTES: Record<number, string> = {
  [-9]: 'Late night at work. Skipped everything but water.\n',
  [-2]: 'Best day in a while. Walked to work and back.\n',
}

const days = Object.fromEntries(
  LOG.map(([n, move, read, water, bed]) => [
    `Days/{{day:${n}}}.md`,
    `---
date: {{day:${n}}}
move: ${move}
read: ${read}
water: ${water}
bed_by_11: ${bed}
---
# {{day:${n}:dddd, MMMM D}}

${NOTES[n] ?? ''}`,
  ]),
)

// Habit tracker: one small note a day with a box per habit, and a count of how each habit is going
export const HABITS: Record<string, string> = {
  'Start here.md': `# Habit tracker

Four small habits, ticked once a day. Over a few weeks you'll see which ones stick and which need a nudge.

| Habit | What counts |
| --- | --- |
| Move | Twenty minutes of anything that gets you out of breath |
| Read | Ten pages of a book. Any book |
| Water | Eight glasses, spread through the day |
| Bed by 11 | Lights out by eleven, phone charging in another room |

## Today

Tick today's boxes in the first row below. Tomorrow, open [[Habits.base|the habits]] and press New for a fresh row. Each row is a small note, so you can write a line about the day in it too.

![[Habits.base#Last 7 days]]

The bottom row counts how many days each habit got done.

## The last two weeks

![[Habits.base#Per day]]

## Change the habits

Rename or swap a habit in the [[Habit day]] template, then show it in the table from the **Properties** menu. Keep it to five or fewer: more than that and none of them stick.
`,
  ...days,
  'Habits.base': `${inFolder('Days')}formulas:
  day: date(date).format("ddd, MMM D")
  done: if(move, 1, 0) + if(read, 1, 0) + if(water, 1, 0) + if(bed_by_11, 1, 0)
properties:
  note.move:
    displayName: Move
  note.read:
    displayName: Read
  note.water:
    displayName: Water
  note.bed_by_11:
    displayName: Bed by 11
  formula.day:
    displayName: Day
  formula.done:
    displayName: Done
views:
  - type: table
    name: Last 7 days
    template: "{{template:Habit day.md}}"
    limit: 7
    order:
      - formula.day
      - formula.done
      - move
      - read
      - water
      - bed_by_11
    sort:
      - property: date
        direction: DESC
    summaries:
      move: Checked
      read: Checked
      water: Checked
      bed_by_11: Checked
  - type: table
    name: All days
    template: "{{template:Habit day.md}}"
    order:
      - formula.day
      - formula.done
      - move
      - read
      - water
      - bed_by_11
    sort:
      - property: date
        direction: DESC
    summaries:
      move: Checked
      read: Checked
      water: Checked
      bed_by_11: Checked
      formula.done: Average
  - type: chart
    name: Per day
    chart: bar
    x: date
    y: formula.done
    aggregate: sum
    title: Habits done each day, out of 4
`,
  '@templates/Habit day.md': `---
date: {{date}}
move: false
read: false
water: false
bed_by_11: false
---
# {{date:dddd, MMMM D}}
`,
}
