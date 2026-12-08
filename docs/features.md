# Feature switches

Settings, Features turns whole areas of Hatch on or off. Someone who wants a plain notes app picks **Notes only**. Someone who wants everything leaves it on **Everything**, the default. Any mix in between shows as **Your mix**.

![Settings, Features, with a switch for each area](images/app/features-light.webp#gh-light-mode-only)
![Settings, Features, with a switch for each area](images/app/features-dark.webp#gh-dark-mode-only)

## Switches in Settings, Features

Each switch in Settings, Features removes these parts of Hatch:

| Feature | Turning it off takes away |
|---|---|
| AI chat | The Chat panel, Settings, AI, the chat commands (Ctrl+J, or Cmd+J on a Mac), the chat step of the Get started guide, and the "with the chat" buttons in Your components |
| Agent sessions | Agent sessions in the sidebar, its commands, and its screens (old links show a notice with a button to turn it back on) |
| Publishing | Settings, Publish, the Sites button, the Site panel, site kits on the Welcome screen and in the guide, the publish and responses commands, the candidate actions on boards, and the pull of form responses and applications every 10 minutes |
| Slides | The Slides panel, Present, Turn into slides, slide exports (menu and commands), and the Present button on decks |
| Canvas | New canvas (menus and commands). A `.canvas` file opens on a notice page with a button to turn Canvas back on |
| Collections | New collection (menus and commands) and the Collection item in the Slash menu. A `.base` file opens on a notice page with a button to turn Collections back on, and a ```` ```base ```` block shows as its source |

## What stays on in every mix

Writing, links, tags, search, daily notes, templates, folders as boards, export to Word and PDF, and sync stay on in every mix. To turn off smaller pieces (Outline panel, Graph view, Comments, History panel, Git backup), use Settings, Plugins instead of Settings, Features.

## How feature switches behave

Feature switches follow these rules:

- **The vault never changes.** Turning a feature off hides it. Files stay where they are, and Obsidian still opens them. A file for a feature that's off opens on a page that says so, with a button to turn it back on.
- **Gone means gone.** No disabled buttons, no "upgrade" teasers. The menus, commands, panels, settings pages and sidebar rows of a feature that's off aren't drawn at all, and its code isn't fetched.
- **Plugins follow.** Built-in plugins tied to a feature pause while that feature is off, no matter how their own switch is set, and Settings, Plugins leaves them out. Turned back on, each starts again unless its own switch is off.
- **Old links still land.** An address naming a panel of a feature that's off opens without it, on a fresh load too, and a panel kept on this device from before is forgotten. `/settings/ai` with AI off shows the first settings page.
- **Kept on this device.** Feature switches don't sync across devices, like plugin switches. Hatch records which features you turned off on this device, so any feature added later starts on.

## In the code

### Adding a feature

1. Add it to `FEATURES` in `packages/app/src/features.ts`, with its built-in plugins.
2. Hide each place it shows up behind `store.state.features.<id>` (or `useAppState((s) => s.features.<id>)` in a component). Commands go in `commands.ts`, menus where they're drawn.
3. If it has a screen in the main area, return its id from `featureOfView`.
4. If it has deferred code, skip it in `warmDeferred` while it's off.
5. Add a line to the table above, and a check to `scripts/e2e-features.py`.
