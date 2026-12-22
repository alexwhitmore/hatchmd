# UI map

What each part of Hatch is called, and where its code, styles and browser suite are. Use these names in issues, commits and prompts ("the column menu", "the page outline") so a person and any model mean the same thing, and start from the file listed.

`packages/app/src/uiMap.test.ts` keeps this page honest: every path here must exist, every suite must be one `scripts/affected.py` knows, and every React file in `packages/app/src`, every component in `packages/blocks/src/defs.ts` and every built-in plugin must be on the page. Adding one of those? Add its row here in the same change.

Don't know what something is called? In `pnpm dev`, hold Option+Shift (Alt+Shift) and point at it: the label shows its name from this page and the file that drew it. Click to copy both.

Paths in the app package are shortened: `components/Sidebar.tsx` means `packages/app/src/components/Sidebar.tsx`, `styles/02-sidebar.css` means `packages/app/src/styles/02-sidebar.css`.

## Find it from loose words

You don't need the official name. Find the words you'd use in the left column: each row is one idea, every place it shows up, and the code they share. Change the shared code and every place follows. Change one place and leave the others alone, unless the person asked for all of them.

| You might say | What it is | Every place it shows up | Shared code |
|---|---|---|---|
| table of contents, TOC, contents, list of headings, "on this page", jump to a section | Lists of a note's headings | Page outline (marks on the right edge of a long note, `components/PageOutline.tsx`), Outline panel (in the right panel, the `outline` plugin in `packages/plugins/src/core-plugins.ts`), `toc` component in notes (`packages/blocks/src/render.ts`), "On this page" on docs sites | `packages/toc` (ids and which heading is current), `packages/editor/src/headings.ts`, `packages/publish/src/tocSite.ts` |
| left sidebar, file list, folders, tree, nav | The Sidebar | Sidebar in the app, the sidebar on docs sites | `components/Sidebar.tsx`, `packages/publish/src/siteChrome.ts` |
| right sidebar, side panel, inspector | The Right panel and its panels | Outline, Backlinks, Tags, Graph, History, Slides, Comments and Chat panels | `RightPanel` in `components/Chrome.tsx`, `styles/07-right-panel.css` |
| top bar, header, title bar, breadcrumbs | The Top bar | Top bar in the app, the header on published sites | `TopBar` in `components/Chrome.tsx`, `packages/publish/src/siteChrome.ts` |
| code block, code snippet, syntax colors | Fenced code in a note | The editor's code blocks, code on published sites, code in exports | `packages/highlight` (colors), `packages/editor/src/highlight.ts`, `packages/text/src/html.ts` |
| menu, ⋯ menu, three dots, right-click menu, context menu | A menu from a button or a right-click | Note actions menu, file menu in the Sidebar (right-click), row menu in a collection, tag menu, column menu in tables | `Menu` and `MenuButton` in `components/ui.tsx`, `menuItem` in `packages/ui-dom` |
| `/` menu, insert menu, add a block | The Slash menu | Notes | `packages/editor/src/slash.ts` (the plugin wrapper in `packages/plugins/src/slash.ts`) |
| search, find, Ctrl+K, quick open, jump to | Search | Command palette in the app, search on published sites, `Vault.search` | `packages/search`, `components/CommandPalette.tsx`, `packages/publish/src/searchSite.ts` |
| tooltip, hint on hover, shortcut hint | Tooltips | Every icon button | `packages/ui-dom/src/tooltip.ts`, `tipProps` in `components/ui.tsx` |
| dropdown, select, picker, choose one of a list | A Select | Provider and model in the chat, roles, themes, view options, every "pick one" field in Settings | `Select` in `components/Select.tsx` (its list is a menu, `.h-select-list` in `styles/08-menus.css`). Published pages that work without JavaScript keep a native `<select>` styled in their own CSS |
| fade at the edge, blur when it scrolls, cut-off row, "there's more" | Scroll fades | The file tree, Favorites and Recents, the Right panel, the palette, Settings, the chat, agent sessions, every menu and the Slash menu | `styles/39-scroll-fade.css` (one list of what fades) |
| popup, modal, dialog, sheet | Dialogs and popovers | Settings, pickers, confirmations | `Dialog`, `Confirm` and `Popover` in `components/ui.tsx`, `styles/10-dialogs.css` |
| table, grid, spreadsheet | Two different things | A Markdown table in a note (Table tools), or the table view of a collection | `packages/editor/src/tableTools.ts` for tables in notes, `components/bases/Results.tsx` for collections |
| chart, graph of numbers | Two different things | The `chart` component in notes, the chart view of a collection (both can chart a collection) | `packages/blocks` (`chart`), `components/bases/Chart.tsx`, `chartData` in `packages/bases`. Both share the axis labels code (short dates, labels that step aside when they would collide) in `packages/blocks/src/axisLabels.ts` |
| board, kanban, columns of cards | Two different things | A Board over a folder, the board view of a collection | `components/BoardView.tsx`, `components/bases/Board.tsx` |
| graph, network, connections | The Graph view (links between notes) | Graph panel | `packages/plugins/src/graph.ts` |
| where my time went, focus, neglected areas, what agents worked on | The Attention map | Attention panel | `attention/plugin.tsx`, `attention/map.ts` |
| properties, fields, frontmatter, metadata | Properties | Properties above a note, collection columns, Peek | `components/Properties.tsx`, `packages/content` (typed reads), `packages/yaml` |
| tags, labels, #hashtags, tag colors | Tags | Tags panel, tag pills in notes and properties, tag menu | `tagsPanel.tsx`, `tagColorPicker.tsx`, `packages/vault` (indexing) |
| links, backlinks, mentions, `[[` | Links between notes | Link suggestions, Link preview, Backlinks panel, renames that fix links | `packages/vault` (`resolveLink`, `planLinkFixes`), `packages/editor/src/linkSuggest.ts` |
| icons, emoji | Icons | Icon buttons, page icons, the icon picker | `packages/icons`, `components/Icon.tsx`, `components/IconPicker.tsx` |
| colors, dark mode, theme, spacing, fonts | Theme tokens | Everything | `packages/theme` (`var(--h-*)`), `docs/design-rules.md` |
| versions, undo history, restore | Version history | History panel, diffs | `history.ts`, `components/DiffView.tsx`, `packages/text/src/diff.ts` |
| publish, website, share a page | Published sites | Publish settings, docs sites, slides, roadmaps, careers pages | `packages/publish`, `components/Publish.tsx` |
| components, widgets, embeds, blocks | Components in notes | Notes, published sites, exports, the chat's guide | `packages/blocks/src/defs.ts` (the source of truth) |
| drag, reorder, move | Dragging | Files in the Sidebar, blocks in a note (Block handles), table rows and columns, canvas cards | `treeDrag.ts`, `packages/editor/src/blockHandles.ts`, `packages/editor/src/tableTools.ts`, `components/CanvasView.tsx` |
| AI, chat, assistant, Claude | The Chat panel | Chat panel, AI settings, the MCP tools | `packages/ai`, `ai/ChatPanel.tsx`, `packages/mcp` |

## The frame

| Name | Also called | Code | Suite |
|---|---|---|---|
| App shell | the window, the layout | `App.tsx`, `mount.tsx`, `styles/00-base.css`, `styles/03-main.css` | e2e |
| The page panel | the frame around the note, inset page, chrome, window background, layout at desktop width | `styles/43-panel.css` (the open page as one panel, the sidebar and side panel on the quiet background) | responsive-check, e2e-ring-clip |
| Desktop window | the Mac app's title bar, traffic lights, window buttons, narrow desktop window | `apps/desktop/main/windowState.ts`, `packages/app/src/narrow.ts`, `styles/37-desktop.css` | device-check |
| Sidebar | left panel, file tree, Places | `components/Sidebar.tsx`, `components/SidebarButtons.tsx` (Search, Settings), `treeDrag.ts`, `fileMoves.ts`, `styles/02-sidebar.css` | e2e-tree |
| Sidebar card | guide card, announcement | `components/SidebarCard.tsx`, `cards.ts`, `guides.ts` | e2e-sidebar-cards |
| Account button | sidebar footer, avatar, "Sign in to sync" | `components/Account.tsx` | e2e-sync |
| Top bar | title bar, back and forward | `TopBar` in `components/Chrome.tsx`, `styles/04-page-header.css` | e2e-routes |
| Note actions menu | page menu, the ⋯ menu | `noteMenu` in `components/Chrome.tsx`, `styles/08-menus.css` | e2e-page-menu |
| Status bar | word count, sync dot | `StatusBar` in `components/Chrome.tsx`, `styles/06-status-bar.css` | e2e |
| Right panel | side panel | `RightPanel` in `components/Chrome.tsx`, `styles/07-right-panel.css` | e2e-plugins, e2e-ring-clip |
| Toasts | notices, "Saved" messages | `Toasts` in `components/Chrome.tsx`, `styles/13-toasts.css` | e2e |
| Resize handle | drag edge | `components/ResizeHandle.tsx` | e2e-resize |
| Command palette | Ctrl+K, quick switcher, search, search filters (`#tag`, `path:`, `status:done`) | `components/CommandPalette.tsx`, filters colored by `components/QueryMarks.tsx`, read by `packages/search/src/query.ts`, `styles/09-palette.css` | e2e, e2e-search-filters |
| Welcome screen | first run, ways to start, site kits | `components/Welcome.tsx` | e2e-welcome |
| Sign in | sign-in gate, create account, forgot password | `components/SignIn.tsx`, `styles/12-sign-in.css` | e2e-security |
| Kit page | `?kit`, component gallery | `components/Kit.tsx`, `styles/29-kit.css` (loads with the page, through `styles/views/kit.css`) | responsive-check |
| Phone layout | mobile, narrow screens | `styles/14-responsive-medium.css`, `styles/15-responsive-phone.css`, `styles/34-touch.css`, `styles/42-phone.css` (the phone app: floating buttons, the bottom bar, grouped settings) | responsive-check |
| Scroll fades | fade at the edge, more to scroll | `styles/39-scroll-fade.css` | e2e-scroll-fade |
| Dev tools | source overlay (Option+Shift) | `styles/36-dev.css`, `hatchSourceBabel` in `packages/app/vite.ts` | unit only |

## Notes and the editor

| Name | Also called | Code | Suite |
|---|---|---|---|
| Note view | the page, the editor screen | `components/NoteView.tsx`, `packages/editor/src/editor.ts`, `packages/editor/src/editor.css` | e2e |
| Note title | page title | `components/NoteView.tsx` | e2e |
| Page icon picker | emoji picker, Change icon | `components/IconPicker.tsx` (loads late, through `pickers.tsx`) | e2e |
| Cover picker | page cover, banner | `components/CoverPicker.tsx` (loads late, through `pickers.tsx`), `covers.ts` | e2e-images |
| Properties | frontmatter, note properties | `components/Properties.tsx`, `store/noteProps.ts`, `styles/05-properties.css` | e2e-properties |
| Page outline | mini-outline, the quiet marks on the right edge of a long note that open into a list of headings (not the Outline panel) | `components/PageOutline.tsx` | e2e-page-outline |
| Selection toolbar | bubble menu, format bar | `packages/editor/src/bubble.ts` | e2e |
| Send to AI | send to Claude, open in ChatGPT, discuss with an agent, hand off | `components/SendToMenu.tsx`, `packages/app/src/ai/sendTo.ts`, `packages/ai/src/sendTo.ts` | e2e-send-to |
| Ask AI | AI button in the bubble menu, rewrite with AI, AI menu | `packages/editor/src/askAi.ts` (the panel), `packages/app/src/ai/askAi.ts` (which provider answers) | e2e-ask-ai |
| Slash menu | `/` menu, insert menu | `packages/editor/src/slash.ts` | e2e-plugins |
| Block handles | drag handle, ⋮⋮ grip, block menu | `packages/editor/src/blockHandles.ts` | e2e-blocks, e2e-block-layout |
| Link suggestions | `[[` menu, link autocomplete | `packages/editor/src/linkSuggest.ts` | e2e |
| Video embeds | pasted video links | `packages/editor/src/videoAsk.ts` | e2e-video |
| Link preview | hover preview | `components/LinkPreview.tsx` | e2e-link-preview |
| Folding | collapsible headings and sections, foldable callouts (`> [!tip]-` starts shut, `+` open) | `packages/editor/src/fold.ts`, `packages/editor/src/calloutFold.ts` | e2e |
| Table tools | column menu, row menu, table handles, column resize, pinned columns | `packages/editor/src/tableTools.ts`, `packages/editor/src/tableWidths.ts`, `packages/editor/src/tablePins.ts` | e2e-blocks |
| Picture tools | image resize grip, image toolbar, align left/center/right, image width | `packages/editor/src/media.ts` (`imageView`), label format in `packages/markdown/src/imageLabel.ts` | e2e-images |
| Embeds | `![[note]]` embeds, collection embeds | `embeds.tsx`, `packages/editor/src/blocks.ts` | e2e-blocks |
| Comments | comment highlights, comments panel | `comments.tsx`, `commentsView.tsx` (the panel), `components/CommentThreads.tsx` (a thread and the comment box, also the Wiki's panel), `packages/comments/src/store.ts`, `packages/editor/src/comments.ts`, `styles/30-comments.css` | e2e-comments |
| Tag menu | tag colors, tag color picker | `tagColorPicker.tsx` | e2e-properties |
| File view | image, PDF and other file preview | `components/FileView.tsx` | e2e-images |
| CSV grid | a .csv or .tsv file as a table, spreadsheet view, big data file | `components/CsvGrid.tsx`, `components/CsvGridHead.tsx`, `components/csvGridMenu.ts` (the right-click menu), `components/csvGridParts.ts`, `sheets/` (the worker that reads it, selection, edits), `styles/38-csv.css` (loads with the grid, through `styles/views/csv.css`), `grid.tsx` and `grid.css` (the grid on its own, for other apps and the shadcn registry) | e2e-import |
| Peek | side peek, open beside | `components/Peek.tsx` | e2e-peek |
| Move picker | Move to, folder picker | `components/MovePicker.tsx` | e2e-tree |
| Template picker | New from template | `components/TemplatePicker.tsx` | e2e-templates |
| Template gallery | templates dialog, categories | `components/TemplateGallery.tsx` | e2e-templates |
| Import dialog | import from Notion, Obsidian, a docs site, Excel, CSV, Google Sheets | `components/Import.tsx`, `styles/18-import.css` | e2e-import |

## Panels in the right panel

| Name | Also called | Code | Suite |
|---|---|---|---|
| Outline panel | outline, table of contents in the right panel (Mod+Shift+O). Drawn by a plugin, so there's no React file for it | `outline` plugin in `packages/plugins/src/core-plugins.ts` | e2e-plugins |
| Backlinks panel | linked mentions | `backlinks` plugin in `packages/plugins/src/core-plugins.ts` | e2e-plugins |
| Tags panel | tag list, tag counts | `tagsPanel.tsx`, `tags` plugin in `packages/plugins/src/core-plugins.ts` | e2e-plugins |
| Graph view | graph, local graph | `packages/plugins/src/graph.ts`, `packages/plugins/src/graphView.ts` | e2e-plugins |
| Attention panel | attention map, where the week went, focus map | `attention/plugin.tsx`, `attention/AttentionView.tsx` (the panel), `attention/map.ts` (areas, who, the summary), `attention/ownEdits.ts` (the person's saves on this device), `styles/41-attention.css` with `styles/views/attention.css`. Agent writes come from `.hatch/agent-writes.jsonl` (`packages/vault/src/agentLog.ts`) | e2e-attention |
| History panel | version history, versions | `historyPanel.tsx`, `historyView.tsx` (the panel), `history.ts`, `historyDb.ts`, `components/DiffView.tsx`, `styles/32-history.css` | e2e-history |
| Slides panel | slide thumbnails | `slidesPanel.tsx` (the panel), `slidesView.tsx` (its screen, loads with the first deck), `components/SlideThumbs.tsx` | e2e-slides |
| Chat panel | AI chat, assistant, proposed edits | `ai/ChatPanel.tsx`, `ai/chat.ts`, `styles/35-ai.css` | e2e-ai |

## Built-in plugins

| Name | Also called | Code | Suite |
|---|---|---|---|
| Word count | words in the status bar | `word-count` plugin in `packages/plugins/src/core-plugins.ts` | e2e-plugins |
| Daily notes | today's note | `daily-notes` plugin in `packages/plugins/src/core-plugins.ts` | e2e-plugins |
| Utilities | random note, copy as Markdown | `utilities` plugin in `packages/plugins/src/core-plugins.ts` | e2e-plugins |
| Math and diagrams | KaTeX, Mermaid | `math-diagrams` plugin in `packages/plugins/src/core-plugins.ts` | e2e-blocks |
| Components plugin | the component blocks in notes | `components` plugin in `packages/plugins/src/core-plugins.ts` | e2e-blocks |
| Attachments | pasted and dropped files | `packages/plugins/src/attachments.ts` | e2e-images |
| Git backup | GitHub backup | `gitBackup.tsx`, `gitBackupView.tsx` (settings tab, backups list), `styles/24-git-backup.css` | e2e-git-backup |

## Collections, boards and canvas

| Name | Also called | Code | Suite |
|---|---|---|---|
| Collection | base, `.base` file, database | `components/BasesView.tsx`, `packages/bases`, `styles/27-bases.css` | e2e-bases |
| Collection toolbar | view tabs, filter, sort, view settings, chart settings | `components/bases/Toolbar.tsx` | e2e-bases |
| Collection YAML editor | edit as YAML, fix a broken collection, base source | `components/bases/SourceEditor.tsx` | e2e-bases |
| Collection results | table view, cards view, list view, summary row | `components/bases/Results.tsx`, `components/bases/cells.tsx` | e2e-bases |
| Collection board view | kanban inside a collection | `components/bases/Board.tsx` | e2e-bases |
| Collection calendar view | calendar | `components/bases/Calendar.tsx` | e2e-calendar |
| Collection chart view | chart | `components/bases/Chart.tsx` | e2e-bases, e2e-chart-labels |
| Board | folder board, kanban | `components/BoardView.tsx`, `styles/26-board.css` | e2e-bases |
| Canvas | whiteboard, `.canvas` file | `components/CanvasView.tsx`, `components/canvas/nodes.tsx`, `packages/canvas`, `styles/23-canvas.css` (loads with the canvas, through `styles/views/canvas.css`; the frame and colors in `styles/23-canvas-frame.css`) | e2e-canvas |

## Components in notes (blocks)

Each is a fenced block in Markdown, defined in `packages/blocks/src/defs.ts` (the source of truth) and drawn by `packages/blocks/src/render.ts`. Suites: e2e-blocks, and e2e-block-layout (every block on one page: grips beside the first line, the text column, the block rhythm, in notes and on sites; a new component must be added to it), and e2e-focus-ring (the tabs' keyboard focus ring: focus color, 2px, clear of the open tab's line). Guide: `docs/components.md`.

| Name | Also called | Code | Suite |
|---|---|---|---|
| form | signup form, survey | `form` in `packages/blocks/src/defs.ts` | e2e-blocks |
| chart | bar chart, line chart, collection chart | `chart` in `packages/blocks/src/defs.ts` | e2e-blocks, e2e-chart-labels |
| progress | progress bar | `progress` in `packages/blocks/src/defs.ts` | e2e-blocks |
| button | link button, call to action | `button` in `packages/blocks/src/defs.ts` | e2e-blocks |
| toc | table of contents block | `toc` in `packages/blocks/src/defs.ts` | e2e-blocks |
| tabs | tab group | `tabs` in `packages/blocks/src/defs.ts` | e2e-blocks |
| steps | numbered steps | `steps` in `packages/blocks/src/defs.ts` | e2e-blocks |
| columns | side by side, two columns, text next to a picture | `columns` in `packages/blocks/src/defs.ts`, `.hb-columns` in `packages/blocks/src/css.ts`. Pictures alone on one line sit side by side without it (`h-image-row`) | e2e-images |
| preview | web page preview | `preview` in `packages/blocks/src/defs.ts` | e2e-blocks |
| demo | live code demo | `demo` in `packages/blocks/src/defs.ts` | e2e-blocks |
| files | file list, downloads | `files` in `packages/blocks/src/defs.ts` | e2e-blocks |
| sketch | hand-drawn diagram, whiteboard drawing, flow chart that draws itself, Excalidraw-style | `sketch` in `packages/blocks/src/defs.ts`; reading in `packages/blocks/src/sketchParse.ts`, drawing in `packages/blocks/src/sketch.ts` (loads on its own), styles in `packages/blocks/src/sketchStyle.ts`, the note side in `packages/editor/src/sketchView.ts` | e2e-block-layout |
| prompt | prompt for agents, setup prompt, Open in Claude Code, copy prompt | `prompt` in `packages/blocks/src/defs.ts`, links in `packages/blocks/src/promptLinks.ts` (kept equal to Send to AI by `packages/ai/src/sendTo.test.ts`) | e2e-block-layout |
| cards | card grid | `cards` in `packages/blocks/src/defs.ts` | e2e-blocks |
| pages | page tree, section index, folder listing, child pages | `pages` in `packages/blocks/src/defs.ts`, tree in `packages/blocks/src/pageTree.ts`, drawn in `packages/blocks/src/render.ts`; listed by `packages/app/src/pageTrees.ts` in the app and `packages/publish/src/pageTreeSite.ts` on sites | e2e-docs |
| posts | post list, latest posts, writing list | `posts` in `packages/blocks/src/defs.ts`, filled in by `packages/publish/src/site.ts` | e2e-publish |
| Your components | custom components, `.hatch/components` | `components/settings/Components.tsx` (see `docs/components.md`) | e2e-blocks |

## Settings

The settings screen is `components/Settings.tsx` (sections list, `styles/11-settings.css`). One file per section in `components/settings/`, rows from `components/settings/Row.tsx`.

| Name | Also called | Code | Suite |
|---|---|---|---|
| Settings screen | preferences | `components/Settings.tsx`, `components/settings/Row.tsx`, `styles/11-settings.css` | e2e |
| Appearance settings | theme, mode, contrast, community themes | `components/settings/Appearance.tsx`, `store/themes.ts` (drawing the theme, contrast) | e2e-theme-studio |
| Theme studio | make a theme, note font | `components/ThemeStudio.tsx`, `styles/20-theme-studio.css` (loads with Settings and publishing, through `styles/views/theme-studio.css`) | e2e-theme-studio |
| Editor settings | font, line width, spellcheck | `components/settings/Editor.tsx` | e2e |
| Hotkeys settings | keyboard shortcuts, change a shortcut, record keys, reset shortcuts | `components/settings/Hotkeys.tsx`, `components/settings/hotkeyRules.ts` (keys it turns down, clashes, other apps' global shortcuts it warns about), `hotkeys.ts` (saved changes), `packages/ui-dom/src/hotkeys.ts` (reading, matching and labelling keys), `Keys` in `components/ui.tsx` | e2e-hotkeys |
| Quick capture | capture box, shortcut in any app, Inbox, save for later, prompt backlog | `apps/desktop/main/capture.ts`, `apps/desktop/main/captureText.ts`, `apps/desktop/capture.html`, `apps/desktop/src/capture.ts`, the setting in `components/settings/QuickCapture.tsx` (see `docs/capture.md`) | unit only |
| Vaults settings and vault menu | switch vault, workspaces, vault switcher, name a vault, several vaults, work vault, recent vaults | `components/VaultButton.tsx` (the vault name at the top of the sidebar and its menu), `components/settings/Vaults.tsx`, `store/vaults.ts`, the list in the shell `apps/desktop/main/vaults.ts` (kept in hatch.json), commands Switch vault and Switch to (`commands.ts`) | unit only |
| Features settings | feature switches, turn off AI publishing slides canvas collections, notes only, bare bones, presets | `components/settings/Features.tsx`, `features.ts` (the list of features), `components/FeatureOff.tsx` (the page a screen of a feature that is off shows) (see `docs/features.md`) | e2e-features |
| AI settings | chat providers, API keys, agents | `ai/AiSettings.tsx` | e2e-ai |
| Plugins settings | community plugins | `components/settings/Plugins.tsx`, a plugin's keys for this computer in `components/settings/PluginKeys.tsx` | e2e-plugins |
| Plugin action button | a component button that runs a plugin's action, its ask-first dialog | `components/PluginAction.tsx`, `packages/editor/src/blockActions.ts` (see `docs/plugins.md`, Data sources) | e2e-plugins |
| Account settings | Account and sync, your data, delete account | `components/settings/Account.tsx` | e2e-sync |
| Plan settings | billing, plans | `PlanSettings` in `components/settings/Account.tsx` | e2e-billing |
| Sync settings | remote vault, end-to-end encryption | `components/settings/Sync.tsx`, `styles/17-sync.css` | e2e-sync |
| People with access | sharing a vault, invites | `components/VaultPeople.tsx`, `components/InviteLinkField.tsx` and `styles/40-invite-link.css` (Join with an invite link, shared with the team and wiki apps through `@hatch/app/ui`) | e2e-sharing |
| Folder access | folder rules, guests, hidden folders | `components/VaultRules.tsx` | e2e-sharing |
| Workspace settings | team, members, shared vaults, rules | `components/settings/Workspace.tsx` | e2e-workspaces |
| Single sign-on | SSO, OIDC, SAML | `components/settings/SingleSignOn.tsx` | e2e-workspaces |
| Workspace activity | audit log, activity filters, export CSV JSON, retention, SIEM streaming | `components/settings/WorkspaceActivity.tsx` | e2e-workspaces |
| User provisioning | SCIM, directory sync, Okta, Entra ID, provisioning token | `components/settings/Provisioning.tsx` | e2e-workspaces |
| Owner password step | confirm password before sign-in changes | `components/settings/OwnerStep.tsx` | e2e-workspaces |
| Security settings | change password, two-step sign-in, passkeys, signed-in devices | `components/settings/Security.tsx` | e2e-security |
| Privacy settings | crash reports, update checks | `components/PrivacySettings.tsx` | e2e-privacy |
| About | version | `About` in `components/PrivacySettings.tsx` | e2e-privacy |

## Publishing

| Name | Also called | Code | Suite |
|---|---|---|---|
| Sites button | Sites list | `components/SitesButton.tsx`, `components/Sites.tsx` | e2e-publish |
| Publish settings | site settings, kind of site | `components/Publish.tsx`, `components/PublishStart.tsx`, `components/siteChanges.ts`, `styles/22-publish-screens.css` (loads with it, through `styles/views/publish.css`; what other screens share in `styles/22-publish.css`) | e2e-publish |
| Site preview | preview before publishing, see the site first | `components/SitePreview.tsx`, `packages/publish/src/preview.ts`, `styles/22-publish-screens.css` | e2e-publish |
| Site panel | live site preview, the page beside the note, hot reload for sites | `sitePagePanel.tsx`, `components/SitePage.tsx`, `packages/publish/src/preview.ts`, `styles/22-publish-screens.css` | e2e-site-page |
| Visitors section | site analytics, stats | `components/SiteStats.tsx` | e2e-analytics |
| Domain section | custom domain | `components/SiteDomain.tsx` | e2e-domains |
| Notifications section | email me when something arrives | `components/SiteNotify.tsx` | e2e-publish |
| Webhook section | form webhooks | `components/SiteWebhook.tsx` | e2e-publish |
| Content API section | pages as JSON | `components/SiteContentApi.tsx` | e2e-publish |
| Look section | site template, fonts, spacing, header, post list, footer links, saved templates, style JSON | `components/SiteLook.tsx`, `components/SiteLookPreview.tsx` (the live preview), `components/SiteBlocks.tsx` (the Blocks tab), `components/SiteFooter.tsx` (footer links), `components/SiteLogo.tsx` (logo, header and footer slots), `packages/publish/src/siteStyle.ts`, `packages/publish/src/styleFields.ts`, `styles/22-publish-screens.css` | e2e-site-look |
| Docs settings | docs site, tabs, fade between pages, API reference, Try it | `components/DocsSettings.tsx` (see `docs/docs-sites.md`) | e2e-docs |
| Languages field | site languages, translations, how many pages are translated | `components/LanguagesField.tsx`, `packages/publish/src/i18n.ts` (see `docs/site-templates.md`) | e2e-publish |
| Email updates | newsletter | `components/Publish.tsx`, `styles/25-newsletter.css` | e2e-publish |
| Hiring | careers, candidates, applications | `components/EmailCandidate.tsx`, `components/DeleteCandidates.tsx` (see `docs/careers.md`) | e2e-careers |
| Presenting | slideshow, speaker notes | `components/Present.tsx`, `styles/35-present.css` (loads with presenting and the Slides panel, through `styles/views/present.css`, see `docs/slides.md`) | e2e-slides |
| Live editing | presence, cursors | `components/LivePeers.tsx`, `styles/28-live.css`, person colors in `styles/00-people.css` (see `docs/live.md`) | e2e-live |

## Agent sessions (desktop)

| Name | Also called | Code | Suite |
|---|---|---|---|
| Plugin view | a plugin's screen, app inside Hatch | `components/PluginView.tsx` (a plugin's `ctx.ui.addView`, or the page saying its plugin is off), `.h-plugin-view` in `styles/03-main.css` (see `docs/plugins.md`) | e2e-plugins |
| Sessions | session board, session library | `components/Sessions.tsx`, `styles/36-sessions.css` (loads with the screen, through `styles/views/sessions.css`; the frame in `styles/36-sessions-frame.css`; see `docs/sessions.md`) | e2e-sessions |
| Corrections | agent rules, correction ladder | `components/SessionsCorrections.tsx` | e2e-sessions |
| Notes to keep | agent notes, learned lines, notes your agents share | `components/SessionsNotes.tsx` | e2e-sessions |
| Review checks | from peer reviews | `components/SessionsReviews.tsx` | e2e-sessions |
| Sessions setup | accounts, folders, hooks | `components/SessionsSetup.tsx` | e2e-sessions |
| Usage | usage report, guards | `components/SessionsUsage.tsx` | e2e-sessions |
| Recall | past decisions added to prompts | `components/SessionsRecall.tsx` | e2e-sessions |
| Results | how sessions ended, left open | `components/SessionsResults.tsx` | e2e-sessions |
| Harness check | what's broken in agent setup, doctor | `components/SessionsDoctor.tsx` | e2e-sessions |
| Agent skills | skills written once as notes, copied to agents | `components/SessionsSkills.tsx` | e2e-sessions |
| Outbound check | what agents send out, secrets, banned words | `components/SessionsOutbound.tsx` | e2e-sessions |

## Shared controls

| Name | Also called | Code | Suite |
|---|---|---|---|
| Controls | Button, IconButton, Menu, Dialog, Switch, Segmented, Popover, Select, date picker | `components/ui.tsx`, `components/Select.tsx`, `components/DatePicker.tsx` (other apps; Team's due dates), `components/TitleField.tsx` (other apps: a page's title edited in place), `styles/01-buttons.css`, `styles/08-menus.css`, `styles/10-dialogs.css` (non-React: `packages/ui-dom`) | e2e-tooltips |
| Icon | icons | `components/Icon.tsx`, `packages/icons` | e2e |
| Theme transition | switching light and dark | `styles/16-theme-transition.css` | e2e-steady |
| Old review fixes | | `styles/19-fixes-review-3.css`, `styles/21-fixes-review-4.css` | all |
| Navigation styles | | `styles/33-nav.css` | e2e-routes |
