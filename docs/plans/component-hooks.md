# Behavior hooks for built-in components (later)

An idea from December 2026: let a site pass a function to a built-in component to change how it behaves, say tabs that switch differently on one page. The aim is that an agent extends the component it has instead of writing a new one.

What we did instead: Markdown settings for the real needs (tabs `sync` and `open`, steps `start`), and a rule in the components guide that agents try a component's settings before making their own. See "Tabs" and "Steps" in `docs/components.md`.

Why not hooks yet:
- A hook means JavaScript from the vault running on every published site. Sites allow only their own scripts (CSP), and anything a vault ships must be checked the way plugin code is.
- Each hook is a promise. Once the repo is public, renaming or dropping one breaks someone's site.
- Settings cover what people have asked for so far, and agents and Obsidian readers can read them as plain text.

When to revisit: when the same request for a built-in component comes up twice and no setting can express it. Then:
1. Name the events a component offers (a tab opened, a step reached) as `data-hb-*` attributes and DOM events, not functions in settings. A site's own script listens for them. That is one small public surface, and it works with the CSP.
2. Document each event in `docs/stability.md` before shipping it.
3. Run it through peer review, since it touches what published sites run.
