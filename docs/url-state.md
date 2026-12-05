# URL state

`@hatchmd/url-state` keeps typed, validated state in the address, with one API on every shell. A feature declares its keys once, and gets back typed values, defaults, batched writes and a choice of a new history entry or a replace. It's Hatch's own take on nuqs, without Next.js or React Router, and it works on the desktop and phone apps too.

## Declare it once

```ts
import { parseAsInteger, parseAsStringLiteral } from '@hatchmd/url-state'

// Outside any component, so it's made once
const view = parseAsStringLiteral(['table', 'board']).withDefault('table')
const page = parseAsInteger.withDefault(1)
```

Parsers never throw. Anything they can't read is `null`, and the default shows instead.

| Parser | Reads |
| --- | --- |
| `parseAsString` | any text |
| `parseAsInteger`, `parseAsFloat` | numbers, nothing else (`1e3` and `0x10` are not) |
| `parseAsBoolean` | `true`, `false`, `1`, `0` |
| `parseAsStringLiteral([...])` | one of a fixed list, typed as that union |
| `parseAsPattern(/^...$/)` | text matching a pattern, like an id |
| `parseAsIsoDate` | `2026-12-01` |
| `parseAsArrayOf(parser, ',')` | a list in one value. A bad item drops the whole list |
| `parseAsJson(validate)` | structured state. `validate` is your schema (any library's `parse` works) |
| `createParser({ parse, serialize })` | your own |

`.withDefault(v)` gives the value to show when the key is missing. A value equal to its default leaves the address (`clearOnDefault`, on by default). `.withOptions({ history: 'push' })` makes every write from that parser a new history entry.

## In React

```tsx
import { useQueryState, useQueryStates } from '@hatchmd/url-state/react'

const [v, setView] = useQueryState('view', view)
void setView('board', { history: 'push' })

const [{ view: v2, page: p }, set] = useQueryStates({ view, page })
void set({ page: p + 1 })
```

The app wraps everything in a `UrlStateProvider` with `store.url`, so any component can call the hooks. A component re-renders only when its own keys change.

## Outside React

`store.url` is the same state: `store.url.get('view', view)`, `store.url.set('view', view, 'board')`, `store.url.subscribe(fn)`. `defineUrlState({ ... })` reads and writes a whole schema on any query string, which is how the router keeps `panel`, `chat` and `q`.

## How writes go out

- Reads see a write at once. The address changes in the next microtask.
- Writes in the same tick go out together, as one entry. Push wins over replace.
- Quick replaces (typing in a search box) are spaced at least 50 ms apart, since browsers limit how often the address may change.
- Back and Forward drop writes that were meant for the address you just left.
- Keys a feature doesn't declare are never touched.

## Where the address lives

An adapter maps the address (`/Reading/Red-Rising?view=board#chapter-1`) onto the shell:

| Adapter | Shell |
| --- | --- |
| `pathAddress({ base })` | the web, through the History API |
| `hashAddress()` | desktop and mobile, where the app is one page |
| `memoryAddress()` | tests and anywhere without a browser |

`deepLinkAddress(url, { origins, schemes })` turns a link from the OS (`hatch://open/...`, or the web app's own `https://` links) into an address, or null when it isn't one of ours. The shell then calls `adapter.open(address)`.

In the app the router sits between the hooks and the adapter (`store.router.address`), so a feature's push is a real entry that the Back button knows about. When a note changes, its feature state is left behind. Flags like `?e2e` stay.

## Rules

- Route keys (`panel`, `chat`, `q`) belong to the router. Pick other names.
- Declare parsers at module level.
- Put only what someone would want in a shared link or after a reload in the address. Scroll positions and hover state don't belong there.
