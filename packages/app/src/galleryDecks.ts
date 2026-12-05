/**
 * Example slide decks for the template gallery: how slides work, a pitch, a
 * quarterly review and a talk. Each is a plain note with `slides: true`, so they show every
 * slide layout and the components that read well on a slide. The pictures
 * are SVG files that go in the same folder.
 */

const HILLS = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" role="img" aria-label="Hills at dawn">
<rect width="1200" height="800" fill="#f3e9dc"/>
<circle cx="860" cy="300" r="120" fill="#f2b880"/>
<path d="M0 520 C 200 420 360 440 520 500 S 860 600 1200 470 V800 H0Z" fill="#9db4a0"/>
<path d="M0 600 C 240 520 420 560 640 620 S 1000 700 1200 610 V800 H0Z" fill="#5f7f6b"/>
<path d="M0 690 C 300 640 560 680 800 720 S 1100 760 1200 730 V800 H0Z" fill="#3c5747"/>
<path d="M540 640 L600 560 L660 640Z M600 560 v-14" stroke="#f3e9dc" stroke-width="6" fill="none" stroke-linejoin="round"/>
</svg>
`

const MAP = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" role="img" aria-label="A trail on a map">
<rect width="1200" height="800" fill="#e7eef0"/>
<g fill="none" stroke="#c9d7db" stroke-width="3">
<path d="M80 700 C 200 600 180 480 320 420 S 520 360 560 240"/>
<path d="M160 760 C 300 660 300 540 460 480 S 700 400 760 260"/>
<path d="M300 790 C 460 700 480 600 640 540 S 900 460 980 300"/>
<path d="M520 800 C 660 720 700 640 860 600 S 1100 520 1180 380"/>
</g>
<path d="M180 660 C 300 600 380 560 470 500 S 640 360 760 330 S 960 260 1010 180" fill="none" stroke="#d9643a" stroke-width="10" stroke-linecap="round" stroke-dasharray="2 22"/>
<circle cx="180" cy="660" r="20" fill="#2f4858"/>
<circle cx="1010" cy="180" r="26" fill="#d9643a"/>
<circle cx="1010" cy="180" r="10" fill="#fff"/>
</svg>
`

const PAPER = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 800" role="img" aria-label="A stack of plain text files">
<rect width="1200" height="800" fill="#ecebf3"/>
<g transform="rotate(-6 600 400)">
<rect x="380" y="150" width="420" height="520" rx="24" fill="#d5d2e6"/>
</g>
<g transform="rotate(3 600 400)">
<rect x="400" y="140" width="420" height="520" rx="24" fill="#fff"/>
<g fill="#b9b5d3">
<rect x="450" y="210" width="220" height="22" rx="11"/>
<rect x="450" y="270" width="320" height="14" rx="7"/>
<rect x="450" y="304" width="290" height="14" rx="7"/>
<rect x="450" y="338" width="310" height="14" rx="7"/>
<rect x="450" y="398" width="160" height="18" rx="9"/>
<rect x="450" y="446" width="300" height="14" rx="7"/>
<rect x="450" y="480" width="250" height="14" rx="7"/>
</g>
<text x="450" y="600" font-family="ui-monospace, Menlo, monospace" font-size="40" fill="#6c63a6">.md</text>
</g>
</svg>
`

const PITCH = `---
slides: true
tags: [deck]
---
# Trailhead

Plan a hike in five minutes, not fifty

Note: Open with the story about the closed trail last spring. Keep it under a minute.

---

## The problem

- Trail info lives in ten tabs: maps, forums, weather, permits
- Half of it is out of date by the time you read it
- Planning a day hike takes most of an evening

![[Trailhead map.svg]]

Note: Ask the room who has turned back at a closed trailhead. Usually half the hands go up.

---

## What Trailhead does

1. Pick a trail and a date
2. It checks conditions, permits and weather for that day
3. You get one page to share with your group

Note: Demo here if the wifi holds. The backup is the video in the shared folder.

---

> Two people, two hours, one trail we'd never have found on our own.

Maya, beta tester in Colorado

---

## Traction

| | March | June | September |
| --- | ---: | ---: | ---: |
| Weekly planners | 1,200 | 4,800 | 13,500 |
| Trips shared | 640 | 3,100 | 9,900 |
| Paid groups | 0 | 85 | 410 |

Note: September is before the fall push. Paid groups pay $6 a month.

---

## Growth since launch

\`\`\`chart
type: line
labels: [Mar, Apr, May, Jun, Jul, Aug, Sep]
series:
  - title: Weekly planners (thousands)
    data: [1.2, 1.9, 3.1, 4.8, 7.2, 10.1, 13.5]
\`\`\`

---

## The ask

We're raising **$1.5M** to grow to every national forest in the US.

- 18 months of runway
- Two engineers and one trail data lead
- Partnerships with three park services

![[Trailhead hills.svg]]

---

# Thank you

hello@trailhead.example

Note: Leave this up during questions.
`

const REVIEW = `---
slides: true
tags: [deck]
---
# Q3 review

Growth team, July to September

---

## Highlights

- Signups up **38%** on last quarter
- Onboarding finished by 71% of new teams, from 52%
- One goal met, two close

> [!tip] Biggest win
> The new import flow halved the time to a first shared page.

Note: Call out Priya and Sam for the import flow.

---

## Goals

\`\`\`progress
label: Signups (thousands)
value: 38.6
max: 40
\`\`\`

\`\`\`progress
label: Teams that finish onboarding (%)
value: 71
max: 100
\`\`\`

\`\`\`progress
label: Paid conversion (%, goal 6)
value: 4.8
max: 6
\`\`\`

---

## Signups by month

\`\`\`chart
type: bar
labels: [Jul, Aug, Sep]
series:
  - title: Last year
    data: [8200, 9100, 9800]
  - title: This year
    data: [11900, 13800, 15500]
\`\`\`

Note: September includes the back to school campaign.

---

## Where signups come from

\`\`\`chart
type: pie
labels: [Search, Word of mouth, Social, Partners]
series:
  - title: Share
    data: [41, 33, 16, 10]
\`\`\`

---

## What we missed

> [!warning] Paid conversion is behind
> Teams wait for the free trial to end before they invite anyone, so they never see the shared features.

- Move invites into onboarding
- Show the team plan at the third shared page

---

## Next quarter

| Goal | Target | Owner |
| --- | --- | --- |
| Paid conversion | 6% | Sam |
| Team invites in week one | 50% | Priya |
| Time to first shared page | Under 5 min | Jordan |

---

# Questions
`

const TALK = `---
slides: true
tags: [deck, talk]
---
# Notes that outlive their apps

Why plain text is the safest place for your ideas

---

## Every app ends

- Your notes app will be sold, shut down or redesigned
- What survives is whatever format your words are in
- Plain text has outlasted every app that ever read it

![[Plain text.svg]]

---

> The best format is the one you can still open in twenty years.

---

## A note is just a file

\`\`\`markdown
---
tags: [idea]
---
# Garden plan

Plant the [[Tomatoes]] after the last frost.
\`\`\`

Any editor can open it. Any script can read it.

---

## Your notes, your tools

\`\`\`js
// Every open task across a folder of notes
for (const file of notes) {
  for (const line of file.text.split('\\n')) {
    if (line.startsWith('- [ ]')) console.log(file.name, line)
  }
}
\`\`\`

---

## How a note travels

\`\`\`mermaid
flowchart LR
  A[You write] --> B[Plain file]
  B --> C[Sync]
  B --> D[Website]
  B --> E[Slides]
\`\`\`

---

## Links compound

With $n$ notes there are

$$\\frac{n(n-1)}{2}$$

possible links between them. A hundred notes can hold almost five thousand connections.

---

# Thank you

Slides are a note too. Open this one to see how it's made.
`

const GUIDE = `---
slides: true
tags: [deck]
---
# How slides work

Any note can be a deck. This one is.

Note: Speaker notes look like this. Only you see them, in the presenter. Press N there to show them.

---

## Three rules

1. Put \`slides: true\` in the note's properties
2. A line with only \`---\` starts the next slide
3. A line starting with \`Note:\` starts speaker notes

---

## What it looks like

\`\`\`markdown
## The problem

- Trail info lives in ten tabs
- Half of it is out of date

Note: Ask who has turned back at a closed trail.

---

## What we built
\`\`\`

---

## Layouts pick themselves

- Only a heading and a line: a **title** slide
- Words and one picture: a **split** slide
- Only a quote: a **quote** slide
- Anything else: a **content** slide

![[Trailhead hills.svg]]

---

> One idea per slide. Say the rest out loud.

The rule of thumb for every deck

---

## How much fits

- 3 to 6 bullets, or 40 to 60 words
- One chart, table, picture or diagram
- Text shrinks to fit, down to about half size
- Past that, the Slides panel says so and offers **Split**

Note: The Slides panel is in the right panel. It shows every slide and marks the one you're editing.

---

## Present, publish, export

| Do this | Where |
| --- | --- |
| Present | Present in the top bar, or the Slides panel |
| Jump to any slide | G, or press the slide number |
| Publish | Add the folder to a site in Publish |
| PowerPoint or PDF | The note menu |

---

## Ask an assistant

Connected to your vault through Hatch's MCP server, an assistant can read the slides guide and turn any page into a deck.

> "Turn my Q3 notes into a ten slide deck"

---

# Your turn

Copy this note, change the words, press Present.
`

export const DECK_FILES: Record<string, string> = {
  'How slides work.md': GUIDE,
  'Product pitch.md': PITCH,
  'Quarterly review.md': REVIEW,
  'Plain text talk.md': TALK,
  'Trailhead hills.svg': HILLS,
  'Trailhead map.svg': MAP,
  'Plain text.svg': PAPER,
}
