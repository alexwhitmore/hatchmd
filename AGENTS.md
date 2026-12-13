# Working on Hatch

An open source, Obsidian-compatible notes app. One TypeScript codebase for web, desktop (Electron) and mobile (Capacitor), plus an optional server (`apps/server`: Hono, Better Auth, SQLite) for accounts, sync and publishing.

## Commands

- `pnpm typecheck`, `pnpm test`, `pnpm lint`: all must be clean. Lint messages say what to do instead.
- `scripts/check.sh affected`: the browser suites your changes touch.
- A new test stays only if it clears the bar in `docs/development.md` (Which tests to keep).
- `python3 bench/agent-eval/run.py`: the agent eval. Run it before and after changing a guide, a skill or a lint rule (`bench/agent-eval/ablation/` tests whether a guide earns its place).

## Rules

- The vault is the user's. Never rewrite a file the user didn't change, never save over one you couldn't parse. Keep formats Obsidian can open, and keep fields you don't understand.
- Nothing secret goes in the vault.
- Every UI works by keyboard and screen reader, at phone width and in dark mode. Styles use theme tokens (`var(--h-*)`).
- Server input is hostile: size limits, ownership checks, rate limits.
- Writing: plain language, no semicolons. Guides: docs/writing.md.

## Find it fast

When a request describes a part of the app loosely ("the list of headings on the side", "the three dots menu"), look it up in the "Find it from loose words" table of `docs/ui-map.md` before searching: it lists every place an idea shows up and the code they share. `docs/ui-map.md` also names every part of the app ("the column menu", "the page outline", each settings section, panel and component in notes) with its code, styles and suite. Use those names.

| You're changing | Look in | Suites |
|---|---|---|
| A dropdown (pick one of a list) | `packages/app/src/components/Select.tsx`, its list's look in `styles/08-menus.css` | e2e-select |
| A button, field, menu, focus ring, checkbox | `packages/app/src/components/ui.tsx`, `styles/01-buttons.css`, `packages/ui-dom` (non-React), `packages/theme/src/controls.ts` | all (shared) |
| Tooltips on icon buttons | `packages/ui-dom/src/tooltip.ts`, `styles/08-menus.css`, `IconButton` and `tipProps` in `components/ui.tsx` | e2e-tooltips |
| Keyboard shortcuts: how keys are shown (one keycap each), matched and recorded, and changing them in Settings, Hotkeys | `packages/ui-dom/src/hotkeys.ts` (one source for labels and matching), `Keys` in `components/ui.tsx`, `packages/app/src/hotkeys.ts` (saved changes, `hotkeyOf`), `components/settings/Hotkeys.tsx` | e2e-hotkeys, e2e-tooltips |
| Colors, shadows, spacing tokens | `packages/theme/src/index.ts`, `foundation.ts`, `base.css` | all |
| Icons | `scripts/icons.map.json`, then `scripts/build-icons.py` | all |
| Note editing, links, the selection toolbar | `packages/editor/src/core.ts`, `media.ts` (pictures, video, embeds), `bubble.ts`, `editor.css` | e2e, e2e-blocks |
| The editor as a package other apps install: the build, `<hatch-editor>`, the React component, its README | `scripts/build-editor-package.ts`, `packages/editor/src/element.ts`, `react.ts`, `kit.ts`, `styles.ts`, `packages/editor/README.md` (see `packages/editor/AGENTS.md`) | e2e-editor-package |
| Tables in notes | `packages/editor/src/tableTools.ts`, `tableNodes.ts` (Table) | e2e-blocks |
| Components (chart, form, tabs...) | `packages/blocks/src` (`defs.ts` is the source of truth; custom components in `custom.ts`, their CSS checks in `customCss.ts`), `packages/editor/src/blocks.ts` (problems and suggestions in `blockAssist.ts`) | e2e-blocks |
| Slash menu, outline, graph, tags | `packages/editor/src/slash.ts` (the slash menu), `packages/plugins/src` (the rest) | e2e-plugins, e2e-blocks |
| Tables of contents: which heading is current, heading ids (Outline panel, marks at a note's edge, the contents block, docs sites) | `packages/toc` (see its `AGENTS.md`), `packages/editor/src/headings.ts` | e2e-page-outline, e2e-plugins, e2e-docs |
| File tree, folders, moving | `components/Sidebar.tsx`, `treeDrag.ts`, `fileMoves.ts`, `store/files.ts` | e2e-tree |
| URLs, back and forward, state in the query, old links to renamed notes | `packages/app/src/routeAddress.ts` (addresses), `route.ts` (history), `packages/url-state` (see `docs/url-state.md`), `packages/vault/src/moveLog.ts` (where renamed files went), `store.ts`. Guide: `docs/navigation.md` | e2e-routes |
| Comments | `comments.tsx`, `commentsView.tsx` (the panel), `commentStore.ts`, `packages/editor/src/comments.ts` | e2e-comments |
| Version history | `history.ts`, `historyDb.ts`, `historyPanel.tsx`, `historyView.tsx` (the panel), `components/DiffView.tsx`, diffs in `packages/text/src/diff.ts` | e2e-history |
| Canvas | `components/CanvasView.tsx`, `components/canvas/` (nodes, geometry), `styles/23-canvas.css`, `packages/canvas` | e2e-canvas |
| Collections and boards | `components/BasesView.tsx` (the screen) and `components/bases/` (toolbar, table, board, calendar, chart), `BoardView.tsx`, `packages/bases` | e2e-bases |
| Published sites | `packages/publish/src` (`templates.ts` has the site CSS), rendering in `packages/text/src/html.ts` | e2e-publish, e2e-careers, e2e-roadmap |
| A blog or portfolio's look beyond colors: templates, fonts, spacing, header, post lists (typed `template` and `style` in site.json) | `packages/publish/src/siteStyle.ts` (see `docs/site-templates.md`), the Look section in Publish is `components/SiteLook.tsx` | e2e-site-look |
| The Site panel: the open note as its site page, updating as you write | `sitePagePanel.tsx` (the tab, shown only for published notes), `components/SitePage.tsx` (builds that page with `buildSite(..., { only })`, two frames that take turns so updates don't flash), `packages/publish/src/preview.ts` | e2e-site-page |
| Docs sites, docs import | `packages/publish/src/docs.ts`, `docsTheme.ts`, `llm.ts`, `packages/import/src/docs.ts`, `components/DocsSettings.tsx` (see `docs/docs-sites.md`) | e2e-docs |
| Slides, presenting | `packages/publish/src/slides.ts`, `components/Present.tsx`, `styles/35-present.css` (see `docs/slides.md`) | e2e-slides |
| Export, paste | `packages/app/src/export`, `packages/editor/src/pasteClean.ts` | e2e-export |
| Phone layout | `styles/14-*.css`, `15-*.css`, `34-touch.css` | responsive-check |
| The installed phone app (apps/mobile): the note under floating buttons, the sidebar sheet, settings pages that slide in, a cover under the buttons | `styles/42-phone.css`, `PhoneBar` in `components/Chrome.tsx`. Focus moved into anything that slides takes `{ preventScroll: true }` | e2e-phone-app |
| Tablets, phones on their side, zoom, the notch and home bar (safe areas), the Mac app's window buttons | The safe-area part of `styles/34-touch.css`, `styles/37-desktop.css`. Anything floating is placed with `visibleViewport()` from `@hatch/ui-dom` | device-check |
| The on-screen keyboard: menus above it, the status bar stepping aside while writing on a phone | `packages/ui-dom/src/viewport.ts` (`visibleViewport()` for placing anything floating, `--h-keyboard`, `--h-visible-h`, `data-keyboard`), the caret menu in `packages/editor/src/popup.ts` | e2e-keyboard |
| Fades at the edge of a list that scrolls (the tree, panels, menus) | `packages/app/src/styles/39-scroll-fade.css`: add a scrolling box to its mask list, or its strip list when the box paints its own background | e2e-scroll-fade |
| Wrapped labels, cut-off text, cramped buttons | `scripts/fit_detect.py` (what counts as a problem), `controlLabels.test.ts` | fit-check, responsive-check |
| Plugins and apps built on them: views, live channels, agent tools, safe writes | `packages/plugin-api/src` (`types.ts` is the API, `host.ts`, `live.ts`, the sandbox in `sandbox.ts` and `frame/runtime.ts`), `components/PluginView.tsx`, `pluginHost.ts`, `ai/pluginTools.ts`, channels in `apps/server/src/live.ts` and `packages/live/src/channel.ts`. Examples in `examples/plugins`, guide `docs/plugins.md`, skill `hatch-plugin` | e2e-plugins |
| The AI tools (MCP) | `packages/mcp/src/server.ts`, `packages/blocks/src/guide.ts` | unit only |
| Sign-in, two-step sign-in, passkeys, signed-in devices | `apps/server/src/auth.ts`, `authState.ts`, `limits.ts`, `packages/account/src/index.ts`, `components/SignIn.tsx`, `components/settings/Security.tsx` | e2e-security |
| Workspaces: members, roles, rules, email domains, workspace vaults | `apps/server/src/workspaces.ts` (members and invites are Better Auth's organization plugin in `auth.ts`), `sharing.ts` (workspace access), `packages/app/src/workspaces.ts`, `components/settings/Workspace.tsx` | e2e-workspaces |
| Single sign-on (OIDC, SAML) for a workspace's verified domain, SSO-only | `apps/server/src/sso.ts` (setup routes and the start, done, exchange handoff to bearer tokens), `@better-auth/sso` in `auth.ts`, `packages/account` (`ssoAddress`, `finishSso`), `components/SignIn.tsx`, `components/settings/SingleSignOn.tsx`. Tests use a fake identity provider (`sso.test.ts`) | e2e-workspaces |
| User provisioning (SCIM 2.0) for a workspace's verified domains | `apps/server/src/scim.ts` (token routes, the hooks `@better-auth/scim` calls in `auth.ts`: token check, domain rule, membership), `components/settings/Provisioning.tsx`, `OwnerStep.tsx` (password or fresh SSO for sign-in changes). Tests: `scim.test.ts` | e2e-workspaces |
| Cloudflare setup as code: web app on Workers static assets, proxied DNS, zone TLS settings, WAF and sign-in rate limit, R2 buckets | `infra/alchemy.run.ts` (Alchemy v2 beta, its own package and lockfile outside the workspace: `pnpm install --ignore-workspace` there, `pnpm run typecheck`, `pnpm run plan`), `infra/build-web.sh`, real visitor IPs through Caddy in `deploy/Caddyfile`. Guide: `docs/deploy.md`, Cloudflare with Alchemy | none (can't deploy from CI) |
| Workspace activity for admins: filters, CSV and JSON export, retention, sign-ins, SIEM streaming | `apps/server/src/activityStream.ts` (export and stream routes, the queued signed delivery), sign-ins logged by the `signinLog` plugin in `auth.ts`, filters in `audit.ts`, `components/settings/WorkspaceActivity.tsx`. Tests: `activityStream.test.ts` | e2e-workspaces |
| Plans, billing, Stripe | `apps/server/src/plans.ts`, `billing.ts`, `stripe.ts`, the Plan tab in `components/settings/Account.tsx` | e2e-billing |
| Ask AI in the selection toolbar (rewrite selected text) | `packages/editor/src/askAi.ts` (the panel, putting the answer in), the `ai` option in `extension.ts`, `packages/app/src/ai/askAi.ts` (provider and prompt) | e2e-ask-ai |
| Send to AI (a note to Claude, ChatGPT, Codex, Cursor...) | `packages/ai/src/sendTo.ts`, `packages/app/src/ai/sendTo.ts`, `components/SendToMenu.tsx`, `open-app` in `apps/desktop/main/main.ts` | e2e-send-to |
| The chat (providers, agents, proposed edits) | `packages/ai/src`, `packages/app/src/ai`, `styles/35-ai.css`, `apps/desktop/main/ai.ts` (see `docs/ai.md`) | e2e-ai |
| Sidebar cards (guides, announcements) | `cards.ts`, `guides.ts`, `components/SidebarCard.tsx` (see `docs/sidebar-cards.md`) | e2e-sidebar-cards |
| Agent sessions (desktop: board, search, corrections, hooks) | `packages/sessions`, `components/Sessions.tsx`, `views.ts`, `styles/36-sessions.css`, `apps/desktop/main/sessions.ts` (see `docs/sessions.md`) | e2e-sessions |
| Feature switches: turning whole areas off (AI chat, agent sessions, publishing, slides, canvas, collections) | `packages/app/src/features.ts` (the list), `store/features.ts`, `components/settings/Features.tsx`, `components/FeatureOff.tsx` (see `docs/features.md`). | e2e-features |
| Team, the tasks, docs and chat app built on Hatch's packages (`apps/team`), and the shared controls other apps use (`@hatch/app/ui`, `controls.css`) | `packages/team-model/src` (formats, `team.ts`), `apps/team/src/ui`, `packages/app/src/ui.ts` (see `apps/team/AGENTS.md`, `docs/reviews/review-platform-1.md`) | e2e-team |
| The shadcn registry (`@hatchmd/board`), its demo app, and the grid on its own (`@hatch/app/grid`, `grid.css`) | `apps/registry` (`registry.json`, `src/hatch`, built to `apps/web/public/r`), `apps/shadcn-demo`, `packages/app/src/grid.tsx` (see `docs/shadcn.md`) | e2e-shadcn |
| Vault tools for Vercel's AI SDK (`hatchTools`), vaults in object stores (R2, Vercel Blob), and the agent templates | `packages/ai-sdk/src` (the tools themselves are `packages/mcp/src/server.ts`), `examples/agent-memory` (see `docs/ai-sdk.md`) | unit tests |
| Sync for any app (`createSyncClient`: linking, the loop, held deletes, encrypted vaults), people and roles (`vaultTeam`), and their hooks (`useSyncStatus`, `useMembers`, `useRole`, `useHistory`) | `packages/sync/src` (`client.ts`, `team.ts`, the engine in `engine.ts`), the notes app's wrapper `packages/app/src/cloud.ts`, `packages/react/src/useSync.ts`, roles on the server in `apps/server/src/sharing.ts` (see `docs/react.md`, `docs/plans/team-vaults.md`) | e2e-sync, e2e-sharing |
| The headless React hooks (`useBoard`, `useChannel`, `useVaultSearch`, live typing and moves between tabs or people) | `packages/react/src` (`live.ts` for hints and transports), formats in `packages/team-model` (see `docs/react.md`) | e2e-team |
| Tools for the AI built into the browser (WebMCP): the app's (search, read, write and edit notes, commands, plugins' tools), the Privacy switch, the shadcn items' and `useWebMcpTools` | `packages/webmcp` (registering), `packages/app/src/ai/webmcp.ts` (the app's tools), `packages/react/src/useWebMcpTools.ts`, `apps/registry/src/hatch` (see `docs/webmcp.md`). Benchmark in `bench/webmcp` | e2e-webmcp, e2e-shadcn |
| Publishing packages to npm: the scope, the version, which packages | `scripts/publish.json`, `scripts/build-packages.ts` (see `docs/npm.md`) | none |
| The kit page (`?kit`) | `components/Kit.tsx`, `styles/29-kit.css` | responsive-check |

## Where things live

Each package's `AGENTS.md` says what it is and its own rules. What's easy to get wrong across packages:

- `packages/app` is the shared UI. `store.ts` holds app state (shape in `store/state.ts`), with bigger areas as slices in `store/` (`files.ts`, `creating.ts`, `syncing.ts`, `accounts.ts`, `noteProps.ts`). New work in one of those areas goes in its slice, and a new area gets a slice of its own. A screen too big for one file gets a folder of its parts beside it (`components/settings/`, `components/bases/`). Styles are in `src/styles/`, one file per area, loaded in order by `app.css`, each in its own layer (a new file gets one in the list at the top). A view that loads lazily can load its styles with its code (`styles/views/`, `withStyles`), keeping only its frame at startup, which keeps the startup CSS budget.
- Anything that turns a note into something else (HTML, email, plain text, diffs) goes through `packages/text`, never its own copy. Tables of contents go through `packages/toc`, full-text search through `packages/search`, typed property queries through `packages/content`.
- Every photo that leaves the device goes through `stripLocation` from `packages/media`.
- `apps/server`: Hono, Better Auth and SQLite, one module per feature (see `features.ts`). `notify.ts` emails owners what arrived: a new kind of submission only needs a line in its `EVENTS`.
- Crash reports (`packages/errors`) and traces (`apps/server/src/tracing.ts`) never carry note content, paths, names or ids. Error messages that name a file quote it (`"${path}" already exists`), so reports drop it.
- `fixtures/demo-vault` is the starter vault and the test fixture.
- Writing goes in `docs/` (`docs/README.md` lists it all):

  | What you're writing | Where it goes |
  |---|---|
  | A guide to one feature | `docs/<feature>.md`, and a line in `docs/README.md` |
  | A review or audit, with a Resolution section saying what was fixed and what is still open | `docs/reviews/review-<area>-<n>.md` |
  | A plan, or work left for later | `docs/plans/` (later work in `docs/plans/backlog.md`) |
  | Design rules and design audits | `docs/design-rules.md` (binding), audits in `docs/design/` |

## Peer review

Complex or security-sensitive work gets an independent review before it merges, from a second person or a different model. The `hatch-peer-review` skill has the steps.

Small read-only jobs (summarise a log, find callers, draft copy) can go to Grok or Gemini with `scripts/ask.py`, so your own usage goes to the hard part. The `hatch-delegate` skill says which helper and how to check the answer.

## Traps we've hit

- `array.map(fn)` passes the index as the second argument. Wrap it: `.map((x) => fn(x))`.
- React roots mounted by plugins must unmount on a timer (`setTimeout(() => root.unmount())`) inside their own child element, or React throws during the host's commit.
- Browsers can send `Origin: null` on form posts. Check `Sec-Fetch-Site` first.
- In browser tests, Ctrl+K typed right after an action can race. Use `__hatch.openPalette('>command')`.
- Playwright's `wait_for_function` doesn't wait for a promise the check returns. Poll with `page.evaluate` in a loop.
- `pkill -f "src/index.ts"` also kills any shell whose command line mentions it, including your preview servers.
- Server env: `HATCH_SITES_HOST` must differ from the API host. Locally use `sites.localhost:8787`.
