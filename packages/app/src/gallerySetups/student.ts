import { F, inFolder } from './shared.ts'

// Student planner: courses, assignments by due date and lecture notes
export const STUDENT: Record<string, string> = {
  'Start here.md': `# Student planner

Everything for this term in one place: what you're taking, what's due and what you learned.

${F}cards
cols: 3
items:
  - title: Courses
    text: Every class with its teacher, room and schedule.
    link: "[[Course list.base]]"
  - title: Assignments
    text: What's due, on a board and a calendar.
    link: "[[Assignment board.base]]"
  - title: Lectures
    text: Notes from class, listed on their course.
    link: "[[Cell signaling]]"
${F}

## Due soon

${F}base
filters:
  and:
    - file.inFolder("{{folder}}/Assignments")
    - status != "Submitted"
properties:
  note.course:
    displayName: Course
  note.due:
    displayName: Due
views:
  - type: table
    name: Not submitted yet
    order:
      - file.name
      - course
      - due
    sort:
      - property: due
        direction: ASC
${F}
`,
  'Courses/Biology 101.md': `---
teacher: Dr. Okafor
room: Science 204
schedule: Mon and Wed, 10:00
credits: 4
---
# Biology 101

## Assignments

${F}base
filters:
  and:
    - file.hasLink(this.file)
    - file.hasProperty("due")
properties:
  note.status:
    displayName: Status
  note.due:
    displayName: Due
views:
  - type: table
    name: By due date
    order:
      - file.name
      - status
      - due
    sort:
      - property: due
        direction: ASC
${F}

## Lectures

${F}base
filters:
  and:
    - file.hasLink(this.file)
    - file.hasProperty("lecture")
views:
  - type: list
    name: Newest first
    order:
      - file.name
    sort:
      - property: lecture
        direction: DESC
${F}
`,
  'Courses/Modern history.md': `---
teacher: Ms. Lindqvist
room: Hall B
schedule: Tue and Thu, 13:30
credits: 3
---
# Modern history

## Assignments

${F}base
filters:
  and:
    - file.hasLink(this.file)
    - file.hasProperty("due")
properties:
  note.status:
    displayName: Status
  note.due:
    displayName: Due
views:
  - type: table
    name: By due date
    order:
      - file.name
      - status
      - due
    sort:
      - property: due
        direction: ASC
${F}
`,
  'Assignments/Lab report on enzymes.md': `---
course: "[[Biology 101]]"
status: Started
due: 2026-12-10
weight: 15
---
# Lab report on enzymes

- [x] Write up the method
- [ ] Graph the results
- [ ] Discussion section
`,
  'Assignments/Essay on the printing press.md': `---
course: "[[Modern history]]"
status: Not started
due: 2026-12-16
weight: 25
---
# Essay on the printing press

Question: how did cheap printing change who could take part in politics?

## Outline

-
`,
  'Assignments/Cell biology quiz.md': `---
course: "[[Biology 101]]"
status: Submitted
due: 2026-12-01
weight: 5
---
# Cell biology quiz

Got 18 of 20. Review membrane transport.
`,
  'Lectures/Cell signaling.md': `---
course: "[[Biology 101]]"
lecture: 2026-12-03
---
# Cell signaling

## Key ideas

- Cells talk with chemical signals that fit receptors like keys.
- One signal can set off a chain of reactions inside the cell.

## Questions to ask

- Why do some signals act in seconds and others over days?
`,
  'Course list.base': `${inFolder('Courses')}properties:
  note.teacher:
    displayName: Teacher
  note.schedule:
    displayName: Schedule
  note.room:
    displayName: Room
  note.credits:
    displayName: Credits
views:
  - type: cards
    name: Courses
    order:
      - file.name
      - teacher
      - schedule
      - room
  - type: table
    name: Credits
    order:
      - file.name
      - teacher
      - credits
    summaries:
      credits: Sum
`,
  'Assignment board.base': `${inFolder('Assignments')}properties:
  note.due:
    displayName: Due
  note.weight:
    displayName: Weight (%)
  note.course:
    displayName: Course
  note.status:
    displayName: Status
views:
  - type: board
    name: Board
    template: "{{template:Assignment.md}}"
    groupBy:
      property: status
      direction: ASC
    order:
      - file.name
      - course
      - due
  - type: table
    name: By due date
    template: "{{template:Assignment.md}}"
    order:
      - file.name
      - course
      - status
      - due
      - weight
    sort:
      - property: due
        direction: ASC
  - type: calendar
    name: Calendar
    template: "{{template:Assignment.md}}"
    date: due
`,
  '@templates/Assignment.md': `---
course: ""
status: Not started
due:
weight:
---
# {{title}}

- [ ]
`,
  '@templates/Lecture.md': `---
course: ""
lecture: {{date}}
---
# {{title}}

## Key ideas

-

## Questions to ask

-
`,
}
