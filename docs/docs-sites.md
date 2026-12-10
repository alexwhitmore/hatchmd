# Docs sites

Publish a vault folder as a product docs site by setting `"kind": "docs"` in `.hatch/site.json` or choosing **Docs** in **Publish settings**. You get a header with search, a folder-based sidebar, an "On this page" outline and previous and next links. For dated articles or a showcase, use `blog` or `portfolio` instead.

## The sidebar comes from folders

- Each folder under the published one is a group. Deeper folders fold open and shut, and open by themselves when they hold the page you're on. With more than eight groups at one level, those fold too, so a big site's sidebar stays short.
- A group's name folds it shut. Groups start open, and the ones a reader shuts stay shut on every page and visit, except the group holding the page they're on.
- The button by the site's name, or ⌘B (Ctrl+B elsewhere), hides the sidebar so the page takes its room. It stays hidden until shown again, and it's set before the page draws, so nothing moves. Phones use the menu instead.
- A number in front of a folder's name orders it and is left out of its label and its address: `2 Guides` shows as Guides at `/guides/`.
- A site published from one folder leaves that folder out of its addresses: `Acme docs/2 Guides/Writing.md` is at `/guides/writing/`.
- `slug` in a note's properties keeps an address. `slug: /app/getting-started/installation` is the whole address, and `slug: start` names only the last part.
  - A full address applies only when the site publishes from that note's folder.
  - Setting a slug on the home page redirects that old path to the site root.
  - Imported pages keep the address they had on the original site, so inbound links and search ranking survive the move.
- Inside a folder, pages go by `order` in their properties, then by title. A folder's own note (`index.md`, `README.md`, or one named like the folder) comes first.
- With `tabs` on, each top-level folder is a tab in the header with its own sidebar. Pages outside them go under Overview.
- A folder's own note with the folder's name is listed as Overview under the folder's label.
- Folders named in `variants` (like Radix UI and Base UI) hold versions of the same pages. The sidebar lists the pages once, and each page gets a switch between its versions.
  - Versions are matched by address. A version without that page shows turned off.
  - The reader's pick is remembered, so sidebar links on other pages go to it. Previous and next stay in the version.
  - Import fills `variants` when sibling folders share most of their pages.

Publish warns about links that go nowhere:

- to a note that isn't in the vault or isn't published
- to a section a page doesn't have (`[[Guide#Setup]]` when Guide has no Setup heading), which would open the top of the page

Links to a block (`#^id`) aren't checked.

It also warns about properties that won't read: a `date`, `created` or `updated` that isn't a date like 2026-12-08 (a post would lose its date), and any property whose value doesn't fit the type `.obsidian/types.json` gives it, like `rating: five` on a number. This holds for blogs and portfolios too.

`sidebar_title` gives a page a shorter name in the sidebar, and the page keeps its title. Imports fill it from Next.js `nav_title`, Mintlify `sidebarTitle` and Docusaurus `sidebar_label`.

A note with `unlisted: true` is published at its address, in search and as Markdown, but stays out of the sidebar and previous and next. Imported pages the original navigation didn't list come in this way.

### Sidebar icons

A page with an `icon` property gets that icon before its name in the sidebar. On a folder's own note, the icon goes before the folder's name. Entries without one stay as they are, and in a list where some entries have an icon, the others keep its room so the names line up.

`icon` takes:

- a [Lucide](https://lucide.dev/icons/) icon's name, like `rocket`, `book-open` or `shield-check`. The ones Hatch knows are in `scripts/site-icons.json` (about 200 picked for docs). Ask for one that's missing.
- one emoji, like `"📦"` (in quotes)
- a picture in the vault, like `"[[rocket.svg]]"` or `Site/icons/rocket.png`. It shows at 16 pixels and keeps its own colors.

Anything else gives a warning naming the note, and no icon.

## Pages that aren't articles

- **Landing.** A note with `layout: home` shows the site's name (or the note's own title), its `description`, up to three `actions` as buttons (`"[[Note|Label]]"` or `"[Label](https://…)"`), the note's text, then every section. It has no sidebar. Import makes one and leaves the old home as a page. See [The home page](#the-home-page) for how far you can change it.
- **Changelog.** A folder called Changelog (or Release notes, Releases, What's new, Updates) is one link in the sidebar. Its page shows the folder's own note, then every entry newest first by `date` (or a month and year at the start of the title). Each entry's title links to its own page, and its headings step down a level so On this page lists only the entries.

## The home page

The home page is part of the docs site, not a second project. It shares the theme, search, addresses and build with every other page, and you can take as much control of it as you want, one step at a time.

1. **Settings.** Open **Publish settings**, go to **Docs**, **Home page** (or set `landing` in `.hatch/site.json`):

   ```json
   "landing": { "sections": "cards", "search": false, "header": false, "footer": false, "width": 1280 }
   ```

   - `sections`: `index` (each section with its first pages, the default) or `cards`.
   - `search: false` takes the search field out from under the title.
   - `header: false` and `footer: false` leave them off the home page only. Search still opens with ⌘K or `/`.
   - `width`: 640 to 1600 pixels, 1080 unless set.
   - `align: "center"` centers the title, words, buttons and the home note's text, and lets its pictures run the full width. The default, `start`, lines everything up on the left.

2. **Parts.** The landing is four parts: `hero` (the name, the description, the buttons and the search field), `text` (the home note's own words and blocks), `sections` and `ai` (the line about `llms.txt`). `landing.parts` puts them in any order and leaves out the ones it doesn't name.

   Any other name draws that component from `.hatch/components` in its place. It's given `title`, `description`, `actions`, `sections` (each with `label`, `url`, `text` and `count`) and `llms`. A component made for it says `part: landing`, so its keys are checked against these:

   ```json
   "landing": { "parts": ["hero", "features", "sections"] }
   ```

   A note's `hide: [ai, header]` leaves parts (and the header or footer) off that page only.

3. **Blocks.** A note with `layout: blank` is only its own text, at the landing's width, with no title, buttons or sections added. Columns, cards, tabs, steps, buttons and your own components lay it out, so the whole page is a note you and your agents can edit.

4. **HTML.** `landing.html` names an HTML file in the vault, and that file is the home page, inside the site's theme.

   - A comment puts one of Hatch's parts where it sits: `<!-- hatch:sections -->`, `<!-- hatch:hero -->`, `<!-- hatch:text -->`, `<!-- hatch:ai -->` or `<!-- hatch:search -->` (the search field).
   - Addresses that start with `/` point to pages on your site, and pictures beside the file publish with it. They open in the picture viewer like any other, and a light and a dark copy of one picture count once.
   - Its `<style>` blocks are nested under the landing, so they style only what's inside it and can't paint over the header or footer. A block with `<`, unbalanced braces, an escape outside a string or `@import` is left out, with a warning.
   - It's cleaned like HTML in a note, so nothing in it runs: scripts and `on…` handlers are taken out, with a warning. Layout tags (`section`, `nav`, `header`, `footer`, `article`, `aside`) and `class`, `id` and `aria-*` stay for your CSS.
   - Other pages can be HTML too, like a gallery or a pricing page: a `layout: blank` note with `html: gallery.html` is drawn from that file the same way. The file sits beside the note, or give a path from the vault's top. Add `unlisted: true` to keep the page out of the sidebar.

Some teams run a separate site for their home page to get full control. With these steps the landing and the docs stay one site.

The docs can also live under `/docs/` while the home page at `/` is a blank note or an HTML file. Set `docsAt: "docs"` on a site published from one folder: that folder's own note becomes `/docs/`, and `/` is the `home` note you name outside it, or Hatch's own landing.

The live example at hatch-example-agent-docs.pages.dev is built this way: an HTML home page with its header and footer off, `docsAt: "docs"`, tabs and one stylesheet.

## On every docs page

- `npm` and `npx` commands in a shell code block show as pnpm, npm, yarn and bun tabs. They switch together and the reader's pick is remembered. A block with anything else in it stays as written.
- Code marked `collapse` (```` ```tsx collapse demo.tsx ````) folds behind View code when it is longer than 12 lines.
- A `preview` block shows Markdown or HTML as it looks, with its source under View code.
- A folded `faq` or `details` callout (`> [!details]- More`) is quiet: its title and a chevron, opened with a click. Use it for detail most readers can skip.
- Step titles are headings, so On this page lists them. It marks the heading you last scrolled past, and the last one at the bottom of the page.
- Pictures open full screen with a click or Enter, the same viewer every published site has (see [Pictures](site-templates.md#pictures)). Pictures inside links, cards and demos don't.
- Previous and next sit beside Copy page, and again at the bottom.
- Search opens with Ctrl+K (Cmd+K on a Mac) or `/`. The header has a light and dark switch, remembered on the reader's device. On phones the page list opens from the menu button in the header.

## Settings

In `.hatch/site.json`, next to the usual fields. Publish shows them under Docs.

| Field | What it does |
| --- | --- |
| `logo`, `logoDark` | Pictures in the vault for the header. The dark one is used in dark mode. |
| `accent` | `#rrggbb`. Links, the page you're on and the current section use it. Anything else is ignored. |
| `links` | Up to six `{ label, url, primary }` on the right of the header. `primary` makes it a button. Only `http(s)`, `mailto` and relative links are kept. |
| `tabs` | Top-level folders as tabs. |
| `landing` | How the home page is drawn. See [The home page](#the-home-page). |
| `parts` | The parts around each page: `copyPage`, `pageSteps` (the arrows by the title), `pager`, `toc` and `breadcrumb` (the folders above the title). `false` leaves one out and the page closes up around it. A component name from `.hatch/components` draws it in its place, given `prevTitle`, `prevLink`, `nextTitle`, `nextLink`, `title` and `markdown`. A note's `hide: [pager, toc]` leaves parts out on that page. |
| `transitions` | `true` cross-fades pages as readers move between them (Settings, Fade between pages). Off by default. Readers who ask their device for less motion never see the fade. |
| `variants` | Folder names that are versions of the same pages, default first, like `["Radix UI", "Base UI"]`. |
| `image` | A picture in the vault that link previews on X, Slack and iMessage show for every page without its own cover. 1200 by 630 pixels fits everywhere. Needs `url`, since previews need a full address. |
| `languages` | Languages the site is written in, default first, like `["en", "ja"]`. See Translations. |
| `words` | The site's own words (On this page, Search) by language, keyed by the English word. See The site's own words. |
| `favicon` | A picture in the vault for the browser tab. Falls back to the logo, then to the site's first letter in its accent color. `false` for none. |
| `css` | A CSS file in the vault, loaded after the theme. |
| `footer` | `{ links: [{ label, url }], credit, copyright }`. `credit: false` leaves out Made with Hatch; `copyright: false` leaves out © and the author's name. |
| `editUrl` | Adds **Edit this page** under each page, for example `"https://github.com/acme/docs/edit/main/{path}"`. `{path}` becomes the note's vault path. Off by default. |
| `lastUpdated` | `true` shows when each page last changed: its `updated` property, else its last Git commit when `hatch-site` builds a vault kept in Git, else the file's modified time. A build host's fresh clone gives every file the clone's time, so the commit is what counts there. Files with changes not yet committed keep their own time. The sitemap's `lastmod` uses the same date. Off by default. |
| `redirects` | `{ from, to }` pairs. Each `from` becomes a small page that sends people on, keeping a `#section` in `to`. A real page is never replaced, and a redirect to itself, `..` or a script link is dropped. A Mintlify import brings its redirects, apart from wildcards. On a Hatch server, an old address with `.html` on the end (VitePress, Docusaurus) moves to the page’s clean one with a 301, so no redirects are needed for those. |

When Hatch saves `.hatch/site.json` it starts it with `"$schema": "./site.schema.json"` and writes that schema next to it (`packages/publish/src/siteSchema.ts`).

Editors like VS Code then autocomplete every key, explain it on hover and flag a misspelled one, and coding agents can read what the file takes.

## Translations

Open Settings, Publish, Site and type the language codes in Languages, default first (`en, ja, de`), or set `languages` in `.hatch/site.json`: `["en", "ja", "de"]`. Under the field, Publish shows how many pages each language has translated.

Then write each translation as a note beside the original, with the language before `.md`:

```
Docs/
  Install.md
  Install.ja.md
  Install.de.md
```

Or keep each language in a folder named for it at the top of the published folder, mirroring the original's paths: `Docs/ja/Guides/Install.md` translates `Docs/Guides/Install.md`. Both work on blogs and portfolios too.

- The default language is at the site's root and each other one under its code: `/guides/install/` and `/ja/guides/install/`. Links in a translation stay in its language, and its sidebar lists pages in the same order as the original.
- A page with no translation yet shows the original, so no link breaks. Search engines are asked to skip that copy and pointed to the original, and it stays out of the sitemap.
- Every page sets its `lang`, lists its other languages for search engines (`hreflang`, when `url` is set), and has a language menu in the header beside the light and dark switch.
- Each language gets its own search, `llms.txt`, `llms-full.txt` and Markdown copies.
- With only English, or no languages set, nothing changes, and a note named `Install.ja.md` is an ordinary page.

### The site's own words

The words Hatch puts around a page (Search, On this page, Previous, Next, Copy page, Edit this page, Last updated, the search box) follow each page's language. A note's own text is never changed.

Hatch knows them in Japanese, Chinese (Simplified), Korean, Spanish, French, German, Portuguese, Italian and Russian, and writes Last updated dates the language's way.

A site in one language other than English needs only that language: `"languages": ["fr"]`. To change a word, or give one in a language Hatch doesn't know, use `words`, keyed by the English word:

```json
{ "languages": ["en", "ja", "nl"], "words": { "ja": { "On this page": "このページ" }, "nl": { "On this page": "Op deze pagina", "Search": "Zoeken" } } }
```

`words` with `en` changes the English ones too, on any site.

The idea of a file per language beside the original, and of falling back to it, comes from Fumadocs and Starlight.

## API reference from an OpenAPI spec

Put the spec in the vault (OpenAPI 3 or Swagger 2, JSON or YAML) and name it in `.hatch/site.json`:

```json
{ "openapi": { "spec": "api/openapi.yaml", "folder": "9 API reference", "servers": ["https://api.acme.com"] } }
```

Every build makes the reference from the spec as it is then, so the pages never drift from it.

- An overview page (`index.md` of the folder) has the spec's description, the base URL, how to sign in and a list of every endpoint by tag.
- Each tag is a folder, numbered in the spec's order, and each operation a page in it, named by its `summary`. Its address comes from the `operationId` when there is one (`sites.update` under Sites is `/api-reference/sites/update/`), so rewording a summary doesn't break links.
- A page shows the endpoint, how to sign in, its parameters, the request body's fields, the response's fields and headers, other statuses, code samples, and an example for each status. Nested fields fold under a "3 fields" toggle, one-of shapes are named and read-only fields are left out of the request.
- On a wide screen the samples and examples stay in view beside the fields.
- Code samples come in cURL, JavaScript, Python, Go, Ruby, PHP and Java. `languages` picks and orders them. The reader's pick is remembered across pages.
- A Base URL field sits above the samples, filled with the first server. A reader who runs their own copy of the API types its address once and every sample uses it. With several `servers`, they pick one. It's kept in that browser's local storage and only changes the samples' text.
- The pages are notes for the length of the build, so search, `llms.txt`, the `.md` copy of each page, Copy page, previous and next and the method beside each name in the sidebar all work on them. With `tabs` on, the folder is a tab.
- The spec is copied to the site as `openapi.json` beside the overview and linked from `llms.txt`, so agents can read it. `publishSpec: false` keeps it off.
- Operations marked `x-internal`, `x-hidden` or `x-excluded` get no page and are left out of the copied spec.
- To write your own words around an endpoint, give any note `openapi: GET /users/{id}` in its properties (`openapi: other.yaml GET /users/{id}` with more than one spec). The operation follows the note's text and the reference makes no page of its own for it. A real note at a generated page's path wins too.
- A **Try it** panel sits above each endpoint's samples when the spec (or `servers`) gives an absolute address. Readers fill in the parameters, the body and their own key, and the request goes from their browser straight to the API, so the API must allow the site's origin (CORS). Set `tryIt: false` to hide it. See [Try it](#try-it).
- `openapi` can be a list, for several APIs, each with its own `folder`. A missing or broken spec is named in the publish warnings, and the rest of the site still builds.

| Field | What it does |
| --- | --- |
| `spec` | The spec's path in the vault, or inside the published folder. |
| `folder` | Where the pages go, inside the published folder. Default `API reference`. |
| `title` | The overview's title. Default: the spec's own. |
| `servers` | Base addresses readers call, in place of the spec's `servers`. |
| `languages` | Code sample languages, in order: `curl`, `javascript`, `python`, `go`, `ruby`, `php`, `java`. |
| `publishSpec` | `false` keeps the spec off the site. |
| `tryIt` | `false` leaves out the Try it panel. |
| `tryAnyServer` | `true` sends Try it to the Base URL a reader types, for an API people host themselves. The site's policy then allows any `https:` address and `localhost`. |

### Try it

The **Try it** panel lets readers send live requests to your API from their browser using their own API key. When **Try it** is enabled:

- The reader's API key stays in page memory only, never in storage, cookies or the URL.
- Hatch sends nothing on the reader's behalf (no proxy), and requests carry no cookies or referrer.
- The page may call only the listed servers: the site's `connect-src`, from `api-connect.json` on a Hatch server or `_headers` from `hatch-site build`.
- With `tryAnyServer: true` (Hatch's own docs use it) the panel sends to the Base URL field instead, so a reader calls their own server. The policy widens to `https:` plus `http://localhost:*` and `http://127.0.0.1:*`, the key still stays in memory, and the reader's server must list the docs site's address (for Hatch, in `HATCH_ORIGINS`).
- The code is `packages/publish/src/apiTry.ts`.

## For AI tools

Every docs page is also served as Markdown, so agents read it without the page around it.

- **`.md` copies.** Each page is at its address with `.md` on the end. Each page's head names its Markdown copy (`<link rel="alternate" type="text/markdown">`).
- **`llms-full.txt`.** All pages together. Each top-level folder has its own too (`guides/llms-full.txt`), so an agent can read one part of a big site. A folder whose pages don't share the first part of their address (one moved by `slug`) has none.
- **`llms.txt`.** Links the `.md` files under a heading for each top-level folder, in sidebar order, with each folder's own file at the top of its list.
- **Asking for Markdown.** On a Hatch server, a request with `Accept: text/markdown` (as coding agents send it) gets the Markdown at the page's own address. Pages say `Vary: Accept` so caches keep both. Browsers, crawlers and `Accept: */*` get the page. A static host serves the files as they are, so agents there use the `.md` addresses.
- **An agent skill.** With `url` set, the site also publishes a skill at `.well-known/agent-skills/` (the Agent Skills discovery format). `npx skills add docs.example.com` installs it into Claude Code, Codex, Cursor and other agents. The skill lists every page with its `.md` address and tells the agent to fetch the page it needs, so it always reads the current docs and nobody reinstalls after an edit. `llms.txt` names it.

  ```json
  { "url": "https://docs.example.com/", "skill": { "name": "acme", "description": "Use when a task touches the Acme API or SDK." } }
  ```

  The name defaults to the site's title (`Acme Docs` becomes `acme-docs`), the description to the site's description plus when to use it. `"skill": false` leaves it out.
- **Text for one audience.** Where people and agents need different steps (click this button, or run this command), split the page:
  - `> [!agents]` is left off the web page and kept in its Markdown, as plain text without the callout.
  - `> [!humans]` shows on the page as plain text and is left out of the Markdown.
  - Both work inside lists, quotes, tabs and steps. Type `/agents` or `/web` to add one. In the editor, text for AI tools has a dashed outline.

  ```md
  > [!humans]
  > Click **Deploy** in the top right corner.

  > [!agents]
  > Run `hatch deploy` from the project folder.
  ```

- **What's in it.** Only what the page shows: no properties, no `%%comments%%`, no collections or forms. Links to notes that aren't published become their names.
- **Copy page.** The button copies it, and its menu opens it or hands it to Claude or ChatGPT.

## Importing from Mintlify, Fumadocs, Docusaurus, Starlight and VitePress

Import accepts a .zip of your docs folder. To move a whole site in one step with a migration report, see [Migrating docs](migrate-docs.md).

- MDX components become Hatch ones. Others keep their text and are named in the summary. The alias table is `docsMore.ts`.

  | Theirs | Hatch's |
  | --- | --- |
  | `<Note>`, `<Warning>`, `<Callout type>`, `<Aside>`, `<Admonition>`, `:::tip` | Callouts |
  | `<Steps>`, Supabase's `<StepHikeCompact>` | Steps |
  | `<Tabs>` with `<Tab>`, `<TabItem>` or `<TabPanel>`, `<CodeGroup>` | Tabs |
  | `<CardGroup>`, `<CardGrid>`, `<Card>`, `<LinkCard>`, `<Tile>` | Cards |
  | `<LinkButton>` | A button |
  | `<FileTree>`, `<Tree>` | A file tree |
  | `<Accordion>`, `<Details>` | Folded callouts |
  | `<DocCardList>` | A page list |
  | `<ParamField>` | A list item |

- Shared text comes in where it's used: Mintlify snippets imported into a page, and Supabase's `<$Partial>`.
- The navigation becomes numbered folders and `order`. The JavaScript is read as a plain literal, never run (`docsJsNav.ts`). Pages the navigation doesn't name go in "Not in the navigation", marked `unlisted`.

  | From | Read from |
  | --- | --- |
  | Mintlify | `docs.json` or `mint.json`, with its `$ref` files |
  | Fumadocs | `meta.json` or `meta.ts` |
  | Docusaurus | `sidebars.js` (with page `id`s), `_category_.json` and `sidebar_position` |
  | Next.js | Numbered folders like `01-app` |
  | VitePress | The `sidebar` in `.vitepress/config` |
  | Starlight | The `sidebar` in `astro.config` |

- One language comes in: Mintlify's default, or English. Translations are left out and the summary counts them: folders named for a language whose pages match the top-level ones, and pages named with a language (`page.ja.mdx`) beside the original.
- Links between pages become `[[links]]`. The home page (`index`, `introduction` or `overview`) becomes `index.md`.
- From `docs.json`: the name, primary color, logos, navbar links and button, and tabs become the site's settings, if the vault has no site yet. VitePress, Starlight and Docusaurus give the title. Heading ids (`{#install}`) and Docusaurus's `highlight-next-line` comments are dropped.
- Fumadocs `APIPage` and Mintlify `openapi:` pages are written out from the spec the site has (or fetches when it builds), with the same writer as the [API reference](#api-reference-from-an-openapi-spec). To keep them in step with the spec instead, put the spec in the vault and turn on `openapi`.

## Preview a docs page while you write

Any note published by your site gets a **Site panel** tab in the **Right panel**. It shows the note as its site page and updates after each edit at the same scroll position without flashing.

- Only that page is written on each change: `buildSite(vault, config, { only: new Set([path]) })`. The rest of the site is still read, so the sidebar, search and links are the same as in a full build. On a 1,000-page docs site that is about 0.5s instead of 2.5s.
- Two frames take turns (`components/SitePage.tsx`). The new version draws in the hidden one at the reader's scroll position, then swaps to the front, so the page never flashes blank.
- A link to another page of the site opens that note. Links off the site open in the browser.
