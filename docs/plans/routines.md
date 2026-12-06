# Routines: work that runs with the laptop closed

Status: plan, reviewed once by Neon (10 findings, all taken, see the end). Ranked first in the creator study (an agent vault that keeps working when the laptop is closed) and the core of what Kody does well: work done once stays done, and no model decides how to do it again.

## The problem

Hatch's vault lives on the person's devices. When every device is asleep, nothing happens: no digest at 8 AM, no feed pulled into the Inbox, no note filed when a webhook fires. People ask an agent to do the same chore every morning, which costs tokens and drifts. The `find_repeat_work` prompt finds those chores, but today the only lasting homes it can offer are rules, templates and plugins, and plugins only run while the app is open.

## What a routine is

A small YAML file in the vault, `.hatch/routines/<id>.yaml`: a trigger and a list of steps from a fixed set. People read and edit it, agents write it from an example, and it syncs with the vault like any file.

```yaml
name: Morning reading list
on:
  schedule: every day at 07:30
timezone: Europe/London          # optional, the runner's own time zone otherwise
steps:
  - fetch: https://example.com/feed.json
    as: feed
  - pick: feed.items
    new: url                     # only items not seen on an earlier run
    max: 10
    as: items
  - write:
      daily: true
      section: Reading
      each: items
      line: "- [{{title}}]({{url}})"
```

No model runs in a routine, and no code from the vault runs anywhere. A step is one of:

| Step | Does | From |
|---|---|---|
| `fetch` | GET a URL over HTTPS and read it as JSON, later RSS and Atom | PR 1 (JSON), PR 2 (feeds) |
| `pick` | Takes a list out of an earlier step's result, keeps only new items (`new: <field>`), caps it | PR 1 |
| `query` | Notes matching properties, tags or a folder (the engine behind `query_notes`) | PR 1 |
| `write` | Appends to a note, adds to a section, adds to the daily note, or creates a note from a template, once per item or once in all | PR 1 |
| `email` | A short digest to the owner's confirmed address, through a server route with a daily cap and a plan gate | Later |
| `publish` | Rebuilds the published site | Later, once Node builds match the app's (diagrams, card images, plugin parts) |

Triggers: `schedule` (every N minutes, at least 15, or daily or weekly at a time), then `webhook` and `changed` (a note in a folder changed, ignoring the runner's own writes, with a cooldown).

### Writing safely

- Values from a feed or webhook are text, never Markdown: `{{x}}` escapes Markdown and turns line breaks into spaces, and a value used as a link must be an `http(s)` address or the item is skipped. Names used in paths go through `sanitizeName`.
- A routine never writes to hidden paths or to notes kept from agents (`agents: false`), and never reads them in `query`.
- The daily note follows `.obsidian/daily-notes.json` (folder, format, template) when the vault has one, else the folder where `YYYY-MM-DD` notes already are, else `Journal`.
- Writes go through `Vault.write` the way the MCP tools do, reading the note fresh first.

## Where routines run

The format and the engine are one package, `@hatch/routines`, with every outside effect behind a port (vault, fetch, clock, keys). It runs in the **runner** (`hatch-runner`, Node, also a Docker image): an always-on machine the person controls, like Jarvis, a small VPS or a NAS.

- PR 2: the runner on a folder on its own disk (a plain vault, or one synced by git or Syncthing).
- PR 3: the runner as one more sync device. It pairs once from Settings, Devices with a **runner token**: one vault, revocable, listed with the other devices, unaffected by password changes and SSO rules, and with no access to billing, sites or AI keys. For an encrypted vault it holds the key on the person's own machine, like the phone does, in a file only it can read (mode 0600, or a mounted Docker secret). The hosted server never holds an encrypted vault's key.
- Hosted runs for plain vaults and the desktop app's "Run now" come later. The desktop can't fetch arbitrary feeds from its renderer (CORS) and would race the runner.

### Keys and the network

Keys never live in the vault. The runner's own config (`runner.json` beside its data, outside the vault) binds each key to the hosts it may go to:

```json
{ "keys": { "github": { "env": "HATCH_KEY_GITHUB", "hosts": ["api.github.com"] } } }
```

A routine can only name a key (`key: github`). A synced routine can't add a host for a key, so a shared editor or a misled agent can't send it anywhere new. Every fetch is HTTPS only, resolves through the server's `guardedLookup` (no private or local addresses), follows no redirects when a key is attached and at most three otherwise, and caps the response size and time.

### Who may run what

A routine runs as the vault's owner, so the runner runs a routine only once the owner has approved that exact file. Approval pins the file's hash in the runner's own state: `hatch-runner approve` in PR 2, Settings, Routines in PR 5 through the runner token's own endpoint, never through a file in the vault. An edited routine stops until it's approved again, and the vault's status note says so. So a shared editor, a sync conflict or a prompt-injected agent can write a routine but can't make it run.

### State

What a routine has seen and when it last ran stays in the runner's own data, not in the vault, so it never makes conflict copies or wakes every device on a no-op run. The vault gets one status file, `.hatch/routines/status.json` (each routine's last result and any problem), written only when a result or problem changes. `vault_guide` shows it to agents.

### Webhooks (PR 4)

A vault-scoped server table (`routine_hook`, referencing `sync_vault`) holds a hashed token per webhook, made through the runner token's API and revoked with it. `POST /api/routines/hook/<token>` stores the body (size-capped, rate-limited, kept a day) for the runner to collect when it polls. The token itself is shown once in Settings and kept in the runner's data, never in the vault. The site inbox stays for sites.

## For agents

- MCP gains `routines` (the format, the steps, an example), `check_routine` (checks a file the way the runner will) and `save_routine` (checks, refuses key-shaped values including bearer headers and passwords in addresses, then saves to `.hatch/routines/<id>.yaml`), like `make_component`, `check_component` and `save_component`.
- `find_repeat_work` lists a routine as a home for chores that need no judgment.
- `vault_guide` shows each routine's name, whether it's approved and its last result.

## Build order (one PR each)

1. `@hatch/routines`: format, checker, engine with ports, `fetch` (JSON), `pick`, `query`, `write`, value escaping, daily notes. MCP `routines`, `check_routine`, `save_routine`. Unit tests with a fake clock and fetch.
2. `hatch-runner` on a folder: schedule loop, approval by hash, runner-local state, status file, keys by name and host from `runner.json`, guarded fetch (`@hatch/net`, tested over a local transport). The CLI is tested on a real folder end to end.
2b. RSS and Atom in `fetch`, and the Docker image and compose service (done). Deployed on Jarvis beside the Hatch server, without touching the Jarvis assistant, once step 3 lets it reach a synced vault.
3. Runner tokens on the server and the runner as a sync device, encrypted vaults included. Integration test against a real server with an encrypted vault.
4. Webhook trigger and `changed` triggers.
5. Settings, Routines in the app: list, approve, last run, turn off, Run now through the runner. Browser suite at phone width, dark mode and by keyboard.
6. Later: email, publish, hosted runs for plain vaults, plugin-provided steps in a sandbox, and a remote MCP URL served by the runner with a read-only token.

## Not doing

- No model calls inside a routine. A routine can write a note that an agent picks up later.
- No code from the vault on any machine. A step that the fixed set can't express is a plugin in the app, or a new step in Hatch.
- No email to anyone but the owner.

## Review, round 1 (Neon, 2026-12-05)

All ten findings were taken: keys bound to hosts outside the vault and guarded fetch (1), webhook tokens out of the vault and a vault-scoped table instead of the site inbox (2), owner approval by hash so shared editors and agents can't make a routine run (3), a single-vault runner token instead of an account session, keys in 0600 files (4), `save_routine` and stricter key checks (5), runner-local state and a status file written only on change (6), publish and email moved out of the first PRs (7, 8), escaping, daily-note settings, per-routine time zone, hidden notes and changed-trigger loops (9), desktop Run now dropped and integration and browser tests added to the build order (10).
