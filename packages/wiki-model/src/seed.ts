/**
 * A small starter wiki: three collections with nested pages, a draft, an
 * archived page and two templates, so the app opens on something real. Made
 * up for Hatch, written the way the app writes them.
 */
export function starterWiki(today = new Date()): Record<string, string> {
  const day = (offset: number) => {
    const d = new Date(today)
    d.setDate(d.getDate() + offset)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  const page = (order: number, by: string, created: number, extra: string, body: string) => `---\norder: ${order}\ncreatedBy: ${by}\ncreated: ${day(created)}\n${extra}---\n\n${body}`

  return {
    'Wiki.md': `---\nname: Northwind wiki\nmembers:\n  - Alex\n  - Priya\n  - Sam\n  - Agent\ncollections:\n  - Handbook\n  - Engineering\n  - Product\n---\n\n# Wiki guide\n\nThis wiki is a folder of Markdown notes. People use the Wiki app, agents read and write the same files.\n\n## Where things are\n\n- **<Collection>/** at the top is a collection. **<Collection>.md** next to it describes it: \`icon\` (an emoji), \`color\`, \`sort\` (manual, title or updated) and \`pinned\` (a list of [[links]] shown first). The \`collections\` property above sets their order in the sidebar.\n- **<Collection>/<Page>.md** is a page. Its sub-pages go in a folder with its name next to it: **<Collection>/<Page>/<Sub-page>.md**.\n- Page properties: \`order\` (its place among its siblings, from 0), \`icon\`, \`createdBy\`, \`created\` (YYYY-MM-DD), \`status: draft\` (listed only for its writer until published; in a shared wiki the file still syncs to everyone who can read its collection), \`archived\` (the day it was archived; hidden from the tree), \`fullWidth\`.\n- **Templates/** holds templates. {{title}}, {{date}} and {{author}} are filled in when a page starts from one.\n- **.trash/** holds deleted pages for 30 days. Don't write there.\n- **.hatch/wiki/inbox/<name>.json** holds what each person follows (\`follows\`: pages, and collections by folder) and how far they've read their inbox (\`read\`, an ISO date).\n- **Wiki.md** \`site\`, \`siteId\` and \`siteBy\` say where the public pages (\`publish: true\`) are hosted and whose account updates that site. The Wiki app sets them; leave them as they are.\n\n## For agents\n\n- Read the pages a task touches before changing them, and link pages with [[Title]]. Renames keep links working.\n- Write new pages as drafts (\`status: draft\`, \`createdBy: Agent\`) unless asked to publish.\n- Never remove other people's text or properties you don't understand.\n- With Hatch's MCP server (or the browser's built-in AI on the Wiki app), the wiki_overview, wiki_search, wiki_read_page, wiki_create_page, wiki_edit_page and wiki_comment tools do all of this for you.\n`,

    'Handbook.md': `---\nicon: 📘\nsort: manual\npinned:\n  - "[[Handbook/Welcome]]"\n---\n\nHow we work: start here on your first day.\n`,
    'Handbook/Welcome.md': page(
      0,
      'Alex',
      -40,
      'icon: 👋\n',
      `Welcome to Northwind. This wiki is where we write things down so nobody has to ask twice.\n\n## Your first week\n\n- [ ] Read [[How we work]]\n- [ ] Set up your laptop with [[Laptop setup]]\n- [ ] Say hi in #general\n`,
    ),
    'Handbook/How we work.md': page(
      1,
      'Alex',
      -38,
      '',
      `We write first and meet second. Decisions go in a page, with who decided and why.\n\n## Hours\n\nCore hours are 11:00 to 15:00 in your time zone. Outside them, nobody expects a reply.\n`,
    ),
    'Handbook/Time off.md': page(2, 'Priya', -30, '', `Take the time you need. Put it in the team calendar a week ahead when you can, and tell your lead.\n`),
    'Handbook/Old expenses policy.md': page(3, 'Sam', -90, `archived: ${day(-10)}\n`, `Replaced by the new card process. Kept for reference.\n`),

    'Engineering.md': `---\nicon: 🛠️\nsort: manual\n---\n\nHow we build and ship.\n`,
    'Engineering/Laptop setup.md': page(
      0,
      'Sam',
      -35,
      '',
      `1. Install the tools in the list below.\n2. Clone the repo and run the setup script.\n3. Ask in #engineering if anything fails.\n\n| Tool | Why |\n| --- | --- |\n| Node 22 | Builds and tests |\n| pnpm | Packages |\n| Git | Code |\n`,
    ),
    'Engineering/Architecture.md': page(1, 'Priya', -20, '', `The app is a set of packages over one vault of Markdown notes. See [[Release process]] for how changes ship.\n`),
    'Engineering/Architecture/Sync.md': page(
      0,
      'Priya',
      -18,
      '',
      `Each device keeps the whole vault. Changes go to the server and back out to the other devices; two edits to the same lines keep both versions.\n`,
    ),
    'Engineering/Architecture/Search.md': page(1, 'Sam', -15, '', `Search runs on the device over titles, text and properties.\n`),
    'Engineering/Release process.md': page(2, 'Alex', -12, '', `1. Merge to main when checks pass.\n2. Tag the release.\n3. Post in #releases with what changed.\n`),
    'Engineering/On-call notes.md': page(3, 'Sam', -1, 'status: draft\n', `Draft: who's on call, how to page them, and the first three things to check.\n`),

    'Product.md': `---\nicon: 🧭\nsort: updated\n---\n\nWhat we're building and why.\n`,
    'Product/Roadmap.md': page(0, 'Alex', -5, '', `## Now\n\n- Pricing page\n- Offline reading\n\n## Next\n\n- Share links\n- Import from other wikis\n`),
    'Product/Customer interviews.md': page(1, 'Priya', -3, '', `Five interviews so far. The common ask: keep files as Markdown so they can leave any time.\n`),

    'Templates/Meeting notes.md': `---\nicon: 🗓️\n---\n\n# {{title}}\n\n{{date}} · {{author}}\n\n## Attendees\n\n- \n\n## Notes\n\n- \n\n## Decisions\n\n- \n`,
    'Templates/Decision record.md': `---\nicon: ⚖️\n---\n\n## Context\n\n## Options\n\n## Decision\n\nDecided by {{author}} on {{date}}.\n`,
  }
}
