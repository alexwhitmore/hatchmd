# Sidebar cards

One quiet card above the account row: a short guide (a setup checklist with progress) or an announcement. Only one shows at a time.

- `packages/app/src/cards.ts`: the types, what the device remembers (`cards` in device settings, never the vault), and which card shows.
- `packages/app/src/guides.ts`: every card, in order. First match wins, so guides come before announcements.
- `packages/app/src/components/SidebarCard.tsx`: the card. `SidebarCardView` draws from props, so `?kit` shows every state.
- Suite: `scripts/e2e-sidebar-cards.py`. Test runs (`?e2e`) see no cards unless the URL has `&cards` or `&welcome`.

## Add a guide

```ts
export const SYNC_SETUP: Guide = {
  kind: 'guide',
  id: 'sync-setup',
  title: 'Sync your notes',
  steps: [
    { id: 'account', label: 'Make an account', done: (c) => !!c.state.account.user, run: (store) => store.openSettings('account') },
  ],
  when: (c) => c.state.account.available,
}
```

- `done` reads app state, so a step checks off however the person did it. Keep it cheap: it runs on every change.
- `run` takes them to where the step is done. When nothing in state shows it happened, call `sidebarCards(store).finish(guide, step)` there.
- A finished guide stays on screen until it's hidden or the app opens again, then it's gone for good.
- A hidden guide with steps left can come back from search ("Show “Title” in the sidebar").

## Add an announcement

Put it at the top of `ANNOUNCEMENTS` in `guides.ts`:

```ts
{ kind: 'announcement', id: 'slides-2027', title: 'Present any note', body: 'Headings become slides.', from: '2027-01-10', until: '2027-02-10', action: { label: 'Show me', run: (store) => store.openPalette('>Present') } }
```

- Only people who used Hatch before `from` see it. It isn't news to someone who just started.
- Give every announcement an `until`, so the list stays short. Remove old ones.
- Pressing the action, or hiding it, puts it away for good.

## Keep it calm

Short titles (they fold to one line), three to five steps, one or two sentences of news. Nothing that blinks, counts down or comes back after it's hidden.
