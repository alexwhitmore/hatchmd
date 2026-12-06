---
layout: home
title: Hatch
description: The notes app your agents share. Markdown files in a folder you own, sites you publish from them, and packages to build your own apps on top.
actions:
  - "[[Quickstart|Get started]]"
  - "[[Connect an agent]]"
---

## Plain files you own

Every note is a Markdown file in a folder on your computer. Hatch opens your Obsidian vault as it is, never rewrites a file you didn't change, and keeps formatting it doesn't know exactly as typed.

![A note in Hatch with a picture, tasks and a table](../images/app/note-light.webp#gh-light-mode-only)
![A note in Hatch with a picture, tasks and a table](../images/app/note-dark.webp#gh-dark-mode-only)

## One memory for every agent

Claude Code, Codex, Cursor and your own agents read and write the same vault through Hatch's agent server (MCP), following the filing rules you write in it. The chat in the app shows each change it wants to make as a diff you keep or undo.

```sh
claude mcp add hatch -- npx -y @hatchmd/mcp ~/notes
```

## Notes that do more

Charts, tabs, steps and forms are plain code blocks that still read fine as text. Collections show notes as tables, boards and calendars, saved as Obsidian Bases.

![A collection of projects as a board grouped by status](../images/app/collection-board-light.webp#gh-light-mode-only)
![A collection of projects as a board grouped by status](../images/app/collection-board-dark.webp#gh-dark-mode-only)

## Publish any folder

Turn a folder into a blog, portfolio or docs site, like this one. Host it anywhere as static files, or on your own Hatch server with custom domains, subscribers and forms.
