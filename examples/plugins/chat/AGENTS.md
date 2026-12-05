# Chat notes

The Chat plugin keeps each channel as notes, one per day:

```
Chat/<channel>/<YYYY-MM-DD>.md
```

Channel names are lowercase letters, numbers and dashes. Each message is a header line, a blank line, then the text:

```
###### Alex · 14:02 ^m-3k2j9a

Shipping the footer fix today, see [[Fix the footer]].
```

- The header is six `#`, the author, ` · `, the time as HH:MM (24 hours, local), then ` ^m-` and a short random id of lowercase letters and numbers.
- To post, add a new message at the end of today's note (create it if it's missing). Never change or reorder other people's messages.
- A line in the text that starts with `###### ` gets a backslash in front, so it isn't read as a header.
- Link notes with `[[Note name]]` like anywhere else.
