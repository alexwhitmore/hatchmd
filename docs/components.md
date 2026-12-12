# Components

Components are fenced code blocks with a name, like ```` ```chart ````. Hatch shows the result, and Obsidian or GitHub show the plain text, which still reads fine.

![A note with a bar chart, a progress bar and tabs](images/app/components-light.webp#gh-light-mode-only)
![A note with a bar chart, a progress bar and tabs](images/app/components-dark.webp#gh-dark-mode-only)

## Insert and edit a component

- Type `/` and pick one (Chart, Progress bar, Tabs, Steps, Columns, Cards, Prompt for agents, Button, Table of contents, Page tree, Post list, Form). You get a working example to edit.
- Or type ```` ``` ```` at the start of a line. Block names come up as you type.
- Click a component to edit its source. Click elsewhere to see the result.
- Suggestions come up as you type keys and values. Press Ctrl+Space on an empty line to see them all. Enter or Tab picks one, Escape closes the list.
- Problems get a wavy underline, and the reason is listed under the source.

## The blocks

Each example below is a live component. Select View code to see the Markdown behind it.

### Chart

A `chart` block draws bars, lines or a pie. It uses the Obsidian Charts format, so the same chart works in both apps.

````preview
```chart
type: bar
labels: [Mon, Tue, Wed]
series:
  - title: Pages read
    data: [12, 30, 8]
```
````

- `type`: `bar`, `line` or `pie`.
- `labels`: the names along the bottom.
- `series`: one `title` and `data` each. A pie chart uses the first series.
- `title` and `beginAtZero` are optional. `values: true` writes each number over its bar.
- `format`: `currency` writes the numbers as money, `$250k` on the axis and `$212,631` in the tooltip and over bars. `percent` writes `40%`. `currency` takes a three-letter code, like `EUR`, to pick the sign. USD is the default.
- `colors` gives each series (or pie slice) a color from the chart palette, in order: `colors: [default, teal]`. The names are `default`, `blue`, `green`, `yellow`, `purple`, `pink`, `teal` and `gray`, and they follow the theme.
- Hover a chart to see each value, in the app and on published sites.

#### Charting a collection

A chart can count a collection instead of listing numbers. It redraws as your notes change.

````md
```chart
type: bar
collection: Books.base
x: status
y: pages
aggregate: average
```
````

- `collection`: the `.base` file to count.
- `x`: the property to group by. `y`: the property to add up. Without `y`, it counts notes.
- `aggregate`: `sum` (the default), `average`, `min`, `max` or `count`.
- `view`: one of the collection's views. Without `x`, the view's own chart settings are used.
- On a published site it counts published notes only.

#### Charting live data

A chart can read its numbers from a web address that answers with JSON. It reads again every hour, in notes and on published sites. This one shows a week of npm downloads:

````preview
```chart
type: line
title: vite downloads, last 7 days
url: https://api.npmjs.org/downloads/range/last-week/vite
x: downloads.*.day
y: downloads.*.downloads
```
````

- `url`: the address, starting with `https://`. Keys never go in it.
- `x`: where the labels are in the answer. `y`: where the numbers are. A `*` takes every item of a list, so `downloads.*.day` is each day.
- For several lines, list them under `series`, each with a `title` and its own `y`.
- `every`: how often to read again, `5m` to `1d` (default `1h`). `last`: only the last this many points, like `30`.
- `source`: chart a plugin's data instead of a web address, like `source: fleet/runs` (see [Data from plugins](#data-from-plugins)). The plugin's source must be public. It reads only in the app, as often as every `30s`.
- Before the numbers arrive, the chart keeps its size and says so, so nothing moves.

### Progress

A `progress` block shows how far along something is.

````preview
```progress
title: Chapters written
value: 7
max: 12
```
````

- `value`: how much is done. `max`: the total (default 100).
- `title`: shown above the bar. `label` still works as an older name for it.

### Tabs

A `tabs` block holds content under named tabs. Each `tab: Name` line starts one, and everything under it is Markdown.

````preview
```tabs
tab: Mac
Install with **brew**.
tab: Linux
Install with apt.
```
````

Settings go on their own lines above the first tab:
- `sync`: which tabs switch together. By default, tabs blocks with the same tab names switch together and remember the reader's pick, so choosing Linux once shows Linux all down the page. `sync: off` keeps a block to itself. `sync: os` links the blocks that share that name, whatever their tabs are called. `sync: pm` joins the pnpm, npm, yarn and bun tabs that docs sites draw for install commands.
- `open`: the name of the tab shown first, like `open: Linux`. A reader's earlier pick in a synced set still wins.

When every tab holds only a code block, the tabs become one code box with the names along its top. Write the outer fence with four backticks so the inner one doesn't close it.

`````preview
````tabs
tab: Mac
```sh
brew install git
```
tab: Linux
```sh
sudo apt install git
```
````
`````

### Steps

A `steps` block numbers the steps of a guide. Each `step: Title` line starts one, and everything under it is Markdown, code included.

````preview
```steps
step: Install the app
Download it and open it.

step: Make your first note
Press **New note** and start typing.
```
````

- `start`: the first step's number, above the first step line, like `start: 4`. For steps that carry on after a paragraph or a picture.

### Columns

A `columns` block puts content side by side. Each `column:` line starts one, and `column: 2` is twice as wide as a plain one.

````preview
```columns
column: 2
![A note in Hatch](images/app/note-light.webp)

column:
Every note is a Markdown file in a folder you own.
```
````

- Up to 4 columns. On a phone they stack.
- Two pictures on one line already sit side by side, without this block.

### Preview

A `preview` block shows Markdown or HTML as it looks, with its source under View code. Every example on this page is one.

````md
```preview
> [!tip] Previews
> Readers see this as it looks, and its source under View code.
```
````

Everything inside is Markdown. A code block inside needs four backticks on the outer fence.

### Demo

A `demo` block frames a working page from your vault, like a built component example.

````md
```demo
src: "[[previews/button/index.html]]"
height: 240
```
````

| Key | What it does |
| --- | --- |
| `src` | An HTML page in your vault. Required |
| `height` | The frame's height in pixels, 80 to 1200. Default 280 |
| `fit` | `true`: once the page loads, the frame takes its height, so nothing inside scrolls and the reader's scroll goes on down the post. `height` is the frame's height until then, so set it close to the page's height. The page's body mustn't fill the window (no `height: 100vh`) |
| `title` | What screen readers call it. Default Demo |

> [!details]- How demos run
> - The page and the files beside it (scripts, styles, pictures) are published with the site. Keep only the built example in that folder: a folder with notes in it, or the vault's top, isn't published.
> - Its scripts run in a sandbox. They can't reach the site, its cookies or the reader's storage.
> - Module scripts and the chunks they import work on public sites on Hatch hosting and on static builds (`hatch-site build`), which send CORS for demo files. On a private site, build examples as classic scripts.
> - The page gets `?theme=dark` when the reader's site is dark.
> - A menu that opens past the frame's bottom grows the frame while it's open.
> - In the app, the block shows where the demo goes.

### Files

A `files` block draws folders and files as a tree that opens and closes.

````preview
```files
- src/
  - components/
    - **button.tsx** # the one you add
  - app.tsx
- package.json
```
````

- A name ending in `/` is a folder. Items indented under it are inside it.
- `**name**` marks one to notice. Text after ` # ` is a note beside it.

### Sketch

A `sketch` block turns plain lines into a hand-drawn diagram. Boxes, arrows and handwriting draw themselves in, in your theme's colors.

````preview
```sketch
idea -> draft -> *ship*
draft -> (feedback) -> draft: again
```
````

- One line each: a chain of arrows (`a -> b -> c`), or one thing on its own. The same name is the same thing.
- Arrows: `->` points on, `<-` points back, `<->` both ways, `--` is a plain line. `a -> b: why` writes a note on the last arrow of the line.
- Shapes: plain text is a box, `(text)` a rounded one, `<text>` or `{text}` a diamond for a choice. `*text*` colors it in with your accent color.
- `direction: right`, `down` or `auto` (the default: right, and down on narrow screens when it would be too wide). `title:` is what screen readers say, instead of the lines read out. `animate: off` draws it still.
- It draws in once when the note opens or the page scrolls to it. While you edit, only what you add draws in. Readers who ask for less motion see it still.
- The handwriting is EMS Tech, a single-line version of Architects Daughter (SIL Open Font License), so each letter is drawn the way a pen would. Words in other scripts, and emoji, are set in the interface font.
- Up to 30 things and 60 arrows, names under 60 characters and notes on arrows under 40.

### Cards

A `cards` block links to the next pages in a grid.

````preview
```cards
cols: 2
items:
  - title: Quickstart
    text: Set up in five minutes.
    link: "[[Quickstart]]"
  - title: API reference
    text: Every endpoint.
    link: https://example.com/api
```
````

- `items`: each card has a `title`, and an optional `text` and `link` (a web address, or a `[[note]]` in quotes).
- `cols`: cards in a row on wide screens, 1 to 4 (default 2). Phones show one.
- `look`: `list` draws quiet rows instead of boxes, good for a list of projects on a home page.

### Prompt for agents

A `prompt` block hands readers a prompt for their own AI agent, for setting up your tool the way you would. It shows an optional install command, the prompt with a copy button, and links that open the prompt in Claude Code, Codex or Cursor, waiting for the reader to press send.

````preview
```prompt
title: Add Hatch's editor with your agent
command: npm install @hatchmd/editor
prompt: |
  Add Hatch's Markdown editor (@hatchmd/editor) to this app. Read node_modules/@hatchmd/editor/docs/llms.txt and the guides it links first.
  Look at the project before you change anything. Then ask me where the editor goes and which features to turn on, a few questions at a time, with your recommendation first.
```
````

- `prompt`: what the agent should do. Write `prompt: |` and the text on the lines under it.
- `command`: an install command shown above the prompt, with its own copy button.
- `title`: shown above it.
- `apps`: where the Open in links go, in order: `claude-code`, `codex`, `cursor`, `claude` or `chatgpt` (default the first three). Links to apps are hidden on phones. A prompt too long for an app's link leaves that link out, and readers copy it instead.

A good setup prompt tells the agent to look before it changes anything, to ask about settings with a recommendation, and where your docs for agents are (an `llms.txt`, or Markdown pages).

### Page tree

A `pages` block lists a folder's notes as nested links, each with its description. It follows the folder, so new, moved and renamed notes show up without editing the block.

````preview
```pages
depth: 1
```
````

- `folder` is the folder to list, like `"[[Guides]]"` or a path. Left out, it lists the note's own folder.
- `depth` is how many folder levels to show, 1 to 6 (default 2).
- `title` is shown above the list.
- `descriptions` set to `false` leaves out each page's `description`.
- `look: cards` draws a card for each top-level page and folder.

> [!details]- How pages are found and ordered
> Pages go by the number in front of their names, then `order`, then title, the way a docs sidebar does. A folder links to its own note (`index`, `README` or one named like the folder), and a note never lists itself. A folder near the note wins over one of the same name elsewhere. On a published site the block lists only published pages, and the page's Markdown copy gets the same list as links. Importing a docs site turns Fumadocs' `<DocsCategory>` and Docusaurus' `<DocCardList>` into one of these, drawn as cards. The idea is from both.

### Posts

A `posts` block places a blog's or portfolio's list of posts, newest first. Without it, the list goes at the end of the home page.

````md
```posts
title: Writing
limit: 10
```
````

- `title`: shown above the list (none by default). `limit`: how many (all by default).
- On a site that isn't a blog or portfolio, it shows a message saying so.

### Button

A `button` block is a link that looks like a button.

````preview
```button
text: Read the guide
link: "[[Quickstart]]"
style: secondary
```
````

- `text`: what it says. `link`: a web address, or a `[[note]]` in quotes.
- `style`: `primary` (the default) or `secondary`.

### Table of contents

A `toc` block lists the note's headings. `depth` is the deepest level shown (default 3), and `title` replaces "Contents".

### Form

A `form` block collects responses into a folder of notes on your published site.

````md
```form
title: Get in touch
folder: Leads
fields:
  - Name*
  - Email (email)*
  - Topic (Sales | Support)
  - Message (long)
button: Send
thanks: Thanks. We'll reply within a day.
```
````

- `folder`: where responses are saved. `fields`: one field per line.
- `title`, `button` and `thanks` are optional.
- `align`: `left` (the default), `center`, `right`, or `full`.
- In a note the form is a preview: you can type, but nothing is sent. Field types are in [Forms](forms.md).

## Your own components

Make your own components, like a carousel or a pull quote. They sit in the / menu beside the built-in ones, get the same suggestions and checks, and work on published sites.

The quickest way is to ask the chat:

1. Open **Settings**, then **Your components**.
2. Pick **Make one with the chat** and describe the component, such as "Make a carousel for the pictures in Projects/Cabin.assets".
3. Review the file the chat writes and accept it. Hatch saves it to `.hatch/components/<name>.yaml` and adds the component to the `/` menu.

- Each component is one file, `.hatch/components/<name>.yaml`. The file name is the block's name.
- Change the file and every note using it redraws.
- Nothing ships pre-made. You make the ones you want.

Before making one because a built-in component almost fits, look at its settings: they cover the common changes (tabs that don't switch together, cards as a list, steps that start at 4). Agents are told the same, so they reach for a setting before writing a new component.

### What a component file holds

````yaml
title: Pull quote
description: A quote that stands out, with who said it.
icon: ❝
keywords: quote citation testimonial
keys:
  quote:
    type: text
    required: true
    doc: What they said
  by:
    type: text
    doc: Who said it
example: |
  quote: Simple things should be simple.
  by: Alan Kay
template: |
  <figure class="quote">
    <blockquote>{{quote}}</blockquote>
    {{#if by}}<figcaption>{{by}}</figcaption>{{/if}}
  </figure>
style: |
  .quote { margin: 0; padding: 16px 20px; border-left: 2px solid var(--h-border-strong); }
  blockquote { margin: 0; font-size: 1.15em; }
  figcaption { margin-top: 8px; color: var(--h-text-muted); font-size: var(--h-text-sm); }
````

- `keys` are what a block takes. Types: `text`, `number`, `boolean`, `enum` (with `values`, lowercase so they work as classes), `list`, `link`, `image` and `items` (a list of maps with their own `keys`). A key can be `required` and have a `default` of its own type.
- `part` (optional): `toc`, `posts` or `pager` makes it a building block a blog or portfolio can use in place of its On this page, post lists or Older and Newer. The site fills its keys, so it may only have the keys that part gives (see [site-templates.md](site-templates.md), Your own blocks).
- `more` (optional): a long list shown a part at a time. `more: rows` draws the first 50 items of the `rows` key with a **Show 50 more** button and a count (`Showing 50 of 312`) under the component. `more: { key: rows, step: 25 }` sets how many come in each time.
  - That list can run to 1,000 items instead of 100 (fewer when its rows are long: a component draws at most about 500 KB). A `first` or `last` on that key still takes at most 100.
  - Its `{{#each rows}}` is written once, not inside another `{{#each}}`, and each item is an element (a `<li>` or a row's `<div>`).
  - Every item prints when the page is printed or saved as a PDF. The rows that were open stay open when live values redraw it, and it works on published sites too.
- Only these fields are read. A misspelled one (`descripton`, `styles`) is an error that names the field it meant.
- `template` is HTML with holes: `{{key}}`, `{{#each key}}...{{/each}}` and `{{#if key}}...{{else}}...{{/if}}`.
- `style` is CSS for the component only. Colors and fonts come from the theme (`var(--h-text)`, `var(--h-surface)` and the rest), so it matches every theme, light and dark. `@media` and `@container` work, one level deep: give an element `container-type: inline-size` and `@container (min-width: 900px)` lays the component out by its own width, so it reads as a table in a wide note and as a list in a narrow one.
- Problems show in Settings with the bad line marked and a Fix with the chat button. A block using a broken component says what's wrong instead of drawing.
- The chat and the MCP server won't save a component with problems, including design issues like an image without alt text or a font weight above 500.

### Live data

A component can show current numbers from any public JSON address: a repo's stars, a package's downloads, a status page. This card reads GitHub every hour:

````preview
```github-stars
repo: vitejs/vite
```
````

Add `data` to the component's file. It says where to read, how often, and which values to take from the answer:

```yaml
keys:
  repo:
    type: text
    required: true
data:
  url: https://api.github.com/repos/{{repo}}
  every: 1h
  keys:
    stars:
      type: number
      from: stargazers_count
template: |
  <p>{{#if @data}}{{stars.short}} stars{{else}}Stars show once loaded{{/if}}</p>
```

- `url`: `https://` and the host written out. `{{key}}` holes after the host take the block's own values.
- `every`: `5m`, `15m`, `30m`, `1h` (the default), `6h`, `12h` or `1d`.
- `keys`: each value's `type` (`text`, `number`, `boolean`, `date`, `link`, `list` or `items`) and `from`, its place in the answer, like `owner.login` or `items.0.name`.
- The template reads them like any key. `{{#if @data}}` is true once they've arrived.
- Numbers read short or grouped: `{{stars.short}}` is 74.2k, `{{stars.grouped}}` is 74,213.
- A `list` or `items` key can take `first: 10` or `last: 98` of a long list, like the last 14 weeks of a daily feed. A `*` in `from` takes every item of a list (`days.*.count`).

> [!note]- When values are read
> - In a note, when it opens, from your device. They're kept until they're due again.
> - On a published site, when it's built, so pages show them with no script and nothing moves.
> - On Cloudflare Pages, again as pages go out, once they're older than `every`. The `_worker.js` that `hatch-site build` writes does it. Readers never wait on a slow source, and one that fails keeps the last values.
> - On sites hosted by Hatch, the same way: the server draws blocks again as pages go out once their values are older than `every`. It reads only public https addresses, and sources that need a key keep the values from publishing.

> [!note]- Sources that need a key
> Keys never go in the vault. Put the key in an environment variable whose name starts with `HATCH_DATA_`, and name that variable in `token`, like `token: HATCH_DATA_GITHUB`. `hatch-site build` reads it from your shell, and on Cloudflare Pages set it as a secret of the project. It's sent only to the component's own host. The app never sends one, and components from plugins can't ask for one.
>
> GitHub's API answers 60 reads an hour without a key, and on Cloudflare that allowance is shared with other sites, so give a site that matters a `HATCH_DATA_GITHUB` token (a fine-grained one with no permissions is enough). Without one, a refused read keeps the last values.

### Data from plugins

A plugin can bring data for components: what's on your tailnet, your CI runners, anything a program on your computer prints or an API with your key answers. A component reads it with `source` in place of `url`:

```yaml
data:
  source: fleet/hosts?tag={{tag}}
  every: 30s
  keys:
    hosts:
      type: items
      from: hosts
      keys:
        name: { type: text, from: name }
        online: { type: boolean, from: online }
```

- `source`: the plugin and one of its sources, like `fleet/hosts`. `{{key}}` holes go only after the `?`.
- `every`: also `30s` and `1m` for sources (the default is `1m`).
- Values are picked out of the answer the same way, so the template doesn't change.
- Sources are read only in the Hatch app, while the block is on screen. A published site shows what the template shows before values arrive.
- A source answers only its own plugin's components unless the plugin makes it public, so a note can't make a plugin run things with values of its choosing.
- When the plugin is off, a line under the block says so.

A button can run one of the plugin's actions:

```html
<button data-hb-action="fleet/snooze?host={{name}}">Snooze</button>
```

- Its tooltip is the plugin's own words for the action, whatever the button says, so leave `title` out.
- Hatch asks first when the action says to, and always when the button isn't in one of that plugin's own components.
- On a published site, or with the plugin off, the button is turned off.

Writing such a plugin: [plugins](plugins.md#data-sources).

### What a component can't do

Nothing in a component runs, so one from someone else's vault is as safe as a note.

- No scripts, event handlers, forms, frames, style attributes or `<style>` tags. Only a short list of tags and attributes.
- Values are always escaped. Links and pictures go through the same checks as the rest of Hatch.
- CSS is scoped to the component, can't load anything (`url()`, `@import`) and can't use colors outside the theme.
- A component is clipped to its own box, so it can never cover the app or the page around it.
- The behaviors come from Hatch: a button with `data-hb-scroll="prev"` or `"next"` scrolls the element with `data-hb-track`, like a carousel's arrows, and `more:` adds Show more under a long list.
- Live data comes only from public `https://` hosts named in the file, never from addresses on your network, or from a plugin you turned on. Values are checked against their type before they show.
- A button with `data-hb-action` runs a plugin's action only when you click it.

The chat and the MCP server get the full rules, built from the checker's own lists so they can't drift.

## Editing a component

- Click a component to see its source under it. The source is colored like other code.
- To close the source, press Escape, use the Done button in its corner, or click anywhere else.
- Escape puts the caret after the component.

## Code blocks and tables

- Code blocks get a copy button in the top right corner when you hover them, in notes and on sites.
- Hover a table to get its controls:
  - The grip above a column inserts, aligns, moves or deletes it.
  - The grip beside a row inserts, moves or deletes it. The header row stays first.
  - The + on the right edge adds a column, and the + along the bottom adds a row.
- A wide table scrolls sideways and keeps its first column in place.
- A Total row adds up the table. Pick **Add total row** from a row's grip, or write a last row whose first cell says Total. Each column of numbers (like `2,140`, `$40.50` or `(12)`) gets its sum, written the way the column writes numbers, and the sum follows as you change them. A word you write in the Total row stays, and sorting keeps the row at the bottom. The sums are saved in the Markdown, so published pages and other apps show them too.
- Column widths aren't saved, since Markdown tables have no place for them.

Put a file name after the language and it shows above the code, in notes and on sites. `title="app.js"` works too.

````md
```js app.js
console.log('hi')
```
````

## Formatting and links

- Select text to get a toolbar over it: bold, italic, strikethrough, code, highlight and link.
- Cmd+K (Ctrl+K) with text selected opens the link field. Paste a web address, or type a note's name to link to that note. The selected words stay as the link's text.
- With the caret in a link, the toolbar shows where it goes, with Edit, Open and Remove.
- With nothing selected, Cmd+K still opens search.

## Pasting from Word, Google Docs and spreadsheets

Paste as usual. Hatch keeps the structure and drops the clutter those apps put on the clipboard.

- Bold, italic, strikethrough, links, headings and lists are kept. Colors, fonts and sizes are dropped.
- Cells from Excel, Google Sheets or Numbers become a table, with the first row as the header.
- Code blocks keep their line breaks and their language.

> [!details]- Everything the cleanup does
> - Underline is dropped, and text from Google Docs keeps its normal weight instead of turning bold.
> - Word lists become real lists, nested and numbered the way they were. Spacer paragraphs and Word's hidden markup are removed.
> - Merged cells are split. Centered and right-aligned columns stay that way, and spreadsheet numbers stay right-aligned.
> - A table of more than 50,000 cells comes in as plain lines, so a broken page can't freeze Hatch.
> - Only web and mail links are kept. Scripts and styles never are.
> - Copying between Hatch notes keeps everything, but addresses that could run code (`javascript:`, `vbscript:`, `file:`, and `data:` other than a picture) are still removed, since any page can pretend to be Hatch.
> - When the clipboard holds text and a picture of it (Excel does this), the text wins.

## MCP tools for components

Agents get the exact syntax from the Hatch MCP server, so they don't have to guess:
- `components` returns the rules and every key and setting of every component, with an example each. Pass `names` for just the ones you need. The rules tell agents to try a component's settings before making a new one.
- `check_component` checks a block the way the editor does and lists any problems.
- `make_component` explains how to make a new component, and `save_component` checks one and saves it to `.hatch/components/`. The chat in the app has the same guide, and proposes the file (`propose_component`) for the person to accept.

Both read the same component definitions the editor uses, so they stay in sync.

## Videos, maps and designs

Write a link as an image, the way Obsidian does. Pasting a YouTube link on its own line does this for you:

```md
![Launch talk](https://www.youtube.com/watch?v=dQw4w9WgXcQ)
```

- Works for YouTube, Vimeo, Loom, Figma, Google Maps, CodePen and Spotify.
- In Hatch, nothing loads until you click it, so opening a note never tells those sites you're reading it. YouTube uses its no-cookie player.
- On a published site the player loads lazily in a sandboxed frame.
- Any other web page written this way shows as a link card in Hatch.

## Components on published sites

Built-in and custom components render on published sites, with two limits: plugin data sources (`source`) don't fetch on published sites (they show the loading fallback), and plugin action buttons (`data-hb-action`) are disabled. Tabs, chart tooltips, copy buttons and carousel arrows use a small script served by the site itself. Copy buttons work on plain HTTP too and show "Copied" or "Could not copy".

## In the code

### Adding a block

Blocks live in `packages/blocks`:
- `defs.ts` lists each block's keys. Suggestions and checks come from those lists.
- `render.ts` turns a block into HTML for the editor and for sites.
- The site script is `BLOCKS_JS` in `index.ts`: hand-written text (`TABS_JS` in `render.ts`, `CHARTS_JS`, `COPY_JS` and `SCROLL_JS` in `interact.ts`, `SKETCH_JS` in `sketchStyle.ts`), not compiled functions, so it runs the same however Hatch was built. Keep it to plain ES2017 using only `document`, `navigator` and `setTimeout`, and change it with `wireCharts` or `wireCopy`.
- Sketches: `sketchParse.ts` reads one (problem marks, the agent guide) and holds `loadSketch()`, `sketchStyle.ts` has the styles and `SKETCH_JS`. Drawing (`sketch.ts`) and the handwriting (`sketchWidths.ts`, `sketchGlyphs.ts`, generated by `scripts/build-sketch-font.ts`) load on their own with `loadSketch()`, only when a note has a sketch: until then the block shows a stand-in about its size. Site builds and exports call it first. The editor side is `packages/editor/src/sketchView.ts`.
- Paste cleanup is `packages/editor/src/pasteClean.ts`. Component errors are framed by `codeFrame.ts`, and the making guide is `componentMakingGuide` in `makeGuide.ts`.
- `custom.ts` reads the vault's own components (`.hatch/components/`): it checks the template and CSS, and draws them. `makeGuide.ts` holds the guide for making one, with a pull quote as its example. A carousel is kept as a test fixture in `testdata/carousel.yaml`, not shipped. The app loads them in `packages/app/src/ownComponents.ts`.
