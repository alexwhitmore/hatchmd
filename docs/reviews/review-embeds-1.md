# Review: embeds (1)

An outside review of collections in notes, collection charts, web embeds and note embeds.

## Resolution

Fixed:
1. A malformed link (bad `%` escapes) no longer breaks a note, a paste or a site build.
2. Collections and charts on published sites only ever see published notes. Links, backlinks and `file()` lookups are cut down to published notes too, so a private note can't show up as a row, a value, a count or a label. Errors on sites are generic.
3. A view's `limit` now counts published notes only.
4. Enter on a video's play button plays it.
5. Videos inside embedded notes and tabs show as links in the app, so nothing loads until clicked.
6. Sorting a collection in a note no longer rewrites its YAML. The sort is for that view of it only. An Edit YAML button opens the source, and `![[X.base]]` never writes the file.
7. Keyboard-selected embeds show a focus ring. Undo works from inside a collection.
8. Every collection, chart and embed on screen shares one list of the vault's files per change, and embedded notes re-read only when they change.
9. Heading embeds match the heading's text first, in any script, then its slug.
10. Only web addresses that don't end like a picture become link cards.
11. On sites, a note embedded mid-sentence stays a link, embedded headings drop their ids, and links inside an embedded note resolve from that note.
12. Block embeds (`#^id`) stay links. Pasting only turns YouTube links into embeds, since that's what Obsidian plays from `![](url)`. Unlisted Vimeo links keep their hash. Embedded collections that fail to load stop saying "Loading". React roots mount in their own child element.

Left for later (in `docs/backlog.md`):
- Sites served from the shared address (`/s/<slug>/`) run sandboxed, so video players there may refuse to play. Check, and fall back to links.
- An embed whose target is made or renamed later stays a link until the note is reopened.
