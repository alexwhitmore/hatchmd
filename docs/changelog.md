# Changelog

Track changes to Hatch's public API across releases: the `@hatchmd/*` npm packages, the vault format, the server's HTTP API and the plugin API ([stability.md](stability.md) says what each covers). Each release groups entries under Breaking, Deprecated, Added, Changed and Fixed.

Add to "Unreleased" in the same pull request as the change. On release, it becomes the new version's heading (see [npm.md](npm.md)).

## Unreleased

### Added

- `@hatchmd/sessions`: `caughtWindows()` and `CaughtWindow`, the mistakes caught in the last days against the same span before. `scripts/caught.ts` takes `--days` and `--until`, and leaves out sessions a script ran.
- Kept notes go to an agent session once, not on every prompt that matches them.
- Synced history names the agent that saved a version ("You, via Codex"), and never folds an agent's save into its person's 5-minute burst, so the text from before an agent wrote is always there to restore. Server API: `PUT /api/sync/vaults/:vault/file` takes `agent`, and history versions carry `agent`. `@hatchmd/vault`: the agent log keeps each note's `hash`, `agentWhoWrote()`, `newestAgentWrites()`, `sha256Hex()`. Server migration 28.
- Spreadsheet import: a sheet laid out like a page (a plan, budget or schedule) comes in as one note with its headings, notes and a table per group. The dialog starts there for such sheets, and the Table layout is now called One note.
- Spreadsheet import: a line break in a cell becomes a space, and dates shown without a year (`m-d`) come in as shown (`6-8`). `@hatchmd/import`: `Sheet.at`, `Sheet.merges`, `Merge`, `shownDate()`.
- Import notes is in the sidebar's + menu. On a phone, and with 7 or more columns, a table gives each column room and scrolls sideways.
- The app at 760px and up: the open page sits on one panel inset from the window, and the sidebar and docked side panel sit on the quiet background with no dividers (`styles/43-panel.css`). The Mac window buttons move down 4px to center with the top rows.
- Settings, Appearance, Contrast (Standard, More, System). `@hatchmd/theme`: `moreContrast()`, `wantsMoreContrast()`, `ContrastPreference`. The app sets `data-contrast` on the page, and `tokens.css`'s `prefers-contrast` fallback applies only where it isn't set.
- `@hatchmd/theme`: `toOklch()`, `fromOklch()`. `ensureContrast()` now changes lightness only (in OKLCH) and moves no further than it needs to, so readable links, tags, code and status colors keep their hue.
- `@hatchmd/publish`: `BuildOptions.firstPaint` (on in `hatch-site build` and Publish): pages carry their style sheet and the line that sets light or dark, mode.js loads deferred, and a picture near the top loads first, so the first paint waits on nothing but the page. The site policy (`SITE_CSP`) names the two inline scripts by hash. `fingerprint()` takes it as a fifth argument. `hatch-site build` makes WebP copies of pictures too, in Playwright's browser.
- `sketch` blocks: plain lines like `idea -> draft -> ship` drawn as a hand-drawn diagram in the theme's colors, drawn in stroke by stroke (`direction`, `title`, `animate: off`). `@hatchmd/blocks`: `parseSketch()`, `sketchProblems()`, `loadSketch()` (the drawing code loads on first use), `Sketch`, `SKETCH_JS`, `BlockDef.syntax`.
- Search filters: `#tag` or `tag:`, `path:`, `file:`, a property some note has (`status:done`, `[status]`), `"exact words"`, and `-` in front to leave notes out, in the app's search and the MCP `search_notes` tool. `@hatchmd/search`: `parseQuery()`, `hasFilters()`, `matchesFilters()`, `rankingText()`, `hasTag()`, `QueryPart`, `SearchOptions.only`. `@hatchmd/vault`: `Vault.parseQuery()`, and `Vault.search()` takes `typing`.
- The phone app: Add icon, Add cover and Add a property are in the note's ⋯ menu instead of above the note, so the text starts higher. The sidebar has no lines across it.
- The phone app: the note's buttons float on cards over the text, which scrolls on under them, and a bar along the bottom holds back, forward, search and a new note (it slides away while you scroll down or type). Settings groups its sections on cards. Switches and tasks give a light tap. The editor's format bar floats as a card, with Hide keyboard on a card of its own (`.h-kbbar-card`).
- Vault format: `.hatch/agent-writes.jsonl`, one line each time an agent tool (the MCP server's write tools, the in-app chat) changes a note: `{"at", "path", "agent"}`. Sync merges it like the move log. `@hatchmd/vault`: `AGENT_LOG_FILE`, `recordAgentWrites()`, `readAgentLog()`, `parseAgentLog()`, `mergeAgentLogs()`, `mergeLogLines()`. `@hatchmd/icons`: `attention`.
- `@hatchmd/editor`: a format bar on top of a phone's keyboard (heading, bold, italic, bullets, task, indent, the `/` menu, undo, redo, Hide keyboard), in the core set as `KeyboardBar`. It shows only on a touch screen while the editor has the focus. `@hatchmd/ui-dom`: `reportKeyboardBar(height)` keeps menus and the caret clear of such a bar. `@hatchmd/icons`: `heading`, `indent`, `outdent`, `keyboardOff`.
- `@hatchmd/publish`: a docs page can be an HTML file too. A `layout: blank` note with `html: file.html` is drawn from that file the way `landing.html` draws the home page (cleaned, its `<style>` kept inside the page). `Page.htmlFile`.
- Every `@hatchmd/*` package ships its docs as an Agent Skill in `skills/<name>/SKILL.md`, so `npx @tanstack/intent list` (and other tools that read skills from `node_modules`) finds it for the version installed.
- `@hatchmd/ui-dom`: `reportKeyboard(cover)` tells the editor how much of the screen the on-screen keyboard covers, so the toolbar sits above it.
- `@hatchmd/sessions`: mistakes the person caught in handed-over work, by kind, and whether each kind's check made it rarer: `caughtIn()`, `findCaught()`, `saidIn()`, `caughtReport()`, `caughtNext()`, `CAUGHT_KINDS`. A repo lists its checks per kind in `scripts/guards.json`; `scripts/caught.ts` prints the report.
- `> [!agents]` and `> [!humans]` callouts: on a published site the first is left off the page and kept in its Markdown copy, the second shows on the page and is left out of the Markdown. `@hatchmd/text`: `RenderHooks.readers`. `@hatchmd/icons`: `s-agents`, `s-humans`.
- `@hatchmd/publish`: docs sites with `url` set publish an agent skill at `.well-known/agent-skills/` (Agent Skills discovery 0.2.0), so `npx skills add <site>` installs it. site.json `skill`: `false`, or `{ name, description }`. Hosted sites accept that one dot folder.
- `@hatchmd/blocks`: chart axis labels read dates short (Dec 1, with the year where a new one starts) and never run together: dates show every few labels where all won't fit, names are cut with … to fit. Shared with the collection chart view: `dateLabels()`, `axisTexts()`, `cutToFit()`, `labelWidth()`, `labelSteps()`, `CHART_BUCKETS`, `BASES_CHART_BUCKETS`, `ChartBucket`.
- `@hatchmd/blocks`: charts from zero put grid lines on round steps (0, 2, 4 or 0, 5k, 10k), not quarters like 2.5 or 12.5.
- `prompt` blocks: a prompt readers hand to their own AI agent, with an optional install command, a copy button and Open in Claude Code, Codex or Cursor links (`apps` also takes `claude` and `chatgpt`). `@hatchmd/blocks`: `PROMPT_APPS`, `DEFAULT_PROMPT_APPS`, `promptApp()`.
- `@hatchmd/publish`: docs pages and folders take an `icon` property (a Lucide name, an emoji or a picture in the vault), drawn before their name in the sidebar.
- `@hatchmd/publish`: site builds warn about properties that won't read: a `date`, `created` or `updated` that isn't a date, and values that don't fit their type in `.obsidian/types.json`.
- `@hatchmd/publish`: `hatch-site` takes when each page last changed from its last Git commit, so a site built from a fresh clone (Cloudflare Pages, Vercel) no longer shows the build day as Last updated on every page. `BuildOptions.changedAt` passes the times in; the sitemap's `lastmod` uses them too.
- Work notes: one folder's agent sessions read apart, their notes kept in a vault of their own and handed only to agents in those repos.
- Agent notes follow a repo whose remote moved, by the folder in the note.
- `@hatchmd/sessions`: `keptOnTheirOwn(proposals)`, the notes Hatch keeps without a press: the person's decisions and agents' lines that couldn't steer the next agent.
- `demo` blocks take `fit: true`: the frame takes its page's height once it loads, so nothing inside scrolls and the reader's scroll never gets caught in it.
- `@hatchmd/editor`: `editor.subscribe()`, `hasUnsavedChanges()` and `markSaved()`, `editorStatus(editor)` (active marks, block, list, counts, undo and redo, unsaved, focus), and the React hooks `useEditorState(editor, select)` and `useEditorStatus(editor)`, which re-render only when what they read changes.
- `@hatchmd/theme`: every `--h-*` token described in `TOKENS` (what it does, kind of value, default, the words that mean it), with `checkTokens()`, `findTokens()`, `tokenGuide()`, `themeSchema()`, and `toDesignTokens()` / `fromDesignTokens()` for the W3C Design Tokens format. Theme files may be design tokens files. MCP tool `design_tokens` (find and check).
- `@hatchmd/bases`: a view's `groupBy.order` puts board columns in that order and shows them even when empty (`GroupRule`, `groupByYaml()`). Chart views take `min` (where the scale starts) and `title`.
- `@hatchmd/publish`: `footer.copyright` in site.json. `false` leaves "© author" out of the footer.
- Plugin API: data sources. The `data` permission gives `ctx.data.addSource`, `addAction` and `refresh`. The `local` permission gives `ctx.local.run`, `fetch` with a key and `hasSecret`, for the commands and keys a manifest's `local` block lists (desktop app only). Components read a source with `data: { source: plugin/name?q={{key}} }`, charts with `source:`, and buttons run actions with `data-hb-action`.
- `@hatchmd/blocks`: `DataSpec.source` and `owner`, `DataProblem` (a render context's `data` may return one, and it shows as a line under the block), `RenderContext.actions`, `parseSource()` and `SOURCE_EVERY`. `every` takes `30s` and `1m` for sources.
- `@hatchmd/editor`: `onAction(address, { owner })` and `actionTitle(address)` options, for component buttons with `data-hb-action`.
- `@hatchmd/platform`: `Platform.local` (`LocalBridge`), the desktop's commands and keys for plugins.
- `@hatchmd/platform`: `Platform.vaults` and `SavedVault`, the desktop's list of named vaults to switch between (list, open, rename, forget).
- `@hatchmd/editor`: `onNewPage` and `onInsertTemplate` options. The `/` menu lists Page and Template only when they're passed, Collection only when `embedBlock` draws ```` ```base ````, and Page tree, Post list and Demo only with `pageTree`, so an editor outside Hatch no longer offers items that do nothing. `SlashItem` takes `when(options)`, and `apply` gets the options as a third argument.
- `@hatchmd/editor/style.css`: a `.h-btn.ghost` with `aria-pressed="true"` shows as on, for toolbar toggles next to the editor.
- `@hatchmd/blocks`: components take `more: rows` (or `more: { key: rows, step: 25 }`): a long list drawn 50 items at a time with a Show more button and a count, up to 1,000 items from block values or a source. `showMore()`, `moreShown()`, `wireMore()`, `redrawKeepingMore()`, `moreRow()`, `MORE_JS` (in `BLOCKS_JS`), `DataKey.max`, `CustomPart.more` and the `TNode` type. The editor keeps each list open across redraws.
- `@hatchmd/blocks`: charts take `format: currency` (with `currency: EUR`, say) or `format: percent`, which writes the axis, the values over bars, the tooltip, the legend and the screen-reader table as money or percentages, and `colors: [teal, gray]` to pick each series' color. `CHART_COLORS` lists the names.
- `@hatchmd/editor`: a table whose last row starts with **Total** keeps that row's sums current as numbers change (numbers written like the column, a Total cell holding words or the caret left alone). The row menu's Add total row, and the `addTotalRow` command, add one. Sorting keeps the Total row at the bottom.
- `@hatchmd/theme`: `deriveTheme()` keeps info, warning, danger and success words readable (4.5:1) on the page, cards and their own tinted backgrounds, and `checkTheme()` checks those pairs.

### Changed

- `@hatchmd/editor`: a page that uses `createEditor` alone loads about 10 kB less (gzip): unused block code is dropped by the app's bundler. `@hatchmd/blocks`: `KeySpec.values` and `DataKey.values` are `readonly`.
- `@hatchmd/editor` draws diagrams with Mermaid 13 (11 and 12 still work in an app that has one). The first flowchart loads 189 KB of code, not 688 KB, and diagrams hold no HTML. ELK layouts and the hand-drawn look fall back to the normal ones. Labels are lettered in `--h-font-ui`, and `$$math$$` in a label is drawn by `@mermaid-js/plugin-math`, loaded for the first diagram that has any.
- The MCP server tells agents the vault holds the person's decisions, preferences, plans and rules: search it before answering what they decided or asking them, and save "remember this" there rather than in the agent's own memory. On a Mac trial, Claude Code searched the vault on 0 of 4 such questions, and on 4 of 4 with the same hint in CLAUDE.md.
- `@hatchmd/sync`: `SyncStatus`, `SyncStatusKind` and `SYNC_OFF` live in their own module (still exported from the package as before), so an app can show sync state without bundling the sync client.
- `@hatchmd/publish`: every picture in a page's text opens in the picture viewer, not only ones the viewer would show bigger, so readers don't have to guess which do. Icon-sized pictures (under 64px) and pictures in links stay as they are.

### Fixed

- Past-session search for agents in a folder of repos (`~/dev`) found nothing unless they named a repo. It now answers for every included repo in the folder and says which repo each session is in.
- Markdown code with a long line of unclosed `{%` highlighted in time that grew with the square of its length (a 40 KB line took 170 ms, more on a slow machine). It now stays linear.
- Theme colors made readable now always move away from the background. A theme whose text was lighter than one of its code or status colors turned that color white or grey.
- Secondary text is checked on the app window too (`windowBg()` in `@hatchmd/theme`), so Rosé Pine Dawn's sidebar text reads at 4.5:1 again.
- More contrast now reaches tag colors, tag remove buttons and progress bars, and stays on while you try a theme in Theme studio.
- Touch tablets no longer cut off the top bar's focus ring. Light themes get the search button's hover back and a clearer open side panel tab. Theme previews in Settings show the page panel.

- On a phone: a subpage's title typed just before a swipe back renamed the parent note (both were "Untitled"); it now renames the subpage. A tap on a page row beside its title opens the page, and Enter with a page link picked adds a line after it instead of replacing the link. Enter on two empty lines at the end of a code block leaves it (Shift-Enter does too). The first picture picked from the `/` menu was sometimes lost.
- A click or a tap below a note's last block puts the caret on a new line after it, whatever the block is. Below a table, code, a diagram or a picture it used to go into that block, and on a phone there was no way to write after it. `@hatchmd/editor`: `editor.focus('below')`.
- The iPhone app no longer closes when you add a picture or video (or take one). Its Info.plist now has the camera, microphone and photo library usage strings iOS requires, added after every `cap sync` by `apps/mobile/scripts/ios-permissions.mjs`. A test fails when the app gains a way to ask for a permission that has no string.
- On a phone, a tap on a link opens it (a note link opens the note, a web link opens in the browser) and a long-press picks it to edit, with its toolbar. Settings leaves out the Status bar switch in the phone app, which has no status bar.
- On a phone, a tap in the `/` menu or the `[[` suggestions picks the row it lands on. The list used to jump back to its top under the finger, so Table could insert a diagram. Picks and links act on the tap's end, so what they open isn't under the finger when it lifts.
- `@hatchmd/search`: Chinese and Japanese notes can be found by any word in them, not only the first characters of a sentence. A run of text with no spaces is indexed as every pair of characters plus each character, the way search engines read these languages, so `住んで` finds `東京都に住んでいる` and snippets show the matching line. `tokenize(text, forIndex)` takes the second argument for what's indexed. Published sites' search does the same.
- `@hatchmd/mcp` installs without the editor, Mermaid or tsx: `npx @hatchmd/mcp` now fetches 124 packages (43 MB) on first run, not 258 (268 MB). `@hatchmd/comments` keeps its own `TextAnchor` type, the same shape as the editor's.
- `@hatchmd/markdown`: note properties read the way Obsidian and every YAML 1.2 reader read them: a `#` after a space starts a comment (`title: Issue #5` is `Issue`), `True`, `NULL`, `0x1F` and `1e3` are values, and a title wrapped onto the next line is one title. A block that isn't valid YAML is read one entry at a time, so one broken line no longer changes the others.
- `@hatchmd/markdown`: `stringifyFrontmatter` quotes text with a trailing space and keys like `True` or `1e3`, which YAML would read back as something else. `setFrontmatterField` can change a list with blank lines or empty items, and an inline list with a comment after it.
- `@hatchmd/yaml`: a blank line in a wrapped value is a line break, `|+` keeps exactly the trailing lines it had, `>` keeps blank lines before its first line and the breaks around more-indented lines, and a plain key may hold a quote (`it's: yes`).

- `@hatchmd/editor`: sorting a table column of numbers orders them by value, so 2,140 comes after 1,000 and $-amounts sort as amounts.
- `@hatchmd/search`: snippets come from the line that holds the most query words, and query words also match other forms through their stem ("deploying" finds "deploy"). `stem()` is exported from the tokens module.
- `@hatchmd/blocks`: on a phone, a chart with many labels keeps the newest one (every other label is dropped counting from the end). Show more's count reads "Showing 50 of 500".
- `@hatchmd/blocks`: a component's size limit counts each character once. Nested markup used to count several times, so a component could stop drawing at a fraction of its limit.
- `@hatchmd/editor`: a mark an extension adds (underline, say) is saved as its plain text. It used to write `undefined` around it.
- `@hatchmd/editor`: on a computer, the `/` menu stays at the caret in a narrow window or frame. Only phones get the full-width menu.
- Static sites (`hatch-site build`): demo pages load module scripts and the chunks they import, since their files are sent with CORS. The copy button on code blocks stays readable on phones.

## 0.2.0 (2026-12-06)

### Breaking

- `@hatchmd/editor` is unstyled: `createEditor` and `HatchEditor` no longer put CSS in the page, and the `styles` option is ignored. Add `import '@hatchmd/editor/style.css'` for the editor's look (or `theme.css`, `ui.css`, `editor.css` for parts of it).
- `<hatch-editor>` still brings its styles unless it has `unstyled`, and `installEditorStyles()` does it from JavaScript where CSS can't be imported. A bundle that doesn't call it leaves the stylesheet out of its JavaScript (13 KB gzip).
- `@hatchmd/editor`: code blocks are colored only with `codeHighlight()`, which `hatchKit()` includes. An editor made with the core set alone shows code plain and leaves the tokenizer out of its bundle (3 to 5 KB gzip). `codeHighlight({ highlighter })` takes another tokenizer, such as Shiki or lowlight.
- Server: accepting or declining a vault invite needs a confirmed address or the code from the invite's link (`code` in the body). Invites made by the sharing API return that code once as `link`. Without mail, invites no longer list for unconfirmed accounts, and workspace invites are refused (`mail-required`).

### Added

- `@hatchmd/markdown`: `reviseSource(src, fresh)` writes a changed block over its old source, so the lines, `_` or `*` and table rows a change didn't touch keep their bytes. `serializeDocument` and `@hatchmd/editor` use it.

- Routines read RSS and Atom feeds as well as JSON: `parseFeed` and `looksLikeFeed` in `@hatchmd/routines`. `deploy/Dockerfile` has a `runner` target, and `deploy/runner.compose.yml` runs it on its own ([routines.md](routines.md#with-docker)).
- Site style settings `headerAlign` (`left`, `center`), `postDate` (`side`, `under`), `rowLines` (`show`, `hide`) and `labels: side` for blogs and portfolios ([site-templates.md](site-templates.md#style)). A Markdown table with an empty header row shows without it on sites.
- `tabs` and `steps` blocks take settings on their own lines above the first tab or step: tabs `sync: <name>` or `sync: off` and `open: <tab>`, steps `start: <n>` ([components.md](components.md)). `tabsHtml` takes `open`, and `sameTab` matches a tab by name.
- `@hatchmd/blocks`: live data for your own components. A `data` field reads a public JSON address (`url`, `every`, `keys` with `from` paths), values show in notes, are read at build, and `hatch-site build` adds a Cloudflare Pages worker that keeps them current. New exports: `readData`, `dataUrl`, `pickData`, `loadData`, `NUMBER_PARTS` and `{{n.short}}`, `{{n.grouped}}` for number keys ([components.md](components.md#live-data)).
- `hatch-runner` (`@hatchmd/runner`) runs a vault's routines on a machine that stays on, once you approve each file, with keys bound to hosts in its own `runner.json` ([routines.md](routines.md)). `@hatchmd/net`: `getPublic`, a capped https GET to public addresses only, and the address checks the server's webhooks use.
- `@hatchmd/routines`: the routine format (`.hatch/routines/<id>.yaml`), `checkRoutine`, and `runRoutine` with ports for fetch, clock and state. `@hatchmd/mcp`: `routines`, `check_routine` and `save_routine` ([mcp.md](mcp.md#routines)). `addToSection` in `@hatchmd/markdown`. `secretsIn(text, { headers: true })` also finds bearer headers and passwords in addresses.
- `@hatchmd/blocks`: charts read live data. A chart takes `url`, `x` and `y` paths (`downloads.*.day`), `every` and `last`, is drawn at build and kept current by the Pages worker. Data keys of type `list` or `items` take `first` or `last` to keep part of a long list. New exports: `chartData`, `liveChart`, `redrawLive`, `LiveComponents`, `LiveValues` ([components.md](components.md#charting-live-data)).
- Server: sites hosted by Hatch keep live components and charts current, read from public https addresses only (checked on the address connected to). Hosted builds keep their live marks and ship `_live.json`, which the server never serves. `@hatchmd/blocks` exports `LIVE_MANIFEST`, `LIVE_BLOCKS_PER_PAGE` and `LIVE_PAGE_BYTES` ([components.md](components.md#live-data)).
- `@hatchmd/mcp` and the AI SDK tools: `search_notes` adds up to two notes linked with its top hits, marked `related` ([mcp.md](mcp.md#tools)).
- `@hatchmd/mcp`: the prompt `find_repeat_work` has an agent propose a lasting home for chores it keeps redoing by hand ([mcp.md](mcp.md#turning-repeat-work-into-something-that-lasts)). `repeatWorkPrompt` is its text.
- `@hatchmd/mcp`: `report_friction` notes what slowed an agent down as one line in `Agent friction.md`, and `vault_guide` returns the last ten as `friction` ([mcp.md](mcp.md#what-slowed-agents-down)). `FRICTION_NOTE` names the note.
- Encrypted sync: a delete carries a proof sealed by the deleting device (`proof` on `DELETE /api/sync/vaults/:vault/file` and on deleted entries in `changes`, `SyncApi.remove(path, base, proof?)`). Devices keep a file whose delete has no valid proof.
- Encrypted sync: `encryptedApi` returns an `EncryptedSyncApi` with `takeProblems()` (`IntegrityProblems`), and `SyncStatus` has `untrusted` and `unconfirmedDeletes`, shown in Settings, Sync until dismissed (`dismissWarnings`). Deletes from older versions of Hatch in an encrypted vault show there too.
- `@hatchmd/mcp` and the AI SDK tools: a write that holds an API key, token or private key is refused whole ([mcp.md](mcp.md#tools)). `secretsIn` in `@hatchmd/sessions` names the kinds of key in a text.
- API reference Try it: the Token field says how to get one (the scheme's description), and Send waits while Base URL is a placeholder like `your-server` or `*.example`. Tabs show keyboard focus with the site's own ring, and disabled site buttons fade.
- API reference pages: child fields open in a light box under "Show 3 fields", and fields of an answer leave out length and range rules (they stay on what a caller sends).
- API reference sidebars list each endpoint by a short name on one line, with its method in a fixed column on the left. Hatch's own API gives every route a short title (`TITLES` in `@hatchmd/api`). The route's summary opens its page.
- API reference setting `tryAnyServer`: Try it sends to the Base URL a reader types, so people can call their own self-hosted server. Hatch's own docs turn it on.
- `@hatchmd/webmcp`: when another script on the page already took a tool's name, `registerTools` says which name and how to fix it. `UI_SDK_TOOLS` lists the names UI SDK's components use. [webmcp.md](webmcp.md#use-hatch-webmcp-tools-with-ui-sdk) shows Hatch's tools and UI SDK's on one page.
- `@hatchmd/platform`: `capture` (the desktop's quick capture switch and hotkey, `CaptureChoice` with its `defaultHotkey`), `onFilesChanged` and `onBeforeFileChange` on `Platform`.
- Publish settings: Languages, with how many pages each language has translated. `languageName`, `siteLanguages`, `translationOf` and `WORD_LANGUAGES` in `@hatchmd/publish`.
- API reference pages have a Base URL field above the code samples: a reader types their own server once (or picks one of the spec's servers) and every sample on the site uses it. Kept in that browser only.
- API reference pages list the headers each answer carries and show them in its example. Hatch's own API documents `X-Request-Id` on every answer and `Retry-After` on refusals.
- Every `@hatchmd` package ships `docs/llms.txt` and its guides, so coding agents read docs for the installed version from `node_modules` ([npm.md](npm.md#docs-for-agents)).
- Site setting `words`, and the site's own words (Search, On this page, Previous, Copy page, Last updated) in each page's language: Japanese, Chinese, Korean, Spanish, French, German, Portuguese, Italian and Russian built in. A site in one language other than English needs only `languages: ["fr"]` ([docs-sites.md](docs-sites.md#the-sites-own-words)).
- Docs sites: the API overview lists endpoints instead of a table, and two-column tables stack on phones.
- Shared UI: `InviteLinkField` (Join with an invite link) and `readInviteLink` let apps built on Hatch accept invite links. The team app's Sync with a vault and the wiki's Team and sync take an invite link.
- Site setting `image`: a picture in the vault that link previews show, as a large card, for every page without its own cover or card ([docs-sites.md](docs-sites.md)).
- Site setting `languages`: sites in more than one language, from translations named `Guide.ja.md` or kept in a `ja/` folder, with a language menu, `hreflang` links and the original shown where a translation is missing ([docs-sites.md](docs-sites.md#translations)). Pages get `sortTitle`.
- `pages` block (Page tree): a folder's notes as nested links with their descriptions, or as cards, live in the editor and on sites. `pageTree` and `treeFolder` in `@hatchmd/blocks`, `pageTree` in the editor's options. Docs import turns `<DocsCategory>` and `<DocCardList>` into one.
- Server: `HATCH_SIGNUPS` (`open`, `invite` or `closed`) says who can make an account. The first account can always be made.
- Docs sites: Publish warns about links to a section a page doesn't have (`[[Guide#Setup]]`).
- `@hatchmd/openapi`: reads an OpenAPI 3 or Swagger 2 spec (JSON or YAML) and writes API reference pages as Markdown, with code samples in seven languages.
- Site setting `openapi`: docs sites build an API reference from a spec in the vault on every build ([docs-sites.md](docs-sites.md#api-reference-from-an-openapi-spec)).
- `packages/<name>/api.md`: each published package's public API, written by `scripts/api-report.ts` and checked before every push.
- Docs sites: a page asked for with `Accept: text/markdown` on a Hatch server answers with its Markdown, each top-level folder gets its own `llms-full.txt`, `llms.txt` lists pages by folder in sidebar order, and each page's head links its `.md` copy.
- Vault format: the property `agents: false` keeps a note away from every agent tool (MCP, the AI SDK tools, the chat, WebMCP, the wiki's tools). `hiddenFromAgents` in `@hatchmd/vault` tells whether a note is kept away.
- Agent tools say how fresh a note is: `updated` on every result and `stale` on notes nobody changed or reviewed in 180 days. The `reviewed` property (YYYY-MM-DD) vouches for a page without editing it. `confirmedDate` and `staleNote` in `@hatchmd/vault`.
- `@hatchmd/about`: `aboutHatch(question)` answers "can Hatch do X?" from `docs/capabilities.md`. The MCP server, the chat's tools and the app's WebMCP tools gain `about_hatch`, which uses it.
- `@hatchmd/publish`: `SiteStyle.views` (show or hide view counts on posts), in its style fields.
- `scripts/registry-install.ts`: installs every shadcn item into a new app with the pinned shadcn CLI and type-checks it against the published packages.
- `@hatchmd/blocks`: components can say `part: toc`, `posts` or `pager` (`SITE_PARTS`, `isSitePart`, `partProblem`), and `DrawContext.pageAnchors` keeps a component's `#heading` links pointing at the page.
- `@hatchmd/publish`: site building blocks. `style.toc` (`side`, `inline`, `float`, `rail`), post lists `columns` and `grid`, site.json `parts` for blogs and portfolios, and `blockChoices`, `BLOCK_PARTS`, `tocBlock`, `tocHeadings` for listing and drawing them.
- Plugin API: manifests can name the plugin API they were written for (`"api": 1`). A plugin that needs a newer version doesn't load. `LocalVaultReader` and `localVault()` give built-in plugins the vault's synchronous queries.

### Changed

- `@hatchmd/editor` without `Blocks` no longer loads the components: the core, `RichRender` and `slashExtension` reach them only through `Blocks`. `[RichRender, slashExtension()]` is about 20 KB gzip smaller than before. `defaultSlashItems()` no longer lists components; `Blocks` adds them to the `/` menu after Divider, as before.
- `@hatchmd/editor`'s stylesheet is minified and keeps only rules for classes the editor draws (the app's graph, settings and picker rules are gone): `style.css` and the copy inside the JS go from 107 KB to 71 KB (20 KB to 13 KB gzip).
- `@hatchmd/editor` loads the video player with the first video in a note, so the editor's main chunk is 6 KB smaller (gzip) for notes without one. Until it loads, the video plays with the browser's own controls. `videoHtml` moved to its own module in `@hatchmd/blocks` (still exported from the package), and the player (`wireVideo`, `wireVideos`) is only at `@hatchmd/blocks/video` now, not the package root.

### Fixed

- `@hatchmd/editor` no longer carries KaTeX's stylesheet with its fonts baked in (266 KB gzip). It imports `katex/dist/katex.min.css` from the app's own katex, so the app's bundler ships the fonts as files and shares a copy the app already has. Without that stylesheet, math is drawn as MathML.
- `@hatchmd/editor` and `@hatchmd/publish` accept Mermaid 11 or 12 and KaTeX 0.16 or 0.19, so an app that has one already doesn't get a second copy.
- `@hatchmd/editor`: diagrams are drawn dark under `.dark`, `data-theme="dark"` or `data-theme="system"` in dark mode, not only inside the Hatch app.
- `@hatchmd/markdown`: a link, bold or italic that wraps onto the next line is written back as one, not split in two at the line break.

- Server: every rate limit (forms, votes, follows, newsletters, invites, domain checks, exports, live tickets) counts in the database in production, so a restart doesn't start them over. Each account's first 4 MB of live editing memory comes from its own reserve, so a few accounts at their limit no longer pause live editing for everyone.
- Server: wrong passwords for one account from one address no longer lock the account out everywhere. Sign-in counts per account and address (10 in 15 minutes), and the account-wide count (50 an hour) leaves out addresses the account signed in from in the last 30 days.
- `@hatchmd/text`: inline HTML in a note can't break out of an attribute. Character references (`&nbsp;`, `&#8212;`) show as their characters. Line diffs and three-way merges use a Myers diff, so big notes merge instead of conflicting.
- `@hatchmd/markdown`: parsing stays fast on text full of unclosed openers, nesting is capped at 64 levels without losing text, bold around a link writes back as written, and property names that YAML would read differently are quoted.
- `@hatchmd/highlight`: stays fast on code written to be slow.
- `@hatchmd/publish`: tag pages work for tags in any script, nested tags and tags with `#`, and tags that differ only in such letters get pages of their own.
- Plugin API: `vault:write` never writes to dot folders or creates dot files, and an unknown permission in a manifest is an error.
- Server: setting up single sign-on refuses a provider whose token, key or user info address resolves into a private network.
- Server: a directory (SCIM) linking an account nobody confirmed, on a server without mail or single sign-on, no longer marks its address confirmed.
- Server: site webhook and SIEM stream secrets are sealed in the database (AES-256-GCM, bound to their site or workspace). Rows saved before are sealed at start-up, so an older server can't sign with them after this one has run.
- Server: every API request body has a size limit. `HATCH_MAIL=log` sends nothing in production. Live editing closes a socket when its session signs out or expires, and bounds the memory rooms hold.

## 0.1.0 (2026-12-05)

The first npm release: 35 packages under `@hatchmd`, from the vault and Markdown engine to the React hooks, the AI SDK tools, the MCP server and the site builder. See [npm.md](npm.md) for the list.
