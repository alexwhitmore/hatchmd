import { inFolder } from './shared.ts'

// Journal: a short entry a day, with mood and energy you can look back on
export const JOURNAL: Record<string, string> = {
  'Journal.base': `${inFolder('Entries')}properties:
  note.mood:
    displayName: Mood (1 to 5)
  note.energy:
    displayName: Energy (1 to 5)
  note.sleep:
    displayName: Sleep (hours)
  note.grateful:
    displayName: Grateful for
  note.date:
    displayName: Date
views:
  - type: table
    name: Entries
    template: "{{template:Journal entry.md}}"
    order:
      - file.name
      - mood
      - energy
      - sleep
      - grateful
    sort:
      - property: date
        direction: DESC
    summaries:
      mood: Average
      energy: Average
      sleep: Average
  - type: calendar
    name: Calendar
    template: "{{template:Journal entry.md}}"
    date: date
  - type: chart
    name: Mood over time
    chart: line
    x: date
    y: mood
    aggregate: average
    min: 1
    title: Mood each day, 1 to 5
`,
  'Entries/2026-11-29.md': `---
date: 2026-11-29
mood: 4
energy: 3
sleep: 8
grateful: A slow breakfast
---
# Saturday, November 29

## What happened

Lazy morning, then a long walk by the river.
`,
  'Entries/2026-11-30.md': `---
date: 2026-11-30
mood: 3
energy: 3
sleep: 7
grateful: Clean sheets
---
# Sunday, November 30

## What happened

Meal prep for the week. Felt organised.
`,
  'Entries/2026-12-01.md': `---
date: 2026-12-01
mood: 2
energy: 2
sleep: 5.5
grateful: Coffee with a friend
---
# Monday, December 1

## What happened

Rough night. Dragged through the day.
`,
  'Entries/2026-12-02.md': `---
date: 2026-12-02
mood: 3
energy: 3
sleep: 7
grateful: A short run
---
# Tuesday, December 2

## What happened

Back on track. Went for a short run after work.
`,
  'Entries/2026-12-03.md': `---
date: 2026-12-03
mood: 3
energy: 2
sleep: 6
grateful: A long call with my sister
---
# Wednesday, December 3

## How I'm doing

Tired. Too many meetings and not enough walking.

## What happened

Finally fixed the leaking tap. Small win.

## Tomorrow

Lunch away from the desk.
`,
  'Entries/2026-12-04.md': `---
date: 2026-12-04
mood: 4
energy: 3
sleep: 7.5
grateful: Sun on the walk to work
---
# Thursday, December 4

## How I'm doing

Better. An early night helped.

## What happened

Ate lunch in the park like I said I would.

## Tomorrow

Start the book from the library.
`,
  'Entries/2026-12-05.md': `---
date: 2026-12-05
mood: 5
energy: 4
sleep: 8
grateful: Friends over for dinner
---
# Friday, December 5

## How I'm doing

Great week to end on.

## What happened

Cooked for six people. Nobody noticed the burnt bread.
`,
  'Start here.md': `# Daily journal

Write one entry a day, even if it's a single line. Open [[Journal.base|the journal]] and press New: today's entry starts from the template, with a few questions to answer.

**Entries** lists every day with averages at the bottom, **Calendar** shows which days you wrote, and **Mood over time** shows how your days felt:

![[Journal.base#Mood over time]]

At the end of each month, run **New note from template** from the command palette and pick **Monthly review**.
`,
  '@templates/Journal entry.md': `---
date: {{date}}
mood: 3
energy: 3
sleep:
grateful: ""
---
# {{date:dddd, MMMM D}}

## How I'm doing

## What happened

## Tomorrow
`,
  '@templates/Monthly review.md': `---
month: "{{date:YYYY-MM}}"
tags: [review]
---
# {{date:MMMM YYYY}}

## Best days, and why

## Hardest days, and why

## What I want more of next month

## What I want less of
`,
}
