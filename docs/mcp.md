# Connect an agent

Connect any Model Context Protocol (MCP) agent to search, read and write your local Hatch vault without opening the app or signing in. The server reads a vault folder on your computer directly. Don't use it for a browser-only vault with no local folder, and use `@hatchmd/ai-sdk` instead when giving vault tools to an agent in your own code.

## Set up the Hatch MCP server

The server is the npm package `@hatchmd/mcp`. Give it the path to your vault.

````tabs
tab: Claude Code
```sh
claude mcp add hatch -- npx -y @hatchmd/mcp /path/to/your/vault
```
tab: Codex
```sh
codex mcp add hatch -- npx -y @hatchmd/mcp /path/to/your/vault
```

Codex asks before every MCP tool call, and in `codex exec` or an unattended run nobody is there to say yes, so every call fails. To let Hatch's tools run, add this to `~/.codex/config.toml`:

```toml
[mcp_servers.hatch]
default_tools_approval_mode = "approve"
```
tab: Cursor
In `.cursor/mcp.json` (one project) or `~/.cursor/mcp.json` (every project):

```json
{
  "mcpServers": {
    "hatch": { "command": "npx", "args": ["-y", "@hatchmd/mcp", "/path/to/your/vault"] }
  }
}
```
tab: Claude Desktop
In Settings, Developer, Edit Config:

```json
{
  "mcpServers": {
    "hatch": { "command": "npx", "args": ["-y", "@hatchmd/mcp", "/path/to/your/vault"] }
  }
}
```
````

Or let your agent do it:

```prompt
prompt: |
  Connect this agent to my Hatch vault through Hatch's MCP server, the npm package @hatchmd/mcp. Read https://hatch-docs.pages.dev/agents/connect-an-agent.md first.
  1. Find my vault without changing anything: a folder of Markdown notes, often with a .hatch or .obsidian folder in it. Ask me which one it is if there's more than one, with your best guess first.
  2. Ask whether you should be able to write notes, or only read them (the --read-only flag).
  3. Add the server the way this agent adds MCP servers, with the vault's full path.
  4. Check it works: call vault_guide, then tell me in two lines what the vault holds.
```

Add `--read-only` after the path to leave out every tool that writes. Without a path, the server uses `HATCH_VAULT`.

To check that the MCP server works, ask your agent "what's in my vault?". You should see the agent call `vault_guide` and list your vault's folders, tags and filing rules. If the folder list is empty, check that the path points to your vault folder. When you ask the agent to "file this as a note", it searches first and links related notes with `[[Note]]`.

## Tell agents where things go

Write your filing rules in `AGENTS.md` at the vault root, or in `.hatch/AGENTS.md`: which folder meetings go in, what to tag, what never to touch. The `vault_guide` tool hands agents those rules along with what it learns from the vault itself: its folders, common tags and properties, templates and daily notes.

## What slowed agents down

When an agent has to guess (no rule for where meetings go, two notes with the same name, a template that doesn't fit), it can say so with `report_friction`.

Each problem becomes one line in `Agent friction.md` at the vault root, listed once however many agents hit it. Fix the cause, usually a line in `AGENTS.md`, then delete the line.

Until you delete a line, `vault_guide` shows the last ten problems to every agent. To turn this off, hide the note from agents ([Keeping a note from agents](#keeping-a-note-from-agents)).

## Tools

| Kind | Tools |
|---|---|
| About Hatch | `about_hatch` answers "can Hatch do X?" from [capabilities.md](capabilities.md), in a few hundred tokens |
| Reading | `vault_guide`, `search_notes`, `query_notes` (by property), `read_note`, `list_notes`, `list_tags` |
| Writing | `create_note` (from a template, with properties and tags), `append_to_note`, `add_to_section`, `replace_in_note`, `move_note` (updates links to it), `add_to_daily_note`, `report_friction` |
| Routines | `routines` (the format and this vault's routines), `check_routine`, `save_routine` |
| Components and sites | `components`, `make_component`, `check_component`, `check_component_file`, `save_component`, `slides`, `site_look`, `check_site_style` |
| Design tokens | `design_tokens`: every `--h-*` token, what it does and the words that mean it. `find` gives the best matches for a request, `check` checks names and values (kind, safety, contrast) |

`search_notes` ends with up to two notes the search didn't find but its top hits link to or are linked from, each marked `related` with the reason (`links to People/Dana.md`). An agent that finds a person's note also sees the decision it points at, without searching again. Notes kept from agents never show up there.

Writes touch only what the tool names: `append_to_note` adds to the end, `replace_in_note` changes only the text it matches, and each write reads the note fresh first.

If the note is open in Hatch at the time, the app merges the change into what's on screen. Plugins in the vault can add tools of their own (see [Writing a Hatch plugin](plugins.md)).

### Write safety

No write tool saves an API key, token or private key. Because every agent and synced copy can read a note, any write holding a secret (such as a GitHub token, an Anthropic or Stripe key, or a private key block) is refused whole, and the agent is told to keep the key in a password manager and note where it's kept. Placeholders like `sk-ant-xxxx` and plain discussion about keys go through.

## Turning repeat work into something that lasts

The server offers one prompt, `find_repeat_work` (in Claude Code, type `/` and pick it from the hatch server). It asks the agent to look back over the last two weeks, or the number of days you give, for what you keep asking it to do by hand, and to propose a home for each chore that will last: a rule in `AGENTS.md`, a template, a collection, a component or a plugin. 

Because the agent has been doing that repeat work, it suggests what is worth keeping and asks before writing anything.

## Routines

Agents can read, validate and propose scheduled YAML routines in `.hatch/routines/` using `routines`, `check_routine` and `save_routine`. A new or changed routine never runs until you approve it on your runner. See [routines.md](routines.md) for the format and runner setup.

## Keeping a note from agents

Drafts, scratch notes and opinion pieces can mislead an agent that takes them for the team's agreed view. Choose "Hide from agents" in a note's ⋯ menu, or give it the property `agents: false`.

Every agent tool in Hatch then acts as if the note isn't there: this server, the AI SDK tools, the built-in chat and browser tools leave it out of search, lists, backlinks and the vault guide, and won't read or change it.

People still see it as usual, and the property stays out of the list under the title. Choose the item again, or delete the property, to let agents see it.

It covers Hatch's tools only. An agent that opens the vault folder itself, like Claude Code with file access, can still read the file. Put such notes outside the folders that agent works in.

## How fresh a note is

Old pages served as current are how wikis give confident wrong answers. Every note an agent finds or reads comes with `updated`: the latest of when the file last changed and its `reviewed` or `updated` property (YYYY-MM-DD).

A note nobody changed or reviewed in 180 days also comes with `stale`, a sentence telling the agent to check it against newer notes.

When a note is still accurate, set `reviewed` to today's date to vouch for it without editing it. The built-in chat follows the same rule.

## From your own code

To give an agent you're building the same tools, use `@hatchmd/ai-sdk` with Vercel's AI SDK (see [Agent memory with the AI SDK](ai-sdk.md)), or start the server yourself with `createHatchMcpServer` from `@hatchmd/mcp`.
