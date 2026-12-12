import { F, inFolder } from './shared.ts'

// Two weeks of check-ins, ending today: [days from today, walk, read, write, stretch].
// Walk is on a run and done today, read is done up to yesterday, write missed
// yesterday (so it asks not to miss twice), stretch started a week ago
const LOG: [number, boolean, boolean, boolean, boolean][] = [
  [-13, true, false, true, false],
  [-12, true, true, true, false],
  [-11, true, true, true, false],
  [-10, true, false, false, false],
  [-9, true, true, true, false],
  [-8, true, true, true, false],
  [-7, true, true, true, false],
  [-6, false, true, true, true],
  [-5, true, true, true, true],
  [-4, true, true, true, false],
  [-3, true, true, true, true],
  [-2, true, true, true, true],
  [-1, true, true, false, true],
  [0, true, false, false, true],
]

const DAY_NOTES: Record<number, string> = {
  [-6]: 'Rained all lunch. Read on the train instead.\n',
  [-4]: 'Skipped the stretch. Kettle was already on when I remembered.\n',
  [-1]: 'Overslept and went straight to work. No writing.\n',
}

const days = Object.fromEntries(
  LOG.map(([n, walk, read, write, stretch]) => [
    `Days/{{day:${n}}}.md`,
    `---
date: {{day:${n}}}
walk: ${walk}
read: ${read}
write: ${write}
stretch: ${stretch}
log: "[[Check-ins.base]]"
---
# {{day:${n}:dddd, MMMM D}}

${DAY_NOTES[n] ?? ''}`,
  ]),
)

/** A habit's plan: when and where, what it follows, and the smallest version */
const habit = (o: { box: string; when: string; after: string; smallest: string; title: string; who: string; obvious: string; attractive: string; easy: string; satisfying: string }) => `---
when: ${JSON.stringify(o.when)}
after: ${o.after}
smallest: ${o.smallest}
checkbox: ${o.box}
log: "[[Check-ins.base]]"
---
# ${o.title}

${o.who}

## Make it obvious

${o.obvious}

## Make it attractive

${o.attractive}

## Make it easy

${o.easy}

## Make it satisfying

${o.satisfying}
`

// Habit system: decide who you're becoming, design a few habits so they're
// easy to start, check in daily, and keep streaks going by never missing twice
export const HABIT_SYSTEM: Record<string, string> = {
  'Start here.md': `# Habit system

A workbook for building a few good habits: pick them, make each one easy to start, and see which ones stick. The habits and two weeks of check-ins below are examples. Edit them or delete them.

## Your habits

![[My habits.base#Streaks]]

**Streak** counts the days in a row up to today, or up to yesterday if today isn't ticked yet. **Best** is the longest run so far. **7 days** is how many of the last seven days were ticked.

When a habit says **Don't miss twice**, do its two-minute version today. Missing one day is normal. Two misses in a row is usually where a habit stops.

## Today's check-in

![[Check-ins.base#Last 7 days]]

No row for today yet? Press New, then tick its boxes. Each day is a note in the Days folder, where you can add a line about it.

## How it works

${F}steps
step: Decide who you're becoming
Write it in [[Identity]]. Every habit below should back it up.

step: Notice what you do now
Go through an ordinary day in the [[Scorecard]] and mark each habit as helping, hurting or neither.

step: Plan one habit at a time
Open a habit above and fill in when and where you'll do it, what it follows, and a version that takes two minutes.

step: Check in every day
Tick today's boxes in the check-in. Each habit's streak updates on its own.

step: Look back every week
Once a week, press New in the reviews list and answer its questions.
${F}

## Habits to break

To stop a habit, turn the same plan upside down. See [[Scorecard#Break a minus|Break a minus]] in the scorecard.

## Reviews

![[Reviews.base]]

At the end of the year, make a note from the [[Habit year review]] template.

## Add a habit

1. Press New under [[My habits.base|Your habits]] and fill in its plan.
2. Give it a one-word \`checkbox\` name, like \`floss\`.
3. Open the [[Habit check-in]] template and add that word as a Checkbox property, left unticked.
4. Add the same property to today's check-in, or press New if today has no row yet.
5. Open [[Check-ins.base|Check-ins]], open **Properties** (the grid icon on phones) and pick the new property under **Add a property**, in each table view.

Leave the \`log\` property on habits and check-ins as it is. It's how streaks find your check-ins.

Keep it to a few. Start a new habit once the last one feels automatic.
`,
  'Identity.md': `# Who I'm becoming

A habit lasts longer when it fits who you want to be. Write a few lines about that person. Each habit is evidence for it.

## I am someone who

- moves every day
- reads before sleeping, not scrolling
- writes before the day starts
- looks after their body before it complains

## Habits that back this up

Each box you tick in the check-in backs this up.

${F}base
filters:
  and:
    - file.inFolder("{{folder}}/Habits")
    - file.ext == "md"
properties:
  file.name:
    displayName: Habit
  note.after:
    displayName: After I
  note.smallest:
    displayName: Smallest version
views:
  - type: table
    name: Habits
    order:
      - file.name
      - after
      - smallest
${F}
`,
  'Scorecard.md': `# Habits scorecard

Before changing anything, notice what you already do. Go through an ordinary weekday from waking up to sleep and list every habit as it comes, even the small ones. Then score each one:

- **+** helps the person in [[Identity]]
- **−** works against them
- **=** neither

Don't fix anything yet. Just notice.

| When | Habit | Score |
| --- | --- | --- |
| 7:00 | Wake up | = |
| 7:01 | Check my phone in bed | − |
| 7:20 | Shower | = |
| 7:35 | Put the kettle on | = |
| 7:36 | Stretch while it boils | + |
| 7:45 | Write three lines with coffee | + |
| 8:15 | Music on the commute | = |
| 10:30 | Cookies with the second coffee | − |
| 12:30 | Eat lunch at my desk | − |
| 12:50 | Walk around the block | + |
| 18:30 | Cook dinner | + |
| 20:00 | Watch one more episode than planned | − |
| 22:30 | Read in bed | + |
| 23:00 | Scroll with the light off | − |

## What stands out

Two of the five minuses are the phone in bed. Break that one first.

## Break a minus

A good habit gets easier when it's obvious, attractive, easy and satisfying. To stop a bad one, flip each of those around.

| To build a habit | To break one |
| --- | --- |
| Make it obvious | Make it invisible |
| Make it attractive | Make it unattractive |
| Make it easy | Make it difficult |
| Make it satisfying | Make it unsatisfying |

### Example: scrolling in bed

**Make it invisible.** Charge the phone in the kitchen. Put a book on the pillow instead.

**Make it unattractive.** Write down what the last hour of scrolling cost: sleep, a slow morning, nothing remembered.

**Make it difficult.** Log out of the two apps I scroll most. Set the phone to go grey at 22:00.

**Make it unsatisfying.** Tell a friend. Every night I scroll past 23:00, I owe them a coffee.

### Your turn

**Habit to break:**

**Make it invisible.**

**Make it unattractive.**

**Make it difficult.**

**Make it unsatisfying.**
`,
  'Habits/Walk.md': habit({
    box: 'walk',
    when: '12:50, around the block by the office',
    after: 'finish lunch',
    smallest: 'Walk to the corner and back',
    title: 'Walk',
    who: 'I move every day, even on busy ones.',
    obvious: 'Shoes and a jacket live under my desk. When I put the plate away, I stand up.',
    attractive: 'I save my favorite podcast for the walk. On Tuesdays I walk with Sam.',
    easy: "The two-minute version is the corner and back. Most days, once I'm outside, I keep going.",
    satisfying: 'Tick the box when I sit back down. Watch the streak grow.',
  }),
  'Habits/Read.md': habit({
    box: 'read',
    when: '22:30, in bed',
    after: 'plug in my phone in the kitchen',
    smallest: 'Read one page',
    title: 'Read',
    who: 'I end the day with a book.',
    obvious: 'The book sits on my pillow. The phone stays in the kitchen.',
    attractive: 'Keep a list of books I am excited about, so the next one is always ready.',
    easy: 'One page counts. Fall asleep after it if I need to.',
    satisfying: "Tick the box before sleep, or tick yesterday's row in the morning.",
  }),
  'Habits/Write.md': habit({
    box: 'write',
    when: '7:45, at the kitchen table',
    after: 'pour my first coffee',
    smallest: 'Write one line',
    title: 'Write',
    who: 'I write before I check anything.',
    obvious: 'The notebook and pen sit next to the coffee machine.',
    attractive: 'Only the good coffee, and only while writing.',
    easy: 'Three lines, no rules. One line on a rushed day.',
    satisfying: 'Tick the box. Once a month, read the old pages back.',
  }),
  'Habits/Stretch.md': habit({
    box: 'stretch',
    when: '7:35, in the kitchen',
    after: 'switch the kettle on',
    smallest: 'Touch my toes once',
    title: 'Stretch',
    who: 'I look after my body before it has to complain.',
    obvious: 'A sticky note on the kettle: stretch.',
    attractive: 'It fills a wait that was wasted anyway.',
    easy: 'Three stretches, done by the time the water boils.',
    satisfying: 'Tick the box with the first sip.',
  }),
  ...days,
  'Reviews/Week to {{day:-1:MMMM D}}.md': `---
date: {{day:-1}}
---
# Week to {{day:-1:MMMM D}}

## What worked

Reading went seven for seven. The book on the pillow does the work.

## What broke, and why

Stretching slipped on {{day:-4:dddd}}. The kettle was already on before I remembered, so I missed the reminder. Writing slipped on {{day:-1:dddd}} after I overslept.

## Did I miss anything twice?

No. Writing comes first thing tomorrow, even if it's one line.

## One change for next week

Put the sticky note on the tap, not the kettle, so I see it before filling it.

## Am I acting more like the person I want to be?

More than last week. Reading at night feels normal now.
`,
  'My habits.base': `${inFolder('Habits')}formulas:
  ago: file(note.log).backlinks.map(value.asFile()).filter(value.properties.date && value.properties[note.checkbox] == true).map((today() - date(value.properties.date)).days).filter(value >= 0).unique().sort()
  streak: formula.ago.filter(value >= if(formula.ago.contains(0), 0, 1)).filter(value == index + if(formula.ago.contains(0), 0, 1)).length
  best: formula.ago.reduce([if(value == acc[2] + 1, acc[0] + 1, 1), max(acc[1], if(value == acc[2] + 1, acc[0] + 1, 1)), value], [0, 0, -9])[1]
  week: formula.ago.filter(value >= if(formula.ago.contains(0), 0, 1) && value < if(formula.ago.contains(0), 7, 8)).length + " of 7"
  status: if(formula.ago.length == 0, "Not started", if(formula.ago[0] == 0, "Done today", if(formula.ago[0] == 1, "Not yet today", if(formula.ago[0] == 2, "Don't miss twice", "Missed " + (formula.ago[0] - 1) + " days"))))
properties:
  file.name:
    displayName: Habit
  formula.status:
    displayName: Today
  formula.streak:
    displayName: Streak
  formula.best:
    displayName: Best
  formula.week:
    displayName: 7 days
  note.when:
    displayName: When and where
  note.after:
    displayName: After I
  note.smallest:
    displayName: Smallest version
views:
  - type: table
    name: Streaks
    template: "{{template:Habit.md}}"
    sort:
      - property: file.name
        direction: ASC
    order:
      - file.name
      - formula.status
      - formula.streak
      - formula.week
      - formula.best
  - type: table
    name: Plans
    template: "{{template:Habit.md}}"
    sort:
      - property: file.name
        direction: ASC
    order:
      - file.name
      - when
      - after
      - smallest
`,
  'Check-ins.base': `${inFolder('Days')}formulas:
  day: date(date).format("ddd, MMM D")
  done: file.properties.values().filter(value == true).length
properties:
  note.walk:
    displayName: Walk
  note.read:
    displayName: Read
  note.write:
    displayName: Write
  note.stretch:
    displayName: Stretch
  formula.day:
    displayName: Day
  formula.done:
    displayName: Done
views:
  - type: table
    name: Last 7 days
    template: "{{template:Habit check-in.md}}"
    limit: 7
    order:
      - formula.day
      - walk
      - read
      - write
      - stretch
      - formula.done
    sort:
      - property: date
        direction: DESC
    summaries:
      walk: Checked
      read: Checked
      write: Checked
      stretch: Checked
  - type: table
    name: All days
    template: "{{template:Habit check-in.md}}"
    order:
      - formula.day
      - walk
      - read
      - write
      - stretch
      - formula.done
    sort:
      - property: date
        direction: DESC
    summaries:
      walk: Checked
      read: Checked
      write: Checked
      stretch: Checked
      formula.done: Average
  - type: chart
    name: Per day
    chart: bar
    x: date
    y: formula.done
    aggregate: sum
    title: Habits done each day
`,
  'Reviews.base': `${inFolder('Reviews')}properties:
  file.name:
    displayName: Review
  note.date:
    displayName: Date
views:
  - type: table
    name: Newest first
    template: "{{template:Habit week review.md}}"
    order:
      - file.name
      - date
    sort:
      - property: date
        direction: DESC
`,
  '@templates/Habit.md': `---
when: ""
after: ""
smallest: ""
checkbox: ""
log: "[[Check-ins.base]]"
---
# {{title}}

Who does this habit make me?

## Make it obvious

Where will I see the cue? What can I set out ahead of time?

## Make it attractive

What could I pair it with that I already enjoy?

## Make it easy

What gets in the way, and how do I remove it? What's the two-minute version?

## Make it satisfying

How will I mark that it's done?
`,
  '@templates/Habit check-in.md': `---
date: {{date}}
walk: false
read: false
write: false
stretch: false
log: "[[Check-ins.base]]"
---
# {{date:dddd, MMMM D}}
`,
  '@templates/Habit week review.md': `---
date: {{date}}
---
# Week of {{date:MMMM D}}

## What worked

## What broke, and why

Was the cue missing, was it too hard, or did it stop feeling worth it?

## Did I miss anything twice?

## One change for next week

Make it smaller, move the reminder, or pair it with something I already do.

## Am I acting more like the person I want to be?
`,
  '@templates/Habit year review.md': `---
date: {{date}}
---
# {{date:YYYY}} in habits

## Habits that became automatic

## Habits I dropped, and what got in the way

## What I value most right now

## Did I live like the person I want to be?

## Habits for next year
`,
}
