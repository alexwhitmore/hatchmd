import { DEFAULT_SITE, type SiteConfig, type SiteKind, writeSiteConfig } from '@hatch/publish'
import { DEFAULT_RETENTION } from './retention.ts'
import type { Vault } from '@hatch/vault'

/**
 * Ready sites: what someone picks when they first open Publish. Each kit sets
 * the kind of site and, if they ask for it, writes a few example notes into a
 * new folder so there's something to publish right away. It never touches a
 * note that's already there.
 */
export interface SiteKit {
  id: 'blog' | 'newsletter' | 'portfolio' | 'docs'
  kind: SiteKind
  title: string
  description: string
  /** The folder the example notes go in */
  folder: string
  /** Turns on the subscribe form */
  newsletter?: boolean
  /** Example notes, by path inside the folder */
  notes(today: string, title: string): Record<string, string>
}

/** The docs kit: a small product's docs, showing what a docs page can hold */
const DOCS_NOTES = (title: string): Record<string, string> => ({
  'index.md': `---
description: Everything you need to set up ${title} and get the most from it.
---
# Introduction

Welcome to the ${title} docs. Start with the quickstart, or jump to a guide.

\`\`\`cards
cols: 2
items:
  - title: Quickstart
    text: Install it and make your first project in five minutes.
    link: "[[Quickstart]]"
  - title: Writing pages
    text: Steps, cards, tabs, callouts and code.
    link: "[[Writing pages]]"
  - title: Organizing the sidebar
    text: Folders become groups. Order them with one property.
    link: "[[Organizing the sidebar]]"
  - title: Configuration
    text: Every setting, with its default.
    link: "[[Configuration]]"
\`\`\`

> [!tip] These pages are examples
> Change them, delete them, or keep them as a guide to what a docs page can hold.
`,
  '1 Getting started/Quickstart.md': `---
order: 1
description: Install it and make your first project in five minutes.
---
# Quickstart

\`\`\`\`steps
step: Install the command line tool
Install it with npm. Other package managers are in [[Installation]].

\`\`\`sh
npm install -g example
\`\`\`

step: Make a project
Run this in an empty folder. It writes a config file you can change later.

\`\`\`sh
example init my-project
\`\`\`

step: Start it
\`\`\`sh
cd my-project && example dev
\`\`\`

Open http://localhost:3000 to see it.
\`\`\`\`

## Next steps

- Read [[Organizing the sidebar]] to arrange these pages.
- Look up every setting in [[Configuration]].
`,
  '1 Getting started/Installation.md': `---
order: 2
description: What you need, and how to update.
---
# Installation

## Requirements

- Node.js 20 or newer
- 200 MB of free disk space

> [!note]
> On Windows, run the commands in PowerShell.

## Install

\`\`\`\`tabs
tab: npm
\`\`\`sh
npm install -g example
\`\`\`
tab: pnpm
\`\`\`sh
pnpm add -g example
\`\`\`
tab: Homebrew
\`\`\`sh
brew install example
\`\`\`
\`\`\`\`

## Updating

\`\`\`sh
example upgrade
\`\`\`

> [!warning] Back up first
> Updating rewrites the config file. Keep a copy if you changed it by hand.
`,
  '2 Guides/Writing pages.md': `---
order: 1
description: Everything a docs page can hold, with the Markdown for each.
---
# Writing pages

Pages are plain Markdown notes. A few components make them read like real product docs.

## Callouts

> [!info]
> A note for the reader.

> [!tip] A useful tip
> Callouts take a title after their kind.

> [!danger] Careful
> For things that can't be undone.

## Code with a file name

\`\`\`js example.config.js
export default {
  name: 'my-project',
  port: 3000,
}
\`\`\`

## Code in several languages

\`\`\`\`tabs
tab: JavaScript
\`\`\`js
const res = await fetch('/api/projects')
\`\`\`
tab: Python
\`\`\`python
res = requests.get('/api/projects')
\`\`\`
tab: curl
\`\`\`sh
curl https://example.com/api/projects
\`\`\`
\`\`\`\`

## Questions that fold away

> [!faq]- Can I publish only some pages?
> Yes. Add publish: false to a page's properties to keep it off the site.
`,
  '2 Guides/Organizing the sidebar.md': `---
order: 2
description: Folders become groups, and one property sets the order.
---
# Organizing the sidebar

| You want | Do this |
| --- | --- |
| A group in the sidebar | Make a folder |
| Pages in your own order | Add an order property: 1, 2, 3 |
| A group in your own order | Start the folder name with a number, like "1 Getting started" |
| A page under the title | Add a description property |
| Sections as header tabs | Turn on tabs in Publish |

Folders inside a group fold open and shut.
`,
  '3 Reference/Configuration.md': `---
order: 1
description: Every setting in example.config.js.
---
# Configuration

## name

The project's name. Shown in the window title.

## port

Where the dev server listens. Default: 3000.

## plugins

A list of plugins to load, in order.
`,
})

const about = (title: string) => `# About\n\nWrite a few lines about yourself and what ${title} is about.\n`

export const SITE_KITS: SiteKit[] = [
  {
    id: 'blog',
    kind: 'blog',
    title: 'Blog',
    description: 'Dated posts, newest first, with tags and an RSS feed.',
    folder: 'Blog',
    notes: (today, title) => ({
      'index.md': `# ${title}\n\nA line about what you write here. This note is the home page, and your latest posts show under it.\n`,
      'About.md': about(title),
      'Posts/Hello world.md': `---\ndate: ${today}\ntags: [notes]\n---\n# Hello world\n\nThis is your first post. Any note in this folder with a date property is a post. Change this one or write a new one, then publish.\n`,
    }),
  },
  {
    id: 'newsletter',
    kind: 'blog',
    title: 'Newsletter',
    description: 'A blog with a subscribe form. Send any post to your readers by email.',
    folder: 'Newsletter',
    newsletter: true,
    notes: (today, title) => ({
      'index.md': `# ${title}\n\nTell readers what they get and how often. The subscribe form sits under this.\n`,
      'About.md': about(title),
      'Issues/First issue.md': `---\ndate: ${today}\n---\n# First issue\n\nWrite your first issue here. Publish it, then send it to your subscribers from Publish, under Email updates.\n`,
    }),
  },
  {
    id: 'portfolio',
    kind: 'portfolio',
    title: 'Portfolio',
    description: 'An intro, your work as cards, and your writing.',
    folder: 'Portfolio',
    notes: (today, title) => ({
      'index.md': `# ${title}\n\nSay who you are and what you make in a sentence or two.\n`,
      'About.md': about(title),
      'Projects/First project.md': `---\ndescription: One line about the project\n---\n# First project\n\nWhat it is, what you did and how it turned out. Add a cover property with an image to show it on the card.\n`,
      'Writing/A first note.md': `---\ndate: ${today}\n---\n# A first note\n\nNotes with a date show under Writing.\n`,
    }),
  },
  {
    id: 'docs',
    kind: 'docs',
    title: 'Docs',
    description: 'Product docs: a sidebar of guides, steps, code and search.',
    folder: 'Docs',
    notes: (_today, title) => DOCS_NOTES(title),
  },
]

/** A folder name nothing in the vault uses yet: Blog, then Blog 2 */
async function freeFolder(taken: (path: string) => Promise<boolean>, name: string) {
  if (!(await taken(name))) return name
  for (let i = 2; ; i++) if (!(await taken(`${name} ${i}`))) return `${name} ${i}`
}

/**
 * Set the vault's site up from a kit. With `examples`, the kit's notes go in
 * a new folder and only that folder is published. Without, the site starts
 * with no folders and the person picks theirs.
 */
export async function startSite(vault: Vault, kit: SiteKit, opts: { title: string; examples: boolean; today?: string }): Promise<SiteConfig> {
  // A new careers site comes with a retention rule. Sites made before the rule existed have none until their owner picks one.
  const config: SiteConfig = {
    ...DEFAULT_SITE,
    title: opts.title,
    kind: kit.kind,
    folders: [],
    ...(kit.newsletter ? { newsletter: true } : {}),
    ...(kit.kind === 'careers' ? { retention: DEFAULT_RETENTION } : {}),
  }
  if (opts.examples) {
    const folder = await freeFolder((p) => vault.fs.exists(p), kit.folder)
    const today = opts.today ?? new Date().toISOString().slice(0, 10)
    for (const [path, text] of Object.entries(kit.notes(today, opts.title))) {
      const full = `${folder}/${path}`
      // Never over a note that's there (the folder is new, but be sure)
      if (!(await vault.fs.exists(full))) await vault.write(full, text)
    }
    config.folders = [folder]
    config.home = `${folder}/index.md`
  }
  await writeSiteConfig(vault, config)
  return config
}
