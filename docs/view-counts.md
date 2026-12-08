# View counts

Show how many times each post on a blog or portfolio was read (like "1,204 views") in post lists and beside a post's date. View counts require Hatch hosting on a plan with site analytics or Cloudflare Pages with a D1 database, and stay empty on other static hosts. Because view counts are public counters with no cookies, repeated reloads can add to a count. Turn view counts on in **Settings**, **Publish**, **Look**, **Posts**, **View counts**, or in `.hatch/site.json`:

```json
{ "style": { "views": "show" } }
```

The Look preview shows made-up numbers so you can see where they go. A post with no views yet shows nothing there.

## How view counts work

When Hatch builds a site with view counts enabled, it leaves an empty placeholder wherever a count goes, naming the page by its path (`<span class="views" data-views="/posts/hello/"></span>`). Whatever serves the site fills those placeholders in as it sends the page, so the numbers are in the HTML from the start with no client script and no layout shift.

Nothing about readers is stored. A count is one number per page. No cookie is set, and no address or browser is kept. Crawlers, link previews and prefetches don't count. If a browser prefetches a page, a small script reports the view only once the reader opens it.

Hatch's server and the Cloudflare Pages worker read the same marks and format counts the same way.

## On Hatch's server

Published sites already count visits on plans that include site analytics. The server also keeps each page's views since counting began (`site_page_total`, up to 5,000 pages a site), reads them at most once a minute, and fills the marks in. The page's ETag changes when its numbers do. On a plan without analytics the marks stay empty.

## On Cloudflare Pages

Running `hatch-site build` (from `@hatchmd/publish`) detects the marks and adds a `_worker.js` file for Cloudflare Pages, and a `_routes.json` that sends it only the folders that hold pages. The worker counts in a D1 database and fills the marks in. To set it up once:

1. Create a database: `npx wrangler d1 create hatch-views`.
2. Bind it to the Pages project as `VIEWS`: in the dashboard (Settings, Bindings, D1 database), or with a `wrangler.toml` beside the built folder that names it under `[[d1_databases]]` with `binding = "VIEWS"`.
3. Deploy as usual. The worker makes its table on the first visit.

Without the binding the site is served as it is, with empty marks. Other static hosts ignore `_worker.js`, so the marks stay empty there.

Cloudflare's free plan allows 100,000 Worker requests and 100,000 D1 database writes a day. The worker counts only pages the site publishes, up to 5,000 pages per site. As on any public counter, loading a page many times still adds to its count.
