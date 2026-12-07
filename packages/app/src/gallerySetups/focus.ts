import { F, inFolder } from './shared.ts'

// Goals and focus: goals with their to-dos, and a log of focus sessions toward them
export const FOCUS: Record<string, string> = {
  'Start here.md': `# Goals and focus

Pick a goal, pick the next to-do under it, and work on only that until the session ends. Then log it.

${F}steps
step: Choose
Open a goal below and pick one unchecked to-do.

step: Focus
Silence your phone and work for 25 to 90 minutes.

step: Log it
In the log below, press New. Link the goal, say how long it was and what got done.
${F}

## Goals

![[Goal board.base]]

## Focus sessions

![[Focus log.base]]
`,
  'Goals/Run a half marathon.md': `---
status: Active
area: Health
target: 2027-04-12
---
# Run a half marathon

## Why

To prove to myself I can train for something for months.

## To-dos

- [x] Pick a race
- [x] Buy proper shoes
- [ ] Run 10 km without stopping
- [ ] Follow the 12-week plan
- [ ] Book the hotel

## Sessions

${F}base
filters:
  and:
    - file.hasLink(this.file)
    - file.hasProperty("minutes")
properties:
  note.minutes:
    displayName: Minutes
  note.done:
    displayName: What got done
views:
  - type: table
    name: Newest first
    order:
      - file.name
      - minutes
      - done
    sort:
      - property: date
        direction: DESC
    summaries:
      minutes: Sum
${F}
`,
  'Goals/Ship the side project.md': `---
status: Active
area: Work
target: 2027-01-31
---
# Ship the side project

## Why

People have asked for it twice. Time to put it in their hands.

## To-dos

- [x] Write down the smallest useful version
- [ ] Build sign in
- [ ] Build the main screen
- [ ] Ask five people to try it

## Sessions

${F}base
filters:
  and:
    - file.hasLink(this.file)
    - file.hasProperty("minutes")
properties:
  note.minutes:
    displayName: Minutes
  note.done:
    displayName: What got done
views:
  - type: table
    name: Newest first
    order:
      - file.name
      - minutes
      - done
    sort:
      - property: date
        direction: DESC
    summaries:
      minutes: Sum
${F}
`,
  'Goals/Learn to cook ten dinners.md': `---
status: Someday
area: Home
target:
---
# Learn to cook ten dinners

## To-dos

- [ ] List ten dinners I'd like to know by heart
- [ ] Cook one new dish a week

## Sessions

${F}base
filters:
  and:
    - file.hasLink(this.file)
    - file.hasProperty("minutes")
properties:
  note.minutes:
    displayName: Minutes
  note.done:
    displayName: What got done
views:
  - type: table
    name: Newest first
    order:
      - file.name
      - minutes
      - done
    summaries:
      minutes: Sum
${F}
`,
  'Sessions/Dec 3 morning.md': `---
goal: "[[Ship the side project]]"
date: 2026-12-03
minutes: 90
focus: 4
done: Sign in screen, first pass
---
`,
  'Sessions/Dec 4 run.md': `---
goal: "[[Run a half marathon]]"
date: 2026-12-04
minutes: 45
focus: 5
done: 6 km easy, no walking
---
`,
  'Sessions/Dec 4 evening.md': `---
goal: "[[Ship the side project]]"
date: 2026-12-04
minutes: 50
focus: 3
done: Fixed the password reset email
---
`,
  'Sessions/Dec 5 morning.md': `---
goal: "[[Ship the side project]]"
date: 2026-12-05
minutes: 75
focus: 5
done: Main screen layout
---
`,
  'Sessions/Dec 6 run.md': `---
goal: "[[Run a half marathon]]"
date: 2026-12-06
minutes: 55
focus: 4
done: 8 km, held the pace
---
`,
  'Goal board.base': `${inFolder('Goals')}formulas:
  sessions: file.backlinks.length
properties:
  note.status:
    displayName: Status
  note.area:
    displayName: Area
  formula.sessions:
    displayName: Sessions
  note.target:
    displayName: Target date
views:
  - type: board
    name: By status
    template: "{{template:Goal.md}}"
    groupBy:
      property: status
      direction: ASC
    order:
      - file.name
      - target
      - formula.sessions
  - type: table
    name: All goals
    template: "{{template:Goal.md}}"
    order:
      - file.name
      - status
      - area
      - target
      - formula.sessions
`,
  'Focus log.base': `${inFolder('Sessions')}properties:
  note.minutes:
    displayName: Minutes
  note.focus:
    displayName: Focus (1 to 5)
  note.goal:
    displayName: Goal
  note.done:
    displayName: What got done
views:
  - type: table
    name: Sessions
    template: "{{template:Focus session.md}}"
    order:
      - file.name
      - goal
      - minutes
      - focus
      - done
    sort:
      - property: date
        direction: DESC
    summaries:
      minutes: Sum
      focus: Average
  - type: chart
    name: Time per goal
    chart: hbar
    x: goal
    y: minutes
    aggregate: sum
  - type: calendar
    name: Calendar
    template: "{{template:Focus session.md}}"
    date: date
`,
  '@templates/Goal.md': `---
status: Active
area: ""
target:
---
# {{title}}

## Why

## To-dos

- [ ]

## Sessions

${F}base
filters:
  and:
    - file.hasLink(this.file)
    - file.hasProperty("minutes")
properties:
  note.minutes:
    displayName: Minutes
  note.done:
    displayName: What got done
views:
  - type: table
    name: Newest first
    order:
      - file.name
      - minutes
      - done
    summaries:
      minutes: Sum
${F}
`,
  '@templates/Focus session.md': `---
goal: ""
date: {{date}}
minutes: 25
focus: 3
done: ""
---
`,
}
