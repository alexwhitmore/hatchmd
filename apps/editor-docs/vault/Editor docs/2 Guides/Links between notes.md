---
order: 3
---
# Links between notes

`[[Note name]]` links work when you tell the editor which notes exist.

```ts
createEditor({
  mount,
  content,
  linkCandidates: () => notes.map((n) => ({ target: n.path, title: n.title, folder: n.folder })),
  linkExists: (target) => notes.some((n) => n.path === target || n.title === target),
  onOpenLink: (target) => router.push(`/notes/${encodeURIComponent(target)}`),
})
```

| Option | What it does |
| --- | --- |
| `linkCandidates` | What typing `[[` suggests. Without it, no suggestions show |
| `linkExists` | Unknown links show dimmed |
| `onOpenLink(target, { newPane, peek })` | A link was opened: Cmd or Ctrl and click while editing, a plain click when read-only. `newPane` with Shift held too, `peek` with Alt and click |
| `linkHeadings(target)` | A note's headings, for `[[Note#heading]]` suggestions |
| `onCreateNote(name)` | A note that doesn't exist yet was picked. Make it, so the link isn't dangling |
| `newLinkNoun` | What the menu calls a new note: `"page"` in a wiki, `"doc"` in a team app. Default `"note"` |

## People and dates

Typing `@` suggests dates, then the same candidates. Mark a candidate `person: true` and it's listed first after `@`, with a person icon, and after the notes after `[[`.

## Menus in small boxes

The menus stay inside the scroll area around the editor. For a small editor that scrolls in its own box, like a message box, put `data-menus-over` on that box and they open over the page instead.
