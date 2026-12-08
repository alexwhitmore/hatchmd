# Announcements on sites

Two ways to tell readers something, set in `.hatch/site.json` and checked like every other setting (problems show as publish warnings). Both work on every kind of site.

```json
{
  "announcement": {
    "link": { "label": "The course reopens on December 8.", "url": "https://example.com/" },
    "text": "Join the waitlist for two free lessons."
  },
  "popup": {
    "title": "The course reopens December 8",
    "text": "Join the waitlist and get two free lessons in the meantime.",
    "button": { "label": "Join the waitlist", "url": "https://example.com/" },
    "delay": 3,
    "pages": "home"
  }
}
```

## Announcement bar (`announcement`)

The `announcement` object in `.hatch/site.json` adds a bar across the top of every page, above the header, showing the link in bold followed by the text. Set these fields:

- `text` (up to 240 characters) and `link` (`label`, `url`): include either or both.
- `dismissible`: whether readers can close the bar (default `true`).
- `until`: the last day the bar shows, such as `2026-12-31`, using the reader's local date. The bar hides itself after that day even without a republish, and the next publish leaves it out.
- `id`: keeps the bar closed for readers who dismissed it while the id stays the same. Leave `id` out to base it on the text, so changing the message shows the bar again.

## The popup

A small dialog that opens once per reader, `delay` seconds after the page (0 to 30, default 3), on the home page or on `"pages": "all"`. Escape, the close button, a click outside or the button closes it, and it doesn't open again on that device. It never opens on top of another dialog.

- `title` (required), `text`, `button` (`label`, `url`), `delay`, `pages`, `until`, `id`.

## How announcement bars and popups behave

Dismissals, focus and links follow these rules:

- What a reader closed is kept in their browser (`hatch-dismissed` in local storage, the last 20 ids). Nothing is sent anywhere.
- The page reads that list in the document head, so a closed announcement bar stays hidden from the first frame and never flashes back.
- The popup moves its focus to itself when it opens, has a labelled heading, and only fades in for readers who haven't asked for less motion. On phones it sits at the bottom, within thumb reach.
- Links can be web addresses, `mailto:` or paths on the site. Anything else (`javascript:`, `data:`) is dropped.
- Invalid announcement or popup settings show plain-language warnings when you publish.

## In the code

`packages/publish/src/announce.ts` (reading, checking, HTML, CSS, the script), `templates.ts` (where they go on the page), `site.ts` (wiring), `mode.ts` (the closed list). Tests: `announce.test.ts`.
