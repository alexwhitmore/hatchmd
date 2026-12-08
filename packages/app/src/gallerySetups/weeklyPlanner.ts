import { F, inFolder } from './shared.ts'

const task = (day: string, area: string, done = false, notes = '') => `---
day: ${day}
area: ${area}
done: ${done}
---
${notes}`

// Weekly planner: to-dos laid out by day of the week, and a short page for each day
export const WEEKLY_PLANNER: Record<string, string> = {
  'Start here.md': `# Weekly planner

Lay the week out on Sunday, then take it one day at a time. Every to-do sits under the day you mean to do it, and moves along when plans change.

${F}steps
step: Plan the week
Open [[Week board.base|the week]] and add what needs doing under each day. Anything without a day yet goes in Someday.

step: Start each day
Press New in [[Daily pages.base|the daily pages]] for today's page. Write the one thing that matters most, then block out your time.

step: Wrap up on Sunday
Tick off what got done, move the rest to Next week or Someday, and fill in a [[Week review]] from your templates.
${F}

## Still to do

${F}base
filters:
  and:
    - file.inFolder("{{folder}}/To-dos")
    - done != true
properties:
  note.day:
    displayName: Day
  note.done:
    displayName: Done
views:
  - type: table
    name: Not done yet
    order:
      - done
      - file.name
      - day
${F}

See the whole week as a board in [[Week board.base|the week board]].
`,
  'To-dos/Book the dentist.md': task('Monday', 'Home', true, '# Book the dentist\n\nThe number is on the fridge. Ask for an early slot.\n'),
  'To-dos/Send the invoice to Marta.md': task('Monday', 'Work', true),
  'To-dos/Gym before work.md': task('Tuesday', 'Health', true),
  'To-dos/Draft the project update.md': task('Tuesday', 'Work', false, '# Draft the project update\n\nThree parts: what shipped, what slipped, what we need.\n'),
  'To-dos/Pick up the dry cleaning.md': task('Wednesday', 'Errands', false, '# Pick up the dry cleaning\n\nTicket 4471. They close at six.\n'),
  'To-dos/Call Grandma.md': task('Wednesday', 'Family'),
  'To-dos/Review the budget.md': task('Thursday', 'Home'),
  'To-dos/Gym after work.md': task('Thursday', 'Health'),
  'To-dos/Team lunch.md': task('Friday', 'Work'),
  'To-dos/Farmers market.md': task('Saturday', 'Errands', false, '# Farmers market\n\nEggs, bread, whatever looks good.\n'),
  'To-dos/Meal prep for the week.md': task('Sunday', 'Home'),
  'To-dos/Renew the passport.md': task('Next week', 'Errands'),
  'To-dos/Fix the bike brakes.md': task('Someday', 'Home'),
  'To-dos/Learn to make bread.md': task('Someday', 'Fun'),
  'Week board.base': `${inFolder('To-dos')}properties:
  note.day:
    displayName: Day
  note.area:
    displayName: Area
  note.done:
    displayName: Done
views:
  - type: board
    name: Week
    template: "{{template:To-do.md}}"
    filters:
      and:
        - done != true
    groupBy:
      property: day
      direction: ASC
      order: [Monday, Tuesday, Wednesday, Thursday, Friday, Saturday, Sunday, Next week, Someday]
    order:
      - file.name
      - area
  - type: table
    name: Checklist
    template: "{{template:To-do.md}}"
    order:
      - done
      - file.name
      - day
      - area
    sort:
      - property: done
        direction: ASC
    summaries:
      done: Checked
  - type: table
    name: Done
    filters:
      and:
        - done == true
    order:
      - done
      - file.name
      - day
      - area
  - type: chart
    name: By area
    chart: hbar
    x: area
    aggregate: count
    title: To-dos by area
`,
  'Days/{{day:-1}}.md': `---
date: {{day:-1}}
focus: Get the invoice out
---
# {{day:-1:dddd, MMMM D}}

## The one thing

Get the invoice to Marta before lunch.

## Time blocks

| When | What |
| --- | --- |
| 8:00 | Email and today's plan |
| 9:00 | Invoice, then the dentist call |
| 13:00 | Deep work on the project update |
| 17:30 | Walk home the long way |

## End of day

Invoice sent at 11. Ran out of steam on the update, so it moves to tomorrow.
`,
  'Days/{{day:0}}.md': `---
date: {{day:0}}
focus: Finish the project update
---
# {{day:0:dddd, MMMM D}}

## The one thing

Finish the project update and send it.

## Time blocks

| When | What |
| --- | --- |
| 7:00 | Gym |
| 9:00 | Project update, phone in a drawer |
| 12:30 | Lunch away from the desk |
| 14:00 | Meetings |

## End of day

`,
  'Daily pages.base': `${inFolder('Days')}properties:
  note.date:
    displayName: Date
  note.focus:
    displayName: The one thing
views:
  - type: table
    name: Days
    template: "{{template:Day plan.md}}"
    order:
      - file.name
      - focus
    sort:
      - property: date
        direction: DESC
`,
  '@templates/To-do.md': `---
day: Someday
area: ""
done: false
---
`,
  '@templates/Day plan.md': `---
date: {{date}}
focus: ""
---
# {{date:dddd, MMMM D}}

## The one thing

## Time blocks

| When | What |
| --- | --- |
| | |

## End of day
`,
  '@templates/Week review.md': `---
week: "{{date:gggg-[W]ww}}"
tags: [review]
---
# Week {{date:w}}, {{date:YYYY}}

## What got done

## What slipped, and why

## Next week's three

- [ ]
- [ ]
- [ ]
`,
}
