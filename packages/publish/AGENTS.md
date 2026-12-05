# @hatch/publish

Turn a Hatch vault into a website: docs, blog or portfolio. Static output you can host anywhere, or publish on a Hatch server.

## Rules

- Builds static sites. Runs on the server, so no DOM.
- User HTML goes through `sanitizeHtml` from `@hatch/text` (`packages/text/src/html.ts`).
- Site CSS lives in `templates.ts`. Docs sites add theirs in `docsTheme.ts` (see `docs/docs-sites.md`).
- Blog and portfolio looks beyond themes are templates and typed style in `siteStyle.ts` (see `docs/site-templates.md`). Announcement bars and popups are `announce.ts` (see `docs/site-announcements.md`). Add a setting there (rule, help text, CSS), never a free-form CSS hole.
