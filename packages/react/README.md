# @hatchmd/react

Headless React hooks over a Hatch vault: boards, chat channels with typing, search and long lists. Your markup, Hatch's data (plain Markdown notes agents and Obsidian can read).

```tsx
<HatchProvider vault={vault} me="Alex">
  <App />
</HatchProvider>

const { columns, moveTask } = useBoard('Website')
const { messages, send, typing } = useChannel('general')
const { query, setQuery, results } = useVaultSearch()
```

The guide is [docs/react.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/react.md).
