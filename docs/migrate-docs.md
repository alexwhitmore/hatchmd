# Moving a docs site to Hatch

This is the guide for moving a Mintlify, Fumadocs, Docusaurus, Starlight, VitePress, Nextra or Next.js-style MDX docs site into Hatch, written so an agent can do the whole move from one prompt. Every page keeps its address, its place in the sidebar, its components and its look.

## The one command

```sh
npx -y -p @hatchmd/publish hatch-migrate <docs folder or .zip> <vault folder> [--folder Name] [--site out-dir]
```

(Installed, the command is `hatch-migrate`.) It:

1. Reads the docs folder, leaving out `node_modules`, `.git`, build output (`.next`, `dist`, `build`, `out`, `.docusaurus`, `.source`) and files over 25 MB.
2. Turns Fumadocs `<auto-type-table>` tags into prop tables, using the site's own `fumadocs-typescript`. Install the site's packages first (`pnpm install` in the site) or those tables are left out and listed in the report.
3. Imports it into the vault, in a folder named after the site (or `--folder`).
4. Writes the site settings to `.hatch/site.json`, if the vault has no site yet: name, logo, dark logo, tab icon, accent color, tabs, header links and button, footer links and redirects.
5. Builds the site once to check it, and writes it to `--site` if you give one.
6. Saves a report to `.hatch/migration-report.md` and prints it.

In code, `migrateDocs(vault, files, { folder })` from `@hatchmd/publish` does the same and returns the report. The app's Import dialog runs the same settings step.

## Prompt for an agent

> Move the docs in `<path>` to Hatch. Run `hatch-migrate <path> <vault> --site /tmp/site`, then read `.hatch/migration-report.md` and fix every item under "Needs a look" following Hatch's docs migration guide. Serve /tmp/site and open each kind of page next to the original site, light and dark, desktop and phone. Fix any difference and run it again until there are none.

## What comes over

| In the source | In Hatch |
| --- | --- |
| `<Note>`, `<Info>`, `<Tip>`, `<Warning>`, `<Check>`, `<Danger>`, `<Callout type>`, `<Aside>`, `<Admonition>`, `:::tip` | A callout, `> [!tip] Title` |
| `<Accordion>`, `<Details>`, `<details>`, `:::details` | A folded callout, `> [!faq]- Title` |
| `<Steps>` with `<Step>`, or headings inside `<Steps>`, Supabase `<StepHikeCompact>` | A `steps` block |
| `<Tabs>` with `<Tab>`, `<TabItem>`, `<TabPanel>` or `<TabsContent>`, `::: code-group` | A `tabs` block. Install commands become one tab per package manager |
| `<CodeGroup>` | A `tabs` block of code, named by file name. A single block stays a plain code block |
| `<Card>`, `<CardGroup>`, `<Cards>`, `<CardGrid>`, `<LinkCard>`, `<Tile>`, cards with `title` and `href` | A `cards` block with the same columns |
| `<LinkButton>`, a `<Button>` around a link | A `button` block |
| `<FileTree>`, `<Tree>`, `<Files>` | A `files` block |
| `<ParamField>`, `<ResponseField>` | A list item: name, type, required, default |
| `<ComponentPreview>` | A live `demo` when the import holds the built preview, and its source folded under View code |
| `<DocCardList>`, `<PagesList>` | Cards for the pages in that folder |
| `<Image srcLight srcDark>`, `<img className="dark:hidden">` | Two pictures, one for each mode (`#gh-light-mode-only`, `#gh-dark-mode-only`) |
| `<video>`, `<iframe>`, `<YouTube>` | A link Hatch shows as a player |
| Code fence `title=`, `{1,3-5}`, `showLineNumbers`, `wrap`, `// [!code ++]` | The same: file name, marked lines, line numbers, wrapping, added and removed rows |
| Snippets, `<$Partial>`, imported MDX | Their text, where they're used |
| `slug`, numbered names (`01-intro`), route groups | The same address, in a `slug` property when the vault path would give another |
| `sidebar_label`, `sidebarTitle`, `nav_title` | `sidebar_title` |
| Mintlify `redirects` | Site redirects |
| Pages the navigation doesn't name | `unlisted: true`: published and searchable, not in the sidebar |

The full alias list is in `packages/import/src/docs.ts` (`element`) and `docsMore.ts` (`moreElement`).

## Fix unmatched components in the migration report

Open `.hatch/migration-report.md` and check the **Needs a look** section, which lists each component with no Hatch match, its count and the affected pages. Its text was imported without its styling. For each item:

1. Rewrite it as a built-in component if one does the same job (see [What comes over](#what-comes-over) and [Components](components.md)).
2. Create a custom component in `.hatch/components/` if it is a site-specific component whose look matters (see [Your own components](components.md#your-own-components)). One custom component fixes every page that uses it.
3. Leave the plain text as is if the component was purely decorative.

Other things the report can name:

- **Links that go nowhere.** Usually pages outside the docs (a blog, the app, an API reference). Write them as full addresses, or import those pages too.
- **OpenAPI pages.** Fumadocs and Mintlify API pages are written out from the spec. To keep the reference in step with the spec, copy the spec into the vault and set `openapi` in `.hatch/site.json` (see [docs-sites.md](docs-sites.md#api-reference-from-an-openapi-spec)).
- **Other languages and versions.** One language and the current version come in. The report counts what was left out.
- **Blank pages.** Pages that were only a component Hatch can't run come in unlisted, so nothing empty shows in the sidebar.

## Checking it looks the same

Serve the built site (`npx serve /tmp/site`) and open these next to the original, light and dark, at 1280px and 390px:

- The home page, and the longest page.
- A page with code tabs, a page with steps, a page with cards, a page with callouts.
- The sidebar with a deep group open, and search.

If the original's accent color, fonts or logo look different, set them in `.hatch/site.json` (`accent`, `logo`, `logoDark`, `css` for a stylesheet in the vault). The settings are in [docs-sites.md](docs-sites.md).
