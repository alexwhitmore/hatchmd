# Data sources: any data in a note, from a plugin

Alex (2026-12-07): anyone should be able to pull in whatever data they want and build a page like Aaron Francis's Runner Dashboard (hosts on a tailnet, their CPU, memory and disk over SSH, GitHub runners and jobs, alerts, snooze) on Hatch, with less setup and less code. Today live data (`docs/plans/live-data.md`) reads public HTTPS JSON only, and only reads.

The shape follows Vite: Hatch doesn't learn Tailscale, SSH or GitHub. It gets one small hook that plugins fill, and the parts it already has (components, charts, the plugin sandbox, permissions) do the drawing.

## What people write

### A plugin adds a source

```js
// .hatch/plugins/fleet/main.js
export default {
  activate(ctx) {
    ctx.subscriptions.push(
      ctx.data.addSource({
        name: 'hosts',
        title: 'Machines on the tailnet',
        async read(params) {
          const r = await ctx.local.run('tailnet')
          return JSON.parse(r.stdout).Peer   // any JSON
        },
      }),
    )
  },
}
```

- New permission `data`, so `ctx.data` exists. `addSource({ name, title, description?, public?, read(params) })`. `name` is lowercase with dashes. The source's address is `<plugin id>/<name>`.
- `read` gets the address's query as plain strings and returns JSON (128 KB at most, 20 s at most: a source answer crosses the sandbox port on every read).
- A source is private by default: only the plugin's own components (from `ctx.site.addComponent`) may read it. `public: true` lets any component or chart in the vault read it. Charts read public sources only.
- Built-in plugins, vault plugins in the sandbox and examples all use the same call. In the sandbox, `read` runs in the plugin's main frame and the answer comes back over its port, like agent tools do today.

### A component reads it

The `data:` setting a component already has takes `source` in place of `url`:

```yaml
# .hatch/components/fleet-hosts.yaml (or from the plugin with ctx.site.addComponent)
data:
  source: fleet/hosts?tag={{tag}}
  every: 30s
  keys:
    hosts:
      type: items
      from: ''
      keys: { name: { type: text, from: HostName }, online: { type: boolean, from: Online } }
template: |
  {{#each hosts}}<span class="dot" data-online="{{online}}"></span>{{name}}{{/each}}
```

- `source` is `<plugin>/<name>` with an optional query. Holes (`{{key}}`) only in the query, filled from the block's keys and percent-encoded, exactly as `url` holes are. The plugin and source names are written literally, the way a `url`'s host is.
- `every` gains `30s` and `1m`, for sources only (default `1m`). Public addresses keep 5 minutes as their floor. Nothing is read while the window is hidden.
- `keys`, `{{@data}}`, number parts, items and the checker are unchanged: a source's answer is picked the same way an address's is (`pickData`), so the template can't tell where values came from.
- The chart block takes `source:` beside `url:` (`x`, `y`, `series`, `last` as today).

### Local data: commands and keys, on the desktop only

Sources that only call public APIs need nothing more (the `network` permission already lets a sandboxed plugin fetch). For data on the machine or behind a key there is a second permission, `local`, and the manifest says exactly what it runs:

```json
{
  "id": "fleet",
  "permissions": ["data", "local", "site"],
  "local": {
    "commands": {
      "tailnet": { "run": ["tailscale", "status", "--json"] },
      "stats": {
        "run": ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "--", "{host}", "cat /proc/loadavg /proc/meminfo; df -kP /"],
        "args": { "host": "host" }
      }
    },
    "secrets": {
      "github": { "label": "GitHub token (read access to Actions)", "hosts": ["api.github.com"] }
    }
  }
}
```

- `ctx.local.run(name, args?)` runs one of those commands and resolves to `{ code, stdout, stderr }`.
- `ctx.local.fetch(url, { secret, method, body })` sends an HTTPS request with the named key added as `Authorization: Bearer`, only to the hosts that key lists. The plugin gets the answer, never the key.
- `ctx.local.hasSecret(name)`. Keys are typed only in Settings, Plugins, under the plugin (a password field showing the hosts the key is sent to). A plugin can't open a key prompt.
- A key lists `hosts`, and may narrow `methods` and `paths` (path prefixes). A fetch outside them refuses.
- `ctx.local.available` is false on the web and phones, where every call refuses. The desktop app is what runs local sources, so keys and machine data never leave it.

How the desktop keeps that safe (the main process is the boundary, not the window):

1. **Main reads the manifest itself** from `<vault>/.hatch/plugins/<id>/manifest.json` on every run. The window only sends a plugin id, a command name and argument values. A window taken over by a bad script can only ask for commands a manifest lists, with arguments that pass their checks.
2. **Approval in main, from Settings.** Turning the plugin on in Settings shows a native dialog from main listing each command line in full (with the program's resolved path) and each key's hosts. Approval is kept in main, tied to the vault folder, the plugin id and a hash of the `local` block. Any change to the block asks again. Declined means every call refuses until the plugin is turned off and on.
3. **No shell.** `spawn` with the argument list as written, in an empty temporary folder. The program (the first item) is always literal, found on PATH and the usual install folders, never inside the vault. Interpreters (`sh`, `bash`, `node`, `python`, `osascript` and the like) and `.cmd`/`.bat` files refuse. A `{name}` placeholder fills a whole argument, never part of one, and never the program.
4. **Typed arguments.** `host` (a host name or `user@host`, letters, digits, dots, dashes, underscores, never starting with `-`), `number` (whole number), `word` (letters, digits, `._:/-`, never starting with `-`, at most 128). No spaces or shell characters in any type, so a value can't become an option locally or a second command when SSH hands the rest to the remote shell.
5. **Limits.** 20 s per run (killed after), 1 MB of output each for stdout and stderr, stdin closed, 4 runs at once per plugin, 120 a minute. PATH gets the usual install folders added (`/opt/homebrew/bin`, `/usr/local/bin`), as Claude Code's check already does, because a Mac app starts with a short PATH. Only an allowlist of the environment is passed (`HOME`, `USER`, `LANG`, `LC_*`, `TMPDIR`, `SSH_AUTH_SOCK` and the Windows equivalents), so no tokens in the person's shell reach a command.
6. **Keys** are kept with `safeStorage` in their own store, by vault, plugin, name and the key's scope (hosts, methods, paths), so changing the scope drops the key. There is no call that returns one. On Linux without a keyring (`basic_text`) keys stay in memory only. `fetch` with a key: HTTPS only, no redirects, a header allowlist, 20 s, 1 MB.
7. **No credential files.** Nothing reads `~/.ssh`, keychains or token files. SSH uses the person's own agent and config because `ssh` does; Hatch never sees the key.

## Pages bind with the same setting

- **In notes (the app):** `packages/app/src/liveData.ts` already loads `url` values. An address that starts with `source:` goes to the plugin host instead of `fetch`. Same memory, same redraw. Sources are polled only while a block that reads them is drawn: after values arrive, a timer at `every` redraws, which reads again if the block is still there. At most 60 source reads a minute across the app, each source at most once per `every`, and never two reads of one address at once.
- **Published sites:** sources run on the person's desktop, so a published page shows the template's words for before values arrive (`{{#if @data}}`), with no live mark for the worker. Publishing a live dashboard is a later step (a snapshot at publish), not this one.
- **A missing or turned-off plugin:** the block shows its fallback and a line under it: "Turn on the Fleet plugin to see this", from the app.

## Actions

```js
ctx.data.addAction({
  name: 'snooze',
  title: 'Snooze alerts for this machine',
  confirm: 'Snooze alerts for {host} for an hour?',  // optional
  async run(params) { ... },
})
```

```html
<button data-hb-action="fleet/snooze?host={{name}}">Snooze</button>
```

- A component button names an action like a source, holes in the query only. Clicking it runs the action with those params. Nothing runs without a click.
- The button's tooltip is the action's `title` from the plugin, not the note, so a note can't pass off one action as another. With `confirm`, Hatch's own dialog asks first (params filled into the text). Plugins give anything that changes a machine a `confirm`.
- On published sites and when the plugin is off the button is drawn `aria-disabled` with a tooltip saying why, and its action is dropped from the page. A `title` beside `data-hb-action` is refused by the checker.
- Hatch's Confirm also shows when the button is not in the plugin's own component, whatever the action says.
- After an action, sources the plugin owns are read again.

## Alerts (deferred)

Planned as `ctx.data.alert`. Left out after review: an alert only means something if sources are read in the background with no note open, which is its own design (budgets, a desktop-only poller), and Electron's window denies Notification permission today. The demo shows warnings in the component instead, with snooze.

## The demo: Fleet

`examples/fleet/` (a whole vault: the plugin in `.hatch/plugins/fleet/`, plus `Fleet.md`), plain JavaScript, original code, no build step. It isn't offered under Settings, Plugins as an example, because it runs commands:

- Sources: `hosts` (`tailscale status --json`, with SSH stats per host when asked: load, memory, disk, from `/proc` on Linux or `sysctl`, `vm_stat` and `df` on a Mac, and the same three run locally for the Mac Hatch runs on; only DNS names tailscale gives go to `ssh`, which runs with `BatchMode`, `StrictHostKeyChecking=yes` and no forwarding), `runners` (a repo's self-hosted runners and latest failed runs, through the `github` key), `runs` (public: runs started and failed per hour, for the chart).
- Actions: `snooze` and `unsnooze` (no confirm), `rerun` a failed run (confirm).
- Warnings in the machines list: offline, disk or CPU over 90 percent, SSH not answering. Snooze hides one for an hour.
- Components (from the plugin, `site` permission): `fleet-hosts` (a table with status dots and bars), `fleet-runners` (status list), plus the chart block reading `fleet/runs` for a jobs-per-hour chart.
- `sample=yes` on any source answers made-up data, so the example works on the web and in screenshots, labelled "Sample data" on the page.
- A `Fleet.md` note with the dashboard, and a README and AGENTS.md like the other examples.

## Docs and tests

- `docs/plugins.md` (data sources, local), `docs/components.md` (source, actions), `docs/capabilities.md` line, skill `hatch-plugin` updated, the plan here.
- Unit: source address parsing and filling, `readData` with `source`, the checker for `data-hb-action`, host registry and limits, argument checks and the command line built from a manifest (desktop, pure function), secret host checks.
- Browser: `scripts/e2e-data-sources.py` loads the Fleet vault on sample data: private and public reads, tooltips from the plugin, an action runs and the source is read again, confirm with values filled in, phone width, the plugin turned off.

## Not in this change

- An agent API for sources (Aaron's read-only JSON). Plugins with `agent` can add a tool that calls their own source. MCP can't run plugin code.
- Sources on published sites (snapshot at publish, or the server running them).
- Streaming sources (a push instead of `every`). `ctx.live` covers that for now.

## Peer review of the plan

Fable 5.2 (12 findings) and Neon (Gemini 4 Neon, 10 findings) reviewed the plan before building. All were taken; the sections above describe the result.

- Any component could read any source, including a plugin's private data: sources are private to the plugin's own components unless `public` (both).
- A key was bound to hosts only, so a plugin could send it anywhere on that host with any method: keys take `methods` and `paths`, and the scope is part of where the key is stored (Fable).
- The program could resolve to a file in the vault, an interpreter could run anything as one argument: resolved outside the vault, interpreters refused, empty working folder (both).
- The window sent the manifest: main reads it from disk and checks the id and the `local` permission (Fable).
- `askSecret` let a plugin open a key prompt any time: dropped; keys only in Settings (Neon).
- Approval on first run could be triggered by a note: approval only from turning the plugin on in Settings (Fable).
- Passing the whole environment leaked tokens to commands: allowlist (Neon).
- `10s` and endless reads in hidden windows: `30s` floor, no reads while hidden, a separate 60-a-minute budget (both).
- `siteData`, `liveRedraw`, the chart and `check.ts` assumed `url`: each handles `source` (Fable).
- Action values weren't encoded and a note's `title` could pose as the action: values encoded, `title` refused, tooltip from the plugin (both).
- 512 KB per answer across a port on every read: 128 KB (Neon).
- Fleet offered as a one-click example would ask to run commands: not offered (Fable).
- Tailscale's `Peer` is an object, not a list; GitHub needs a user agent and wants only some headers: fixed in the demo and the header allowlist (Neon).
- Alerts need a background poller to be honest: deferred (both).

## Design review of the demo

Fable reviewed screenshots (desktop and phone, light and dark). Taken: neutral meters with the warning color only at 90 percent, no row height change when a warning appears (the warning takes the address line), rows without figures say so, phone meters line up with the text and buttons get a larger tap area, "Snooze 1h" instead of "Hide 1h", runner counts that add up (busy, idle, offline), status dots on runners and failed runs, a header row for "Failed lately", focus rings. The built-in chart's notes (series colors, small axis text on phones) are for the chart, not this change.

## Review of the code

Fable 5.2 reviewed the diff: no way found to run an arbitrary program, inject arguments, leak a key or run an action without a click. 12 findings, all fixed:

- The approval dialog took any text in a command's description, so newlines could push a line below the screen edge: descriptions are one printable line, and a plugin whose approval is over 3,000 characters is refused.
- Key paths matched as plain prefixes (`/repos/acme/site` allowed `/repos/acme/site-private`), and `%2f` passed: paths match on whole parts, encoded slashes refuse.
- `ctx.data.refresh()` let go of every plugin's values, with no limit: it marks only that plugin's sources due (values stay on screen), once a second at most. Actions do the same.
- Fleet on real data could pass Hatch's 4-at-once limit and the 20 s source limit: one queue for all its `ctx.local` calls (2 at once) and a 10 s deadline for SSH reads, with the real error shown.
- A decline was remembered until restart: the next turn-on asks again.
- Interpreters were checked by the name as written: also by the real path (a link to `sh` is `sh`), with version suffixes stripped and more names listed.
- A program that left a child holding its output kept its slot forever: it runs in its own process group, which is killed, and the run ends a second after the program exits.
- A data key named `problem` read as a failure: the source reader answers `{ values }` or `{ problem }`.
- An old answer could clear a newer read's mark, and a throw left one stuck: marks carry their generation, reads catch.
- Settings now shows a key's methods and paths beside its hosts, and removing a key checks the plugin lists it.
- Fleet: snoozes are pruned, a GitHub rate limit says so, the runs chart says it counts the latest 100 runs. The plan's "allowed values" for arguments was never built and is gone from it.

Neon then reviewed the same code: 9 findings. Four were the same as Fable's and already fixed (a decline remembered, key paths, `problem` as a key name, a refresh letting go of every value). The rest, all fixed:

- A symlink found on PATH could be a folder: programs must be files, besides the interpreter check on the real path.
- Failed sources were tried again at `every` instead of after 10 s; a vault or plugin change left addresses waiting; two blocks whose source addresses start the same could drop one: each fixed. Settings reads a plugin's sources again after "Review and allow" or a key is saved or removed.
- A component with action buttons but no `data:` didn't redraw when its plugin was turned on or off: it does.
- Fleet's focus rings used `--h-focus-ring` as an outline color: they use Hatch's focus ring as a shadow, like every button.
- A command's output was decoded chunk by chunk, so a character split between two chunks broke: bytes are decoded once, against a byte cap.

Turning a plugin on when its commands aren't allowed still turns it on, on purpose: it can show sample data, and Settings says what isn't allowed with a button to review it.

## Testing in the desktop app

`node scripts/e2e-desktop-data.mjs` (after `pnpm --filter ./apps/desktop build`; under `xvfb-run -a` on Linux without a screen) opens the built Electron app with a throwaway profile and vault, answers the approval dialog from main, and checks a real command's output reaches a component, plus what refuses. `--fleet` runs `examples/fleet` against the computer's real tailnet, and `--shots <dir>` saves the dashboard for design review. It found one bug the browser suites can't: errors from main reached notes as "Error invoking remote method 'local:run': Error: ...". The desktop platform now passes main's own words.
