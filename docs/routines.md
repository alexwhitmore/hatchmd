# Routines

A routine is a chore that runs on a schedule with no model in the loop: fetch a JSON answer or an RSS or Atom feed, keep the items it hasn't seen, query notes, and write lines or notes. Each one is a short YAML file in `.hatch/routines/` in the vault. Agents write them with the MCP tools `routines`, `check_routine` and `save_routine` ([mcp.md](mcp.md#routines)).

```yaml
name: Morning reading list
on:
  schedule: every day at 07:30
timezone: Europe/London
steps:
  - fetch: https://example.com/feed.xml
    as: feed
  - pick: feed.items
    new: id
    max: 5
    as: items
  - write:
      daily: true
      section: Reading
      each: items
      line: "- [{{title}}]({{url}})"
```

## Running them with the laptop closed

`hatch-runner` runs a vault's routines on a machine that stays on: a small VPS, a NAS, a Raspberry Pi. For now it runs a vault that's a folder on that machine (a plain vault, or one kept in step by git or Syncthing). Joining a synced Hatch vault as a device comes next.

Give it a `runner.json`, kept outside the vault:

```json
{
  "vault": "/srv/vault",
  "keys": {
    "github": { "env": "HATCH_KEY_GITHUB", "hosts": ["api.github.com"] }
  }
}
```

Keep `runner.json` and the runner's data outside the vault: the runner refuses to start otherwise. Then:

```sh
npm install -g @hatchmd/runner        # gives you the hatch-runner command
hatch-runner list                     # each routine, and whether it's approved
hatch-runner approve morning-reading
hatch-runner                          # checks every minute until stopped
hatch-runner once                     # one pass, for cron
```

### With Docker

`deploy/runner.compose.yml` runs the runner on its own, with no Hatch server needed. Put `runner.json` in a folder of its own (with `"vault": "/vault"`). The container runs as uid 1000, so make both that folder and the vault writable by it. Then, from the repo root:

```sh
export RUNNER_VAULT=/srv/vault RUNNER_DIR=/srv/hatch-runner
docker compose -f deploy/runner.compose.yml up -d --build
docker compose -f deploy/runner.compose.yml exec runner node /app/hatch-runner.mjs approve morning-reading
```

Pass key values as environment variables on the service, or as files mounted under `/runner`.

The runner keeps what it remembers (approvals, what each routine has seen, when it last ran) in `.hatch-runner/` beside `runner.json`, never in the vault. The vault gets one file, `.hatch/routines/status.json`, with each routine's last result, written only when that changes.

A feed reads as `{ title, items }`, and each item has `id`, `title`, `url`, `date` (ISO) and `summary` (plain text). A JSON answer is used as it is.

## What keeps it safe

- **Nothing runs until you approve it.** Approval pins the file as it is now. Any edit to it, by you, an agent, someone you share the vault with or a sync conflict, stops the routine until you approve it again.
- **Keys never go in the vault.** A step names a key (`key: github`). `runner.json` says where the key's value is (an environment variable, or a file such as a Docker secret) and the exact hosts it may go to. A routine asking to send it anywhere else fails. `save_routine` refuses files with keys, bearer headers or passwords in addresses.
- **Only the public internet.** Fetches are https only, to public addresses, capped at 1 MB and 15 seconds. A request carrying a key never follows a redirect.
- **No code from the vault runs.** Routines are steps the runner knows, nothing more.
- Routines never read or write hidden paths or notes marked `agents: false`.

The design and the reasons behind each rule are in [the plan](plans/routines.md).
