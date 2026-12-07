import { joinPath, type Vault } from '@hatch/vault'
import { DECK_FILES } from './galleryDecks.ts'
import { FOCUS } from './gallerySetups/focus.ts'
import { JOURNAL } from './gallerySetups/journal.ts'
import { SECOND_BRAIN } from './gallerySetups/secondBrain.ts'
import { STUDENT } from './gallerySetups/student.ts'
import { ZETTELKASTEN } from './gallerySetups/zettelkasten.ts'
import type { FeatureId } from './features.ts'
import { readTemplateSettings } from './templates.ts'

/**
 * The template gallery: ready-made templates and collections. Adding one
 * copies plain files into the vault. Nothing is linked back here, so a
 * person can change or delete them freely.
 *
 * File paths starting with `@templates/` go in the vault's templates folder.
 * The rest go in a new folder named after the item.
 */

export type GalleryCategory = 'Setups' | 'Work' | 'Personal' | 'Planning' | 'Writing'

export interface GalleryItem {
  id: string
  title: string
  description: string
  category: GalleryCategory
  /** What it adds, in a few words, for the card */
  kind: 'Setup' | 'Template' | 'Collection' | 'Page' | 'Slides'
  /** The file opened after adding */
  open: string
  files: Record<string, string>
}

/** The feature an item needs to be of use (Settings, Features). The gallery leaves it out while that's off */
export function galleryFeature(item: GalleryItem): FeatureId | null {
  if (item.kind === 'Slides') return 'slides'
  if (item.kind === 'Collection' || item.kind === 'Setup') return 'collections'
  // A page with a form only takes replies on a published site
  if (item.id === 'contact-page') return 'publish'
  return null
}

/** What an item adds, for the gallery's detail panel. A setup's folders show as one line each, with how many notes they hold */
export function addsList(item: GalleryItem): { icon: 'base' | 'file' | 'folder'; label: string }[] {
  const out: { icon: 'base' | 'file' | 'folder'; label: string }[] = []
  const folders = new Map<string, number>()
  for (const f of Object.keys(item.files)) {
    if (f.startsWith('@templates/')) continue
    const slash = f.indexOf('/')
    if (item.kind === 'Setup' && slash > 0) folders.set(f.slice(0, slash), (folders.get(f.slice(0, slash)) ?? 0) + 1)
    else
      out.push({
        icon: f.endsWith('.base') ? 'base' : 'file',
        label: f.replace(/\.(md|base)$/, ''),
      })
  }
  for (const [name, n] of folders)
    out.push({
      icon: 'folder',
      label: `${name.replace(/^\d+ /, '')}, ${n} ${n === 1 ? 'note' : 'notes'}`,
    })
  for (const f of Object.keys(item.files))
    if (f.startsWith('@templates/'))
      out.push({
        icon: 'file',
        label: `Templates / ${f.slice(11).replace(/\.md$/, '')}`,
      })
  return out
}

/** What an item adds, in one line for a phone, where the list doesn't fit: "Adds 13 notes, 2 collections and 2 templates" */
export function addsSummary(item: GalleryItem): string {
  const paths = Object.keys(item.files)
  const count = (n: number, one: string) => (n ? [`${n} ${one}${n === 1 ? '' : 's'}`] : [])
  const parts = [
    ...count(paths.filter((p) => !p.startsWith('@templates/') && p.endsWith('.md')).length, 'note'),
    ...count(paths.filter((p) => p.endsWith('.base')).length, 'collection'),
    ...count(paths.filter((p) => p.startsWith('@templates/')).length, 'template'),
    ...count(paths.filter((p) => !p.endsWith('.md') && !p.endsWith('.base')).length, 'file'),
  ]
  return `Adds ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}`
}

const book = (title: string, author: string, status: string, rating: number | null, extra = '') =>
  `---\nauthor: ${author}\nstatus: ${status}\n${rating === null ? '' : `rating: ${rating}\n`}tags: [book]\n---\n${extra}`

export const GALLERY: GalleryItem[] = [
  {
    id: 'second-brain',
    title: 'Second brain',
    description: 'Projects, areas, resources and an archive, sorted by how soon you act on them. A home page shows what you are doing now.',
    category: 'Setups',
    kind: 'Setup',
    open: 'Start here.md',
    files: SECOND_BRAIN,
  },
  {
    id: 'goals-focus',
    title: 'Goals and focus',
    description: 'Goals with their to-dos, and a log of focus sessions that adds up the time you put into each one.',
    category: 'Setups',
    kind: 'Setup',
    open: 'Start here.md',
    files: FOCUS,
  },
  {
    id: 'zettelkasten',
    title: 'Zettelkasten',
    description: 'Quick notes become lasting ones in your own words, linked to each other, with maps that tie a topic together.',
    category: 'Setups',
    kind: 'Setup',
    open: 'Start here.md',
    files: ZETTELKASTEN,
  },
  {
    id: 'journal',
    title: 'Daily journal',
    description: 'A short entry a day with mood, energy and sleep, a calendar of the days you wrote, and a monthly review.',
    category: 'Setups',
    kind: 'Setup',
    open: 'Start here.md',
    files: JOURNAL,
  },
  {
    id: 'student',
    title: 'Student planner',
    description: 'Courses, assignments on a board and a calendar, and lecture notes that show up on their course.',
    category: 'Setups',
    kind: 'Setup',
    open: 'Start here.md',
    files: STUDENT,
  },
  {
    id: 'meeting',
    title: 'Meeting notes',
    description: 'Who was there, what was decided and what happens next.',
    category: 'Work',
    kind: 'Template',
    open: '@templates/Meeting.md',
    files: {
      '@templates/Meeting.md': '---\ndate: "{{date}}"\nattendees: []\ntags: [meeting]\n---\n# {{title}}\n\n## Agenda\n\n- \n\n## Notes\n\n## Decisions\n\n- \n\n## Next steps\n\n- [ ] \n',
    },
  },
  {
    id: 'one-on-one',
    title: '1:1',
    description: 'A running agenda for one-on-ones, with wins, blockers and follow-ups.',
    category: 'Work',
    kind: 'Template',
    open: '@templates/1-1.md',
    files: {
      '@templates/1-1.md':
        '---\ndate: "{{date}}"\nwith: ""\ntags: [one-on-one]\n---\n# 1:1, {{date:MMM D}}\n\n## Their topics\n\n- \n\n## My topics\n\n- \n\n## Wins since last time\n\n## Blockers\n\n## Follow-ups\n\n- [ ] \n',
    },
  },
  {
    id: 'decision',
    title: 'Decision record',
    description: 'Write down a decision, the options and why you chose one. Future you will thank you.',
    category: 'Work',
    kind: 'Template',
    open: '@templates/Decision.md',
    files: {
      '@templates/Decision.md':
        '---\ndate: "{{date}}"\nstatus: proposed\ntags: [decision]\n---\n# {{title}}\n\n## Context\n\nWhat is the problem, and why now?\n\n## Options\n\n1. \n2. \n\n## Decision\n\n## Consequences\n\nWhat gets easier, and what gets harder?\n',
    },
  },
  {
    id: 'postmortem',
    title: 'Incident review',
    description: 'A blameless write-up: timeline, impact, causes and follow-up work.',
    category: 'Work',
    kind: 'Template',
    open: '@templates/Incident review.md',
    files: {
      '@templates/Incident review.md':
        '---\ndate: "{{date}}"\nseverity: \nstatus: draft\ntags: [incident]\n---\n# {{title}}\n\n## Summary\n\n## Impact\n\n## Timeline\n\n| Time | What happened |\n| --- | --- |\n| {{time}} | |\n\n## Causes\n\n## What went well\n\n## Follow-ups\n\n- [ ] \n',
    },
  },
  {
    id: 'projects',
    title: 'Project board',
    description: 'Projects on a board by status, with a table view and a template for new ones.',
    category: 'Planning',
    kind: 'Collection',
    open: 'Projects.base',
    files: {
      'Projects.base':
        'filters:\n  and:\n    - file.inFolder("{{folder}}")\n    - file.ext == "md"\nproperties:\n  note.due:\n    displayName: Due\nviews:\n  - type: board\n    name: Board\n    template: "{{template:Project.md}}"\n    groupBy:\n      property: status\n      direction: ASC\n    order:\n      - file.name\n      - owner\n      - due\n  - type: table\n    name: All projects\n    template: "{{template:Project.md}}"\n    order:\n      - file.name\n      - status\n      - owner\n      - due\n    sort:\n      - property: due\n        direction: ASC\n',
      'Website refresh.md':
        '---\nstatus: doing\nowner: Sam\ndue: 2026-12-15\n---\n# Website refresh\n\n## Goal\n\nA faster home page with clearer pricing.\n\n## Tasks\n\n- [x] Audit the current pages\n- [ ] New pricing table\n- [ ] Launch\n',
      'Hiring plan.md': '---\nstatus: todo\nowner: Priya\ndue: 2027-01-10\n---\n# Hiring plan\n\n- [ ] Write the role\n- [ ] Pick interviewers\n',
      'Q4 report.md': '---\nstatus: done\nowner: Sam\ndue: 2026-11-20\n---\n# Q4 report\n\nShipped.\n',
      '@templates/Project.md': '---\nstatus: todo\nowner: ""\ndue: \n---\n# {{title}}\n\n## Goal\n\n## Tasks\n\n- [ ] \n\n## Notes\n',
    },
  },
  {
    id: 'reading',
    title: 'Reading list',
    description: 'Books you want to read, are reading and have finished, with ratings.',
    category: 'Personal',
    kind: 'Collection',
    open: 'Reading list.base',
    files: {
      'Reading list.base':
        'filters:\n  and:\n    - file.inFolder("{{folder}}")\n    - file.ext == "md"\nviews:\n  - type: board\n    name: Shelf\n    template: "{{template:Book.md}}"\n    groupBy:\n      property: status\n      direction: ASC\n    order:\n      - file.name\n      - author\n      - rating\n  - type: table\n    name: All books\n    template: "{{template:Book.md}}"\n    order:\n      - file.name\n      - author\n      - status\n      - rating\n    sort:\n      - property: rating\n        direction: DESC\n',
      'Piranesi.md': book('Piranesi', 'Susanna Clarke', 'finished', 5, '# Piranesi\n\nA house of endless halls and tides. Read it slowly.\n'),
      'Project Hail Mary.md': book('Project Hail Mary', 'Andy Weir', 'reading', null, '# Project Hail Mary\n\n## Notes\n\n'),
      'The Left Hand of Darkness.md': book('The Left Hand of Darkness', 'Ursula K. Le Guin', 'to read', null, ''),
      '@templates/Book.md': '---\nauthor: ""\nstatus: to read\nrating: \ntags: [book]\n---\n# {{title}}\n\n## Why I picked it\n\n## Notes\n\n## Favourite lines\n',
    },
  },
  {
    id: 'crm',
    title: 'Contacts',
    description: 'A simple CRM: people, companies and when you last spoke.',
    category: 'Work',
    kind: 'Collection',
    open: 'Contacts.base',
    files: {
      'Contacts.base':
        'filters:\n  and:\n    - file.inFolder("{{folder}}")\n    - file.ext == "md"\nformulas:\n  quiet: if(last_contact, (today() - date(last_contact)).days, "")\nproperties:\n  formula.quiet:\n    displayName: Days since we spoke\n  note.last_contact:\n    displayName: Last contact\nviews:\n  - type: table\n    name: Everyone\n    template: "{{template:Contact.md}}"\n    order:\n      - file.name\n      - company\n      - role\n      - last_contact\n      - formula.quiet\n    sort:\n      - property: last_contact\n        direction: ASC\n  - type: board\n    name: By stage\n    template: "{{template:Contact.md}}"\n    groupBy:\n      property: stage\n      direction: ASC\n    order:\n      - file.name\n      - company\n',
      'Dana Reyes.md':
        '---\ncompany: Northwind\nrole: Head of Ops\nstage: talking\nlast_contact: 2026-11-02\nemail: dana@example.com\n---\n# Dana Reyes\n\n- Met at the November meetup.\n- Interested in a pilot in Q1.\n',
      'Leo Park.md': '---\ncompany: Fabrikam\nrole: CTO\nstage: customer\nlast_contact: 2026-10-14\n---\n# Leo Park\n\n',
      '@templates/Contact.md': '---\ncompany: ""\nrole: ""\nstage: new\nlast_contact: {{date}}\nemail: ""\n---\n# {{title}}\n\n## How we met\n\n## Notes\n',
    },
  },
  {
    id: 'habits',
    title: 'Habit tracker',
    description: 'Tick off habits in each daily note. A table shows how the week went.',
    category: 'Personal',
    kind: 'Collection',
    open: 'Habits.base',
    files: {
      'Habits.base':
        'filters:\n  and:\n    - file.inFolder("{{folder}}")\n    - file.ext == "md"\nformulas:\n  done: (if(exercise, 1, 0) + if(read, 1, 0) + if(meditate, 1, 0))\nproperties:\n  formula.done:\n    displayName: Done (of 3)\nviews:\n  - type: table\n    name: This month\n    template: "{{template:Habit day.md}}"\n    order:\n      - file.name\n      - exercise\n      - read\n      - meditate\n      - formula.done\n    sort:\n      - property: file.name\n        direction: DESC\n    summaries:\n      formula.done: Average\n',
      '2026-11-27.md': '---\nexercise: true\nread: true\nmeditate: false\n---\n',
      '2026-11-28.md': '---\nexercise: false\nread: true\nmeditate: true\n---\n',
      '@templates/Habit day.md': '---\nexercise: false\nread: false\nmeditate: false\n---\n# {{date:dddd, MMM D}}\n\n',
    },
  },
  {
    id: 'content',
    title: 'Content calendar',
    description: 'Posts from idea to published, on a board, with publish dates.',
    category: 'Writing',
    kind: 'Collection',
    open: 'Content.base',
    files: {
      'Content.base':
        'filters:\n  and:\n    - file.inFolder("{{folder}}")\n    - file.ext == "md"\nviews:\n  - type: board\n    name: Pipeline\n    template: "{{template:Post.md}}"\n    groupBy:\n      property: stage\n      direction: ASC\n    order:\n      - file.name\n      - channel\n      - publish_on\n  - type: table\n    name: Schedule\n    template: "{{template:Post.md}}"\n    order:\n      - file.name\n      - stage\n      - channel\n      - publish_on\n    sort:\n      - property: publish_on\n        direction: ASC\n',
      'Why plain text lasts.md': '---\nstage: drafting\nchannel: blog\npublish_on: 2026-12-08\n---\n# Why plain text lasts\n\n',
      'Launch thread.md': '---\nstage: idea\nchannel: social\npublish_on: \n---\n# Launch thread\n\n',
      '@templates/Post.md': '---\nstage: idea\nchannel: blog\npublish_on: \n---\n# {{title}}\n\n## Hook\n\n## Outline\n\n- \n',
    },
  },
  {
    id: 'daily',
    title: 'Daily note',
    description: 'A short daily page: top three, schedule, notes and a line of reflection.',
    category: 'Personal',
    kind: 'Template',
    open: '@templates/Daily.md',
    files: {
      '@templates/Daily.md': '---\ndate: "{{date}}"\ntags: [daily]\n---\n# {{date:dddd, MMMM D}}\n\n## Top three\n\n- [ ] \n- [ ] \n- [ ] \n\n## Notes\n\n## One good thing\n\n',
    },
  },
  {
    id: 'weekly',
    title: 'Weekly review',
    description: 'Look back at the week and plan the next one, in fifteen minutes.',
    category: 'Planning',
    kind: 'Template',
    open: '@templates/Weekly review.md',
    files: {
      '@templates/Weekly review.md':
        '---\nweek: "{{date:gggg-[W]ww}}"\ntags: [review]\n---\n# Week {{date:w}}, {{date:YYYY}}\n\n## What went well\n\n## What didn\'t\n\n## Next week\n\n- [ ] \n- [ ] \n- [ ] \n',
    },
  },
  {
    id: 'goals',
    title: 'Goals',
    description: 'Yearly goals with progress bars you update as you go.',
    category: 'Planning',
    kind: 'Page',
    open: 'Goals.md',
    files: {
      'Goals.md':
        '# Goals\n\n```toc\ndepth: 2\n```\n\n## Health\n\n```progress\nlabel: Climb 50 days\nvalue: 12\nmax: 50\n```\n\n## Learning\n\n```progress\nlabel: Read 24 books\nvalue: 9\nmax: 24\n```\n\n## Work\n\n```progress\nlabel: Ship the new onboarding\nvalue: 40\n```\n\n## Check-ins\n\n```chart\ntype: line\ntitle: Books per month\nlabels: [Jul, Aug, Sep, Oct, Nov]\nseries:\n  - title: Books\n    data: [1, 3, 2, 2, 1]\n```\n',
    },
  },
  {
    id: 'trip',
    title: 'Trip planner',
    description: 'Packing list, plans by day and bookings, all on one page.',
    category: 'Personal',
    kind: 'Page',
    open: 'Trip.md',
    files: {
      'Trip.md':
        '---\nwhere: ""\nfrom: \nto: \n---\n# Trip\n\n```progress\nlabel: Packed\nvalue: 0\nmax: 10\n```\n\n## Plan\n\n```tabs\ntab: Day 1\n- Arrive, check in\n- Dinner nearby\ntab: Day 2\n- Morning hike\n- Afternoon free\ntab: Day 3\n- Pack and travel home\n```\n\n## Bookings\n\n| What | When | Confirmation |\n| --- | --- | --- |\n| Flight | | |\n| Stay | | |\n\n## Packing\n\n- [ ] Passport or ID\n- [ ] Chargers\n- [ ] Rain jacket\n- [ ] Walking shoes\n',
    },
  },
  {
    id: 'decks',
    title: 'Slide decks',
    description: 'How slides work, then a pitch, a quarterly review and a talk. Each is a note you can present, publish and export.',
    category: 'Work',
    kind: 'Slides',
    open: 'How slides work.md',
    files: DECK_FILES,
  },
  {
    id: 'contact-page',
    title: 'Contact form page',
    description: 'A page for your published site with a form. Replies arrive as notes.',
    category: 'Writing',
    kind: 'Page',
    open: 'Contact.md',
    files: {
      'Contact.md':
        "---\npublish: true\n---\n# Get in touch\n\nI read everything and reply within a couple of days.\n\n```form\ntitle: Say hello\nfolder: Inbox/Contact\nfields:\n  - Name*\n  - Email (email)*\n  - Topic (Work | Speaking | Something else)\n  - Message (long)*\nbutton: Send\nthanks: Thanks. I'll reply soon.\n```\n",
    },
  },
]

/** Where each file of an item would go, given the vault's templates folder and a free folder name */
export async function plan(vault: Vault, item: GalleryItem): Promise<{ files: [string, string][]; open: string }> {
  const { folder: templates } = await readTemplateSettings(vault)
  const needsFolder = Object.keys(item.files).some((p) => !p.startsWith('@templates/'))
  // Pages that are a single file go at the top of the vault; collections get their own folder
  const single = Object.keys(item.files).filter((p) => !p.startsWith('@templates/')).length === 1
  let folder = ''
  if (needsFolder && !single) {
    folder = item.title
    for (let i = 2; await vault.fs.exists(folder); i++) folder = `${item.title} ${i}`
  }
  const taken = new Set<string>()
  const free = async (path: string) => !taken.has(path) && !(await vault.fs.exists(path))
  const files: [string, string][] = []
  const where = new Map<string, string>()
  for (const [p, text] of Object.entries(item.files)) {
    let path = p.startsWith('@templates/') ? joinPath(templates, p.slice('@templates/'.length)) : joinPath(folder, p)
    // Never write over an existing file: add a number instead
    if (!(await free(path))) {
      const dot = path.lastIndexOf('.')
      for (let i = 2; ; i++) {
        const next = `${path.slice(0, dot)} ${i}${path.slice(dot)}`
        if (await free(next)) {
          path = next
          break
        }
      }
    }
    taken.add(path)
    where.set(p, path)
    files.push([path, text])
  }
  // Collections find their notes by folder, and so do collections inside a setup's notes. Templates keep their own {{...}}
  const isTemplate = new Set([...where].filter(([p]) => p.startsWith('@templates/')).map(([, to]) => to))
  const out = files.map(([path, text]): [string, string] => [
    path,
    path.endsWith('.base')
      ? text.replaceAll('{{folder}}', folder).replace(/\{\{template:([^}]+)\}\}/g, (_, t: string) => where.get(`@templates/${t}`) ?? '')
      : isTemplate.has(path)
        ? text
        : text.replaceAll('{{folder}}', folder),
  ])
  return { files: out, open: where.get(item.open)! }
}
