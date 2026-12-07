# Hatch's shadcn registry

Install Hatch's board, chat, search and editor into a React app as shadcn components you own. Each component reads and writes a Hatch vault of plain Markdown notes shared with agents, sync and Obsidian. If you want headless hooks without shadcn styling, use `@hatchmd/react` directly ([react.md](react.md)).

> `@hatchmd/grid` is not on npm yet because it depends on `@hatchmd/app`. The other items install from npm after you add the `@hatchmd` registry in `components.json` (see [Set up the Hatch shadcn registry](#set-up)).

## Set up

Tell shadcn where the `@hatchmd` items are, in `components.json`:

```json
{
  "registries": {
    "@hatchmd": "https://<your Hatch host>/r/{name}.json"
  }
}
```

Every Hatch web build serves the registry at `/r/` (`apps/web/public/r`).

Then put the vault around the part of your app that uses it:

```tsx
import { HatchVault } from '@/components/hatch/hatch-vault'
import { Board } from '@/components/hatch/board'

<HatchVault me="Alex">
  <Board project="Website" />
</HatchVault>
```

`HatchVault` keeps the vault in the browser's own storage, apart from Hatch's own web app vault, and starts it with a small team workspace. `vaultKey` keeps two apps on one site apart.

To open a folder, a server vault or anything else, use `HatchProvider` from `@hatchmd/react` with your own `Vault` (see [react.md](react.md)).

## Available shadcn components

| Item | What you get | Built on |
|---|---|---|
| `@hatchmd/hatch-vault` | `HatchVault`: a vault in the browser, with Hatch's hooks in reach. The others need it | `@hatchmd/react` |
| `@hatchmd/board` | `<Board project="Website" />`: columns by status, drag to move, add at the foot of a column. Moves show in other tabs at once | `useBoard` |
| `@hatchmd/chat` | `<Chat channel="general" />`: messages, who's typing, older days | `useChannel` |
| `@hatchmd/search` | `<VaultSearch onPick={(path) => ...} />`: tasks by id, status, assignee or label, then full text | `useVaultSearch` |
| `@hatchmd/editor` | `<Editor value={md} onChange={setMd} />`: Hatch's Markdown editor, unchanged blocks byte for byte | `@hatchmd/editor/react` |
| `@hatchmd/grid` | `<Grid csv={text} onChange={save} />`: opens a million-row CSV as fast as ten rows, with select, copy, paste, edit, sort and filter. Not on npm yet | `@hatchmd/app/grid` |

Each item also gives the AI built into the browser its own tools while it's on screen (WebMCP): `board_read`, `board_add_card` and `board_move_card`, `chat_read` and `chat_post`, `search_vault` and `open_result`, `editor_read` and `editor_edit`.

The agent calls them instead of reading the page and clicking. With two of one kind on a page, give each an `agentName` (`<Board project="Website" agentName="website_board" />`). See [webmcp.md](webmcp.md).

The board, chat and search use Tailwind classes and shadcn's tokens (`bg-card`, `text-muted-foreground`, `ring-ring`), so they take your theme. The editor and grid use Hatch's own controls.

The installed `shadcnTokens` helper maps Hatch's colors to your theme, dark mode included. Their styles name only Hatch's own classes, so the rest of your page is untouched.

## In the code

- The components are in `apps/registry/src/hatch`, listed in `apps/registry/registry.json`.
- After changing one, run `pnpm --filter @hatch/registry build`. It writes `apps/web/public/r`, and `apps/registry/src/registry.test.ts` fails while that's out of date.
- `npx tsx scripts/registry-install.ts` installs every item into a new Vite app with the pinned shadcn CLI, as someone outside this repo would, then checks each file landed as served, that adding again changes nothing, and that the app type-checks and builds against the `@hatchmd` packages on npm. Run it after changing an item and after each npm release. It needs npm; add `--offline-shadcn` where ui.shadcn.com is blocked. Items that need a package npm doesn't have (the grid) are listed as skipped.
- Every documented command pins the CLI (`shadcn@4.24.0`, the version in `apps/registry/package.json`) and names the `@hatchmd/` namespace, since a bare name like `board` installs from shadcn's own registry. The unit test checks the docs.
- `apps/shadcn-demo` is a shadcn app using all of them on one vault (`pnpm --filter @hatch/shadcn-demo dev`, port 5185; `?as=Sam` in a second tab to be someone else). `scripts/e2e-shadcn.py` checks it. `?show=board,chat`, `?rows=1000000`, `?title=` and `?about=` trim it for recordings, and `python3 scripts/demo-videos.py <folder>` records the short demo videos (two people live on one board and chat, and a million-row grid) as MP4s. With `--agent` it also records a real model, through the AI SDK with the vault as memory, turning a standup into cards and a chat post (`src/agent/server.ts`, which also runs on its own with `pnpm --filter @hatch/shadcn-demo agent-demo`; it needs `ANTHROPIC_API_KEY` or `AI_GATEWAY_API_KEY`).
