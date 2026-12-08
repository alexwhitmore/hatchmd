# Tools for the AI in the browser (WebMCP)

WebMCP lets Hatch hand a browser's built-in AI agent direct tools like `create_note`, `edit_note` and `board_move_card` instead of making the agent click through screenshots or the accessibility tree. The agent calls a tool with structured input and gets a short answer back.

Hatch gives tools from three places:

- **The app.** Search, read and list notes, the open note and what's selected, open, create and edit notes, list and run commands, and every plugin's agent tools.
- **The shadcn components.** The board, chat, search and editor each give their own while they're on screen.
- **Your components.** `useWebMcpTools` from `@hatchmd/react`, or `registerTools` from `@hatchmd/webmcp` outside React.

## Turn WebMCP on or off

WebMCP is in Chrome behind a flag and in an origin trial. To try it, open `chrome://flags/#enable-webmcp-testing`, set it to **Enabled** and restart Chrome. When it's active, **Let your browser's AI use Hatch** appears in Settings, Privacy. In a browser without WebMCP, nothing changes: no tools, no switch and no extra code loaded.

Turn Hatch's WebMCP tools off in Settings, Privacy with **Let your browser's AI use Hatch**, and other open tabs follow the switch. Hatch's WebMCP tools are on by default because they only run when you ask your browser's agent to act, and every change can be undone.

## The app's tools

| Tool | What it does | Notes |
|---|---|---|
| `search_notes`, `read_note`, `list_notes`, `backlinks` | Read the vault | The chat's own tools, the same names as the MCP server's |
| `get_open_note` | The note on screen, its Markdown and the selected text | For "this note" |
| `open_note` | Show a note | By path or name |
| `create_note` | Make a note and open it | Fails if it's already there |
| `edit_note` | Find and replace, append, or rewrite a note | Goes in like an accepted chat change: undo takes it back, History keeps the version before |
| `list_commands`, `run_command` | The Command palette's commands, by id | Only allowlisted commands: ones that show something, make something new, or change a note in a way undo takes back. Nothing that sends, publishes, exports, imports, unlocks or switches vaults, and no plugin commands (plugins give tools of their own). A new command stays off until it's allowlisted |
| `<plugin>__<tool>` | Each plugin's agent tools | The same ones the Chat panel gets |

Reading tools set `readOnlyHint` and `untrustedContentHint` (notes are text people wrote, which the agent should treat as data). Nothing Hatch registers sets `consequentialHint`, because every change can be undone. Hatch loads its WebMCP code only in browsers that support WebMCP.

## Register your own WebMCP tools

```tsx
import { useBoard, useWebMcpTools } from '@hatchmd/react'

function Board() {
  const { columns, moveTask } = useBoard('Website')
  useWebMcpTools([
    {
      name: 'board_move_card',
      description: 'Move a card to another column',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, status: { type: 'string', enum: columns.map((c) => c.status) } }, required: ['path', 'status'] },
      execute: ({ path, status }) => moveTask(path, status),
    },
  ])
  // ...
}
```

Tools are registered while the component is on screen and registered again only when a name, description or schema changes. Each call runs the `execute` from the latest render, so it sees current state.

Outside React:

```ts
import { registerTools } from '@hatchmd/webmcp'

const stop = await registerTools(tools, {
  // Before every call. Return false to refuse it
  allow: (call) => !call.consequential || confirm(`Let the browser's AI ${call.name}?`),
})
stop() // takes them back
```

Good tools, from what we found writing these:

- **One tool per thing a person would do**, named with a verb (`board_add_card`), described by what it does and when to use it.
- **Throw with the next step in the message.** "No note called "Cabn". Use search_notes to find it." `registerTools` turns a throw into an answer starting `Error: `, because Chrome gives the agent only "Tool execution failed" for a thrown error.
- **Answer with what the agent needs next**, like the new card's path, not a whole page of state.
- **Annotate honestly.** `readOnlyHint` only if nothing changes, `untrustedContentHint` on anything people wrote, `consequentialHint` on anything that can't be undone.
- **All or nothing.** `registerTools` registers a batch at once and takes it all back if one fails, so the agent never sees half a workflow.

## Use Hatch WebMCP tools with UI SDK

[UI SDK](https://ui-sdk.dev) (Vercel's library of component behaviors) gives the browser's agent three tools for its components: `snapshot` lists the controls on screen with their values and actions, `query` lists a control's choices, and `act` sets values and presses buttons.

Hatch's tools work on the vault, including notes that aren't open. The two kinds go on the same page side by side, so an agent can fill a form from your notes: search the vault with Hatch's tools, then set the fields with UI SDK's.

```ts
import { createAgent, registerTools as registerPageTools } from '@ui-sdk/react/agent'
import { registerTools } from '@hatchmd/webmcp'

const agent = createAgent()
registerPageTools(agent, { allow: (step) => !step.confirm })
await registerTools(vaultTools, { allow: (call) => !call.consequential })
```

Each library asks its own `allow` for its own tools. Checked on 2026-12-05 in Chromium with WebMCP and `@ui-sdk/react` 0.1.0-beta.24: the browser listed all five tools, `act` set a Select and an input, and `search_notes` and `read_note` answered from the vault, each through its own `allow`.

Don't name your own tools `snapshot`, `query` or `act` on a page with UI SDK. The browser refuses a name that's already taken, and `registerTools` then takes the whole batch back and says which name clashed (`UI_SDK_TOOLS` lists the three).

When the model runs on your server with the [AI SDK](ai-sdk.md), give it both kinds in one call. Hatch's tools run on the server. UI SDK's `agentTools` have no `execute`, so the browser runs them and sends the result back:

```ts
import { hatchTools } from '@hatchmd/ai-sdk'
import { agentTools } from '@ui-sdk/react/agent'
import { jsonSchema, tool, type JSONSchema7 } from 'ai'

const hatch = await hatchTools({ fs, readOnly: true })
const page = Object.fromEntries(agentTools.map(({ name, description, inputSchema }) => [name, tool({ description, inputSchema: jsonSchema(inputSchema as JSONSchema7) })]))
// streamText({ ..., instructions: hatch.instructions, tools: { ...hatch.tools, ...page } })
```

The browser side runs each call with `agent[toolName](input)` in `useChat`'s `onToolCall`, as UI SDK's guide to running the model on your server shows.

## WebMCP benchmark

This benchmark compares the same task in Hatch with Claude Code three ways: browser tools (Playwright MCP) in a browser without WebMCP, browser tools in a browser with WebMCP (where Playwright MCP also lists the page's tools as `webmcp_<name>`), and only Hatch's WebMCP tools.

The task: make a note with a checklist in a folder, add a link to it at the end of another note, and switch to the dark theme. Every run starts from a fresh vault and is checked against the files afterwards.

Results on 2026-12-04, Claude Sonnet through Claude Code, medians of three runs each. Every run finished the task correctly. Tokens count everything the model read and wrote, cached reads included. The raw runs are in `bench/webmcp/results.json`.

| | Browser tools, no WebMCP | Browser tools + WebMCP | WebMCP only |
|---|---|---|---|
| Tool calls | 34 | 9 | 6 |
| Text the tools returned | 37,166 characters | 13,932 | 714 |
| Time | 51 s | 18 s | 7.5 s |
| Tokens | 458,689 | 126,208 | 29,475 |
| Cost | $0.152 | $0.059 | $0.014 |

With only WebMCP, the agent made 82% fewer tool calls, used 94% fewer tokens, cost 91% less and finished 85% sooner than with browser tools alone.

Most browser-only runs went on reading the page again after each click (8 snapshots and 10 clicks per run), while mixed runs still took a page snapshot and extra clicks before finding the WebMCP tools. Because this measures one task that Hatch's tools cover well, treat it as a direction rather than a rule: a task the tools don't cover still leaves the agent clicking.

Medians count only runs that finished the task correctly. Failed runs appear in the first row of the script's table. The same script runs any task: change `TASK` and `verify` in `run.mjs`.

To run it, build and serve the web app, then:

```sh
(cd apps/web && npx vite build --outDir /tmp/hatch-web && npx vite preview --outDir /tmp/hatch-web --port 4390)
node bench/webmcp/run.mjs http://localhost:4390 --runs 3 --out bench/webmcp/results.json
```

It needs Claude Code signed in and Playwright's Chromium. `--model` picks the model (Sonnet unless you say), `--modes browser,mixed,webmcp` picks the ways.

## In the code

- `npx vitest run packages/webmcp`
- `python3 scripts/e2e-webmcp.py <url>`: the app's tools in Chromium with WebMCP on, the Privacy switch, and a browser without it
- `python3 scripts/e2e-shadcn.py`: the components' tools
