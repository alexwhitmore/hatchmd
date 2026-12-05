/**
 * A small starter workspace: one team, two projects, a few docs and a
 * channel with history, so the app opens on something real. Made up for
 * Hatch, written the way the app writes them.
 */
export function starterWorkspace(today = new Date()): Record<string, string> {
  const day = (offset: number) => {
    const d = new Date(today)
    d.setDate(d.getDate() + offset)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  const task = (id: string, status: string, priority: string, assignee: string | null, extra: string, body: string) =>
    `---\nid: ${id}\nstatus: ${status}\npriority: ${priority}\n${assignee ? `assignee: ${assignee}\n` : ''}${extra}created: ${day(-6)}\n---\n\n${body}`

  return {
    'Team.md': `---\nname: Northwind\nmembers:\n  - Alex\n  - Priya\n  - Sam\n  - Agent\n---\n\n# Team guide\n\nThis workspace is a folder of Markdown notes. People use the Team app, agents read and write the same files.\n\n## Where things are\n\n- **Projects/<Project>/<Project>.md** is a project. \`key\` is the prefix of its task ids, \`statuses\` are its board columns in order.\n- **Projects/<Project>/<Task title>.md** is a task. Properties: \`id\` (KEY-n, one past the highest in the project), \`status\` (one of the project's statuses), \`priority\` (Urgent, High, Medium, Low or None), \`assignee\`, \`labels\`, \`due\` (YYYY-MM-DD), \`parent\` (a [[link]] to the parent task). The text below the properties is the description.\n- **Docs/** is the page tree. A page's sub-pages go in a folder with its name next to it.\n- **Chat/<channel>/<YYYY-MM-DD>.md** is a channel's messages for a day. Each message starts with a line \`###### Name · HH:MM ^m-<id>\`, then a blank line, then the message. Add a message at the end of today's note. Replies to a message go in **Chat/<channel>/Threads/m-<id>.md** in the same format.\n\n## For agents\n\n- Link tasks and pages with [[Title]]. Renames keep links working.\n- Post in chat as \`Agent\`. Keep messages short and say what changed.\n- Never remove other people's messages or properties you don't understand.\n`,

    'Projects/Website/Website.md': `---\nkey: WEB\nstatuses:\n  - Backlog\n  - Todo\n  - In progress\n  - In review\n  - Done\nlead: Priya\n---\n\nThe public site: landing page, pricing, docs and the blog. See [[Launch plan]] for dates.\n`,
    'Projects/Website/Pricing page.md': task(
      'WEB-1',
      'In progress',
      'High',
      'Priya',
      `labels:\n  - design\ndue: ${day(3)}\n`,
      `Three plans side by side, yearly toggle, FAQ under them.\n\n- [x] Copy from [[Pricing notes]]\n- [ ] Final numbers\n- [ ] Dark mode check\n`,
    ),
    'Projects/Website/Footer links are broken on mobile.md': task(
      'WEB-2',
      'Todo',
      'Urgent',
      'Sam',
      `labels:\n  - bug\n`,
      `On a phone the footer columns overlap and the last two links can't be tapped.\n`,
    ),
    'Projects/Website/Blog index.md': task('WEB-3', 'Backlog', 'Low', null, '', `A list of posts with dates and a short summary.\n`),
    'Projects/Website/Write the launch post.md': task('WEB-4', 'In review', 'Medium', 'Alex', `parent: "[[Pricing page]]"\ndue: ${day(5)}\n`, `Draft is in [[Launch plan]]. Needs a final read.\n`),
    'Projects/Website/Set up analytics.md': task('WEB-5', 'Done', 'Medium', 'Agent', '', `Page views and sign-ups, no cookies.\n`),

    'Projects/Mobile app/Mobile app.md': `---\nkey: MA\nstatuses:\n  - Backlog\n  - Todo\n  - In progress\n  - Done\nlead: Sam\n---\n\nThe phone app. First release covers reading and quick capture.\n`,
    'Projects/Mobile app/Offline reading.md': task('MA-1', 'In progress', 'High', 'Sam', '', `Keep the last 200 notes on the device so they open without a connection.\n`),
    'Projects/Mobile app/Share sheet capture.md': task('MA-2', 'Todo', 'Medium', 'Alex', `labels:\n  - ios\n`, `Send a link or text from any app into today's note.\n`),
    'Projects/Mobile app/App icon.md': task('MA-3', 'Backlog', 'None', null, `labels:\n  - design\n`, ''),

    'Docs/Launch plan.md': `We launch on ${day(7)}. The site needs [[Pricing page]] and [[Write the launch post]] done first.\n\n## Checklist\n\n- [ ] Pricing live\n- [ ] Launch post reviewed\n- [ ] Status page up\n\n## Owners\n\n| Area | Owner |\n| --- | --- |\n| Site | Priya |\n| Post | Alex |\n| Mobile | Sam |\n`,
    'Docs/Launch plan/Pricing notes.md': `Free for one person. Team plan per seat, billed yearly or monthly. Questions people asked in interviews:\n\n1. Can I keep my files if I stop paying? Yes, they're Markdown.\n2. Is there a discount for nonprofits? Yes.\n`,
    'Docs/Engineering/Release process.md': `1. Merge to main when checks pass.\n2. Tag the release.\n3. Post in #releases with what changed.\n`,
    'Docs/Engineering.md': `How we build and ship. Start with [[Release process]].\n`,

    [`Chat/general/${day(-1)}.md`]: `###### Priya · 09:12 ^m-p1a01\n\nMorning. Pricing page is close, numbers still open. Notes are in [[Pricing notes]].\n\n###### Sam · 09:30 ^m-s1a02\n\nFound a footer bug on phones, filed it as [[Footer links are broken on mobile]].\n`,
    [`Chat/general/${day(0)}.md`]: `###### Alex · 10:04 ^m-a1a03\n\nLaunch post draft is up for review. @Priya can you take a look?\n\n###### Agent · 10:20 ^m-g1a04\n\nAnalytics is set up and [[Set up analytics]] is marked Done. Page views and sign-ups only.\n`,
    'Chat/general/Threads/m-a1a03.md': `---\nreply-to: "[[Chat/general/${day(0)}#^m-a1a03]]"\n---\n\n###### Priya · 10:15 ^m-p1a05\n\nOn it after lunch.\n`,
    [`Chat/releases/${day(-2)}.md`]: `###### Sam · 16:40 ^m-s1a06\n\nShipped 0.4 to testers: offline reading behind a switch.\n`,
  }
}
