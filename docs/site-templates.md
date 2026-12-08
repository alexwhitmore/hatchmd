# Site templates and style

Give a blog or portfolio its own layout, typography and spacing without writing raw CSS. Themes set a site's colors, while templates and `style` settings control fonts, text size, type scale, spacing, column width, header, post lists and footer. Templates apply to blogs and portfolios only (docs sites have their own look in [docs-sites.md](docs-sites.md)). Everything lives in `.hatch/site.json`, typed and checked, so you, Publish settings and coding agents edit the same settings.

```json
{
  "title": "Ada Lindqvist",
  "kind": "blog",
  "folders": ["Blog"],
  "template": "quiet",
  "style": {
    "tagline": "Design Engineer",
    "width": 644,
    "type": { "h2": { "weight": 550 } }
  }
}
```

## Templates

| id | Looks like |
|---|---|
| `hatch` | The default: a sticky header, headings in a clear scale |
| `quiet` | One text size, headings by weight only, lots of room, the name with a line under it, warm off-white |
| `index` | Small type, every post on one page grouped by year, dark grey |
| `essay` | A book serif at 17px, warm paper colors, headings with presence, title and date rows |
| `compact` | Small sans type on the left, underlined links, nothing extra |

A template is only a starting point. Anything in `style` wins over it.

Colors: `style.colors` in the site's own settings win over everything. A template's colors (quiet, index, essay and compact have them) apply only until a theme is picked for that mode in `theme`.

### Your own templates

A look can be saved as a template in the vault, one file per template in `.hatch/site-templates/<id>.json`:

```json
{
  "name": "Small and plain",
  "help": "14px sans on the left, black on white",
  "base": "quiet",
  "style": { "size": 14, "width": 480, "align": "left" }
}
```

`base` is the built-in it starts from (leave it out for `hatch`) and `style` takes the same settings as site.json. A site picks it by its id: `"template": "small-and-plain"`. The site's own `style` still goes on top.

The id is the file name: lowercase letters, numbers and dashes, never a built-in's id. In the Look panel, "Save this look as a template" writes the file and picks it. To use a look in another vault, copy the file.


### Looks from plugins

A plugin with the `site` permission can bring looks too (`ctx.site.addLook`, see [plugins.md](plugins.md)). They show with your templates and are picked the same way. Your own template with the same id always wins, and a plugin's look with problems isn't offered.

## Style

Every setting is a named choice or a number in a range. `site.schema.json` (written next to `site.json`) lists them all with their ranges, so editors autocomplete and flag mistakes.

| Setting | Takes | What it does |
|---|---|---|
| `font.body`, `font.headings` | `sans`, `system`, `serif`, `book`, `mono`, or a name from `fonts` | Typefaces |
| `size` | 13 to 22 | Body text in px |
| `leading` | 1.2 to 2 | Body line height |
| `width` | 360 to 960 | The column in px |
| `scale` | 1 to 1.6 | Heading sizes: h3 is size × √scale, h2 size × scale, the title size × scale². 1 is flat, headings differ by weight only |
| `headingWeight` | 300 to 800 | |
| `space` | 0.75 to 2.5 | Vertical room. 1 is normal, 2 airy. Phones get a third of anything above 1 |
| `radius` | 0 to 20 | Corners of code, cards and pictures |
| `align` | `center`, `left` | Where the column sits |
| `header` | `bar`, `plain`, `stacked`, `none` | Sticky with a line, in the page with no line, the name above the tagline, or no header at all (/ still opens search) |
| `headerAlign` | `left`, `center` | The name on the left with the links on the right, or the name, tagline and links centered over the column. Centered, the footer is centered too, and its line is as wide as the column when the column is centered |
| `logoSize` | 16 to 96 | The logo beside the site name, in px. The picture is site.json’s `logo` (and `logoDark`) |
| `logoShape` | `square`, `round` | Soft corners, or a circle for a photo of you |
| `tagline` | text | A line under the site name |
| `nav`, `search`, `themeToggle` | `show`, `hide` | The header's page links, Search button and light/dark switch. Hidden search still opens with `/` |
| `hero` | `show`, `hide` | The home page's intro heading. Hidden, it stays for screen readers |
| `posts` | `list`, `stacked`, `rows`, `years`, `table`, `columns`, `grid` | How posts are listed. `table` has columns for title, tags (when any post has them) and date. `columns` puts the date in a narrow column on the left. `grid` is cards in two columns, with a post's cover on top |
| `postsLabel` | text | The heading over the home page's post list |
| `postDate` | `side`, `under` | Where a post's date sits in a list: on the right of its title, or on its own line under it (`list` and `rows`) |
| `rowLines` | `show`, `hide` | Lines between rows in `rows` post lists, post tables and tables in the text. Hidden, the rows sit on the page |
| `labels` | `quiet`, `strong`, `heading`, `side` | Home page section titles, including the home note's own `##` headings. `side` puts each title small and faint in a narrow column on the left with its section beside it, like a CV (stacked on phones) |
| `dates` | `show`, `hide` | Dates on posts and in lists |
| `readingTime` | `show`, `hide` | "4 min read" beside a post's date (off by default) |
| `views` | `show`, `hide` | "1,204 views" in post lists and beside a post's date (off by default, see [view-counts.md](view-counts.md)) |
| `related` | `show`, `hide` | Up to three posts that share tags, under each post (off by default). A tag on most posts only counts when nothing rarer is shared |
| `backlinks` | `show`, `hide` | "Linked from": published pages that link to a post, under it (off by default). Links inside `%% comments %%` don't count |
| `dropCap` | `show`, `hide` | A post's first letter large and dropped into the text, in the heading font (off by default) |
| `pager` | `cards`, `plain`, `hide` | Older and Newer under a post |
| `toc` | `hide`, `side`, `inline`, `float`, `rail` | On this page, on posts and pages with two or more headings (see Building blocks) |
| `footer` | `bar`, `plain` | |
| `hover` | `list`, `underline`, `dim`, `none` | Pointing at a post or project in a list: the list’s own look, the title underlines, the other rows fade, or nothing |
| `links` | `underline`, `subtle`, `plain` | Links in text |
| `italic` | `normal`, `serif` | Italic in a serif, set into sans text |
| `code` | `fill`, `outline` | Code as a tinted box, or outlined on the page color |
| `colors.light`, `colors.dark` | `{ "bg", "text", "accent" }` hex colors | Take the place of the site's themes. Hatch works out the rest and keeps text readable |
| `fonts` | `[{ "name", "file", "weight", "style" }]` | Font files (.woff2, .woff, .ttf, .otf) from the vault. They're copied with the site and .woff2 files are preloaded |
| `type.<role>` | `font`, `size`, `weight`, `tracking`, `leading`, `color` (`text`, `muted`, `faint`, `accent`), `case`, `italic` | One text role at a time |

A Markdown table whose header cells are all empty shows without its header row, so a table can be plain rows with a column on the right (dates, numbers).

The header slot note's text (see Header, footer and post slots) takes the `nav` text role, and `links: plain` applies to its links.

Text roles: `title` (a post's title and the home heading), `h2`, `h3`, `body`, `homeBody` (text on the home page only), `brand` (the site name), `tagline`, `nav`, `label` (section titles), `meta` (dates), `postTitle`, `postDesc` (in post lists, and in a `cards` list with `look: list` so projects match posts), `code`.

Pages cross-fading into each other is `"transitions": true` in site.json (Look panel, Details tab, "Fade between pages"). It's off by default, and readers who ask their device for less motion never see it.

## Building blocks

Some parts of a page come in several versions that swap whole: the header (`header`), post lists (`posts`), On this page (`toc`), Older and Newer (`pager`) and the footer (`footer`). The Look panel's Blocks tab shows each version as a small sketch, and the preview swaps it as you pick.

On this page is off until a site picks a version:

| `toc` | Looks like |
|---|---|
| `side` | A list beside the text that stays in view while reading. Where the screen is too narrow for it, it shows above the text |
| `inline` | A box above the text |
| `float` | A small button at the bottom of the screen that names the heading being read. It opens the list |
| `rail` | Short marks at the right edge, one per heading, that open into the list when pointed at. Narrow screens and touch get the box above the text |

Every version of On this page marks the heading being read using the same rules as the app's Outline panel. On this page appears on posts and pages with two or more `##` or `###` headings, never on the home page. Add `hide: [toc]` to a note's properties to leave On this page out.

### Your own blocks

On this page, post lists and Older and Newer can also be a component of your own (see [components.md](components.md)). Add `part:` to the component, then pick it in the Blocks tab or name it in site.json:

```json
"parts": { "toc": "dotted-toc", "posts": "post-tiles", "pager": "arrows" }
```

The site fills the component's keys, so it may only use the keys its part gives:

| `part` | Keys | Each item |
|---|---|---|
| `toc` | `title`, `items` | `title`, `link` (like `#setup`), `level` (2 or 3) |
| `posts` | `items` | `title`, `link`, `date`, `description`, `tags` |
| `pager` | `prevTitle`, `prevLink`, `nextTitle`, `nextLink`, `title` | |

In a `toc`, the link of the heading being read gets `aria-current="location"`, so `a[aria-current]` in the component's style marks it.

Plugins bring blocks the same way: a component added with `ctx.site.addComponent` that has `part:` shows in the Blocks tab, marked From a plugin. A name that isn't a component shows the built-in block, with a publish warning.

## The Look section preview

The preview above the Look section redraws as you change settings. Clicking a part of the page (the header, the post list, the footer or the text) opens the tab with that part's settings.

Links inside the preview open that page of the site so you can check post settings such as reading time, drop cap and the post slot. The back button returns to the home page. Pick **Desktop** or **Phone** to switch the width: **Phone** draws the page at 390px so you can check your site's phone layout.

## Header, footer and post slots

Notes can show on every page of a blog or portfolio, or under every post, set in site.json:

```json
"slots": { "header": "Parts/Links.md", "footer": "Parts/Colophon.md", "post": "Parts/Under posts.md" }
```

The header note sits beside the site name (one line of text, like `[twitter](https://…) / [github](https://…)`), and the footer note sits above the footer line.

Links work as they do in pages, and a link that starts with `/`, like `[blog](/posts/)`, goes to that address on the site, for pages Hatch makes such as the post list. The notes themselves don't need to be published.

The post note sits under every post's text, above "Linked from" and related posts: the place for an author card or a newsletter box.

Your own components from `.hatch/components` work in all three, so an author card can be one component used in one note.

In the Look panel they're "Words in the header" (Header tab), "Under each post" (Posts tab) and "Words above the footer" (Details tab).

The footer shows © and the site's `author` on the left. `"footer": { "copyright": false }` leaves that out (Publish settings, Footer links).

## Tab icon

Every site gets a tab icon.

Without one picked, it's the site name's first letter on a rounded square in the site's accent color (`favicon.ts`), plus a 180px `apple-touch-icon` for iOS when the builder can draw pictures (the app, or `hatch-site build` with Playwright).

To use your own, set `"favicon": "Brand/icon.svg"` (any picture in the vault) in site.json, or give the site a `logo`. `"favicon": false` leaves the tab without one.

## Series

Posts that belong together name the same series in their properties, and each one shows a small box above its text: "Part 2 of 4 in Grids", with every part linked in date order.

```md
---
date: 2026-02-01
series: Grids
---
```

A series needs at least two published posts. Related posts never suggest a post's own series parts, since the box already links them.

Two more properties show beside the date when a note has them, for digital gardens: `stage: seedling` (or budding, evergreen, any short word) as a small label, and `updated: 2026-03-02` as "Updated Mar 2, 2026" when it's later than the date. With `header: none`, every post gets a "← All posts" link above it so readers can still get around.

## Link previews

Posts without a `cover` get a generated link preview card (for X, Slack and iMessage) showing the title, site name and date in the site's colors and heading font. Hatch saves each card beside the post as `card.<hash>.png` and updates the hash when the title changes so previews refresh.

Publishing or downloading from the app generates link preview cards once `url` is set in `.hatch/site.json` (without `url`, Hatch does not generate cards because preview tags need the site address). Set `"cards": false` in `.hatch/site.json` to turn generated cards off. A post with a `cover` uses its cover instead.

## Home pages

The home note decides the order. Its `##` headings become sections, a `cards` block with `look: list` is a quiet list of projects, and a `posts` block puts the post list where you want it (otherwise it goes at the end):

````md
## Today

Working on a course about careful interfaces.

## Projects

```cards
look: list
items:
  - title: Ripple
    text: A tiny notification component.
    link: https://example.com/
```

```posts
title: Writing
```

## More

Find me on [GitHub](https://example.com/).
````

## Pictures

Every published site (blog, portfolio, pages and docs) opens a picture full screen when the viewer would show it clearly bigger than the page does: 1.2 times or more, wide or tall, using the biggest file in its `srcset`.

Click it or press Enter. A picture that wouldn't get bigger, like a wide screenshot on a phone, stays a plain picture, and this is checked again when the window changes size or the phone turns.

- The picture grows out of the page and shrinks back into place, using the browser's View Transitions. Browsers without them, and readers who turned on reduced motion, get a plain fade or none.
- With more than one picture on the page, the arrows, the arrow keys (Home and End for the first and last) or a swipe step through them, and "2 of 5" says where you are. Closing lands on the picture you ended on, scrolled into view.
- Escape, a click outside the arrows or Close puts it back, and focus returns to that picture.
- On a phone, a drag on the viewer never scrolls the page behind it, and pinch zoom still works.
- Pictures inside links, cards and demos stay as they are. Pages without pictures don't load the script.

## Preview, build and measure from the command line

```sh
npx -y -p @hatchmd/publish hatch-site preview <vault folder> [--port 4321]
npx -y -p @hatchmd/publish hatch-site build <vault folder> [--out site] [--url https://example.com] [--cloudflare-analytics]
npx -y -p @hatchmd/publish hatch-site measure <url> [--json]
```

(Installed, the command is `hatch-site`.)

- `preview` builds the vault's site, serves it at http://localhost:4321/ (this computer only, with clean addresses) and rebuilds on every change in the vault, reusing the pages of notes that didn't change. It prints publish warnings and style problems after each build.
- `build` writes the site to a folder for any static host, such as Cloudflare Pages, Netlify or GitHub Pages. It goes to `site/` in the vault unless `--out` says otherwise, replaces an earlier build there and refuses a folder that holds anything else.
  - It adds a `_headers` file, which Cloudflare Pages and Netlify read, with the same content security policy Hatch's server sends and a year of caching for files named by their content (`staticHeaders()` in `staticHost.ts`).
  - `--url` sets the public address for this build (canonical links, feed, sitemap) without changing site.json. With it, a blog or portfolio also gets link preview pictures for the home page and every post without a cover, drawn with Playwright when it is installed.
  - `--cloudflare-analytics` lets Cloudflare Web Analytics (free, no cookies) through that policy. Turn Web Analytics on in the Pages project and Cloudflare adds its script.
  - A site that shows view counts also gets a `_worker.js` and `_routes.json` for Cloudflare Pages ([view-counts.md](view-counts.md)).
  - A static copy includes pages, feeds, search and assets. Forms, votes, newsletters and private sites need a Hatch server.
- `measure` opens a live page in a browser (it needs Playwright), reads its colors, text font, size and line height, column width and position, headings and header, and prints a starting `style` for site.json. Everything is clamped to the settings' ranges, and what has no setting (a font Hatch doesn't have, a column narrower than 360px) is listed under "Not carried over". `--json` prints the raw numbers too. It only visits the address you give it.

## Checking

`checkStyle(template, style)` from `@hatchmd/publish` returns every problem in plain words with where it is (`style.width is 2000; it takes 360 to 960.`). Publishing lists the same problems as warnings. A site still builds with problems: what can't be used is left out, and nothing in `style` can add raw CSS.

## Styling a site with agents

Follow these rules when an agent updates a site's look:

- Over MCP, call `site_look` first for every setting, its range, the plain words that map to it ("airier" is `space`, "bolder headings" is `headingWeight`), the templates and the site's current style with its problems. Call `check_site_style` before saving.
- Without MCP, read `styleGuide()` from `@hatchmd/publish` and the `Asks:` part of each description in `site.schema.json`.
- Change the look by editing `template` and `style` in `.hatch/site.json`. Don't write CSS for anything a setting covers.
- Start from the template closest to what you're matching, then change the fewest settings.
- To make a look reusable, write it to `.hatch/site-templates/<id>.json` (see [Your own templates](#your-own-templates)). `site_look` lists saved templates and their problems.
- To match an existing site, run `hatch-site measure <url>` for a starting style, then compare by eye with `hatch-site preview` and adjust spacing between sections, section titles and the post list look.
- Use the `css` setting (a stylesheet in the vault) only for the rare detail `style` can't express.

## In the code

- `packages/publish/src/siteStyle.ts`: templates, the rules, `checkStyle`, `resolveStyle` and the schema.
- `packages/publish/src/siteStyleCss.ts`: the CSS a resolved style writes.
- `packages/publish/src/siteTemplates.ts`: templates saved in the vault: reading, checking and saving them.
- `packages/publish/src/site-cli.ts`, `staticHost.ts` and `styleMeasure.ts`: the preview, build and measure commands.
- `packages/publish/src/styleFields.ts`: every setting's label, group, choices and plain asks. The Look panel (`components/SiteLook.tsx`) is drawn from it.
- `packages/publish/src/templates.ts`: the header (tagline, hidden parts) and post list variants.
- `packages/publish/src/siteBlocks.ts`: On this page's versions and their CSS, and drawing a component in a block's place. `SITE_PARTS` in `packages/blocks/src/siteParts.ts` says what each part gives. The Blocks tab is `components/SiteBlocks.tsx`; the heading script is `tocSite.ts` (built into `tocScript.ts` by `scripts/build-site-toc.ts`).
- `packages/publish/src/site.ts`: applies it to blogs and portfolios, fonts, and the `posts` block.
- `packages/publish/src/renderCache.ts`: `createBuildCache()`, kept between builds (`buildSite(vault, config, { cache })`) so a rebuild only parses and draws notes that changed. Previews use it; output is the same without it.
- `packages/publish/src/pictures.ts`: the picture viewer every site gets (`pictures.js` and its CSS), loaded only by pages with pictures in their text.
- Tests: `packages/publish/src/siteStyle.test.ts`.
