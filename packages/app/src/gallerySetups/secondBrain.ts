import { F, inFolder } from './shared.ts'

// Second brain (PARA): projects, areas, resources and an archive
export const SECOND_BRAIN: Record<string, string> = {
  'Start here.md': `# Second brain

Everything you keep sorts into four places, by how soon you'll act on it.

${F}cards
cols: 2
items:
  - title: Projects
    text: Work with a goal and an end. Ship it, then archive it.
    link: "[[Project board.base]]"
  - title: Areas
    text: Things you look after with no end date, like health or money.
    link: "[[Health]]"
  - title: Resources
    text: Topics you're curious about and might use one day.
    link: "[[Sourdough]]"
  - title: Archive
    text: Finished projects and anything you're no longer tending.
    link: "[[Moved the blog]]"
${F}

New thoughts go in the inbox first. Once a week, move each one to where it belongs. Every project is on the [[Project board.base|project board]].

## Active projects

${F}base
filters:
  and:
    - file.inFolder("{{folder}}/1 Projects")
    - status == "Active"
properties:
  note.due:
    displayName: Due
views:
  - type: list
    name: Due first
    order:
      - file.name
      - due
    sort:
      - property: due
        direction: ASC
${F}

## Everything here

${F}pages
depth: 2
descriptions: false
${F}
`,
  '0 Inbox/Capture first, sort later.md': `---
captured: 2026-12-05
---
# Capture first, sort later

Drop anything here: a link, a quote, an idea for a project. Don't decide where it goes yet.

During your weekly review, give each note a home in Projects, Areas or Resources, or delete it.
`,
  '1 Projects/Launch the newsletter.md': `---
status: Active
area: "[[Writing]]"
due: 2026-12-20
---
# Launch the newsletter

## Goal

Send the first issue to fifty friends before the holidays.

## Tasks

- [x] Pick a name
- [x] Write the welcome email
- [ ] Draft the first issue
- [ ] Send it

## Notes

Keep issues short: one idea, one link, one question.
`,
  '1 Projects/Plant the spring garden.md': `---
status: Backlog
area: "[[Home life]]"
due: 2027-03-15
---
# Plant the spring garden

## Goal

Raised beds planted by mid March.

## Tasks

- [ ] Order seeds
- [ ] Build two beds
- [ ] Add compost
`,
  '1 Projects/Move savings to a better account.md': `---
status: Active
area: "[[Money]]"
due: 2026-12-31
---
# Move savings to a better account

## Tasks

- [x] Compare three banks
- [ ] Open the account
- [ ] Move the money
`,
  '1 Projects/Sleep by eleven for a month.md': `---
status: Active
area: "[[Health]]"
due: 2026-12-31
---
# Sleep by eleven for a month

## Tasks

- [x] Charge the phone outside the bedroom
- [ ] Ten nights in a row
- [ ] The whole month
`,
  '2 Areas/Health.md': `---
description: Sleep, movement and food. No end date.
---
# Health

What good looks like: seven hours of sleep, a long walk most days, cooking at home.

## Projects in this area

${F}base
filters:
  and:
    - file.hasLink(this.file)
    - file.hasProperty("status")
properties:
  note.status:
    displayName: Status
  note.due:
    displayName: Due
views:
  - type: table
    name: Projects
    order:
      - file.name
      - status
      - due
${F}
`,
  '2 Areas/Writing.md': `---
description: Writing in public, a little every week.
---
# Writing

What good looks like: something published every two weeks.

## Projects in this area

${F}base
filters:
  and:
    - file.hasLink(this.file)
    - file.hasProperty("status")
properties:
  note.status:
    displayName: Status
  note.due:
    displayName: Due
views:
  - type: table
    name: Projects
    order:
      - file.name
      - status
      - due
${F}
`,
  '2 Areas/Money.md': `---
description: Spending, saving and the yearly taxes.
---
# Money

What good looks like: three months of costs saved, bills paid on time.

## Projects in this area

${F}base
filters:
  and:
    - file.hasLink(this.file)
    - file.hasProperty("status")
properties:
  note.status:
    displayName: Status
  note.due:
    displayName: Due
views:
  - type: table
    name: Projects
    order:
      - file.name
      - status
      - due
${F}
`,
  '2 Areas/Home life.md': `---
description: The house, the garden and the people in it.
---
# Home life

## Projects in this area

${F}base
filters:
  and:
    - file.hasLink(this.file)
    - file.hasProperty("status")
properties:
  note.status:
    displayName: Status
  note.due:
    displayName: Due
views:
  - type: table
    name: Projects
    order:
      - file.name
      - status
      - due
${F}
`,
  '3 Resources/Sourdough.md': `---
tags: [cooking]
---
# Sourdough

- Feed the starter the night before, equal weights of flour and water.
- The dough is ready when it has grown by half and jiggles.
- A cold night in the fridge makes the crust blister.
`,
  '3 Resources/Shortcuts I keep forgetting.md': `---
tags: [tools]
---
# Shortcuts I keep forgetting

| Keys | What it does |
| --- | --- |
| Ctrl K | Open the command palette |
| Ctrl Shift F | Search every note |
| Ctrl P | Jump to a note by name |
`,
  '4 Archive/Moved the blog.md': `---
status: Done
area: "[[Writing]]"
due: 2026-10-01
---
# Moved the blog

Done in September. Old links still work.
`,
  'Project board.base': `${inFolder('1 Projects')}properties:
  note.due:
    displayName: Due
  note.area:
    displayName: Area
  note.status:
    displayName: Status
views:
  - type: board
    name: Board
    template: "{{template:PARA project.md}}"
    groupBy:
      property: status
      direction: ASC
    order:
      - file.name
      - area
      - due
  - type: table
    name: By due date
    template: "{{template:PARA project.md}}"
    order:
      - file.name
      - status
      - area
      - due
    sort:
      - property: due
        direction: ASC
`,
  '@templates/PARA project.md': `---
status: Backlog
area: ""
due:
---
# {{title}}

## Goal

What does done look like?

## Tasks

- [ ]

## Notes
`,
}
