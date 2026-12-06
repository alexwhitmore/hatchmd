# Live data in components

Alex (2026-12-06): components on published sites and in notes should show current data, like a card with a GitHub repo's star count, or a chart. Examples, not a fixed list.

## What people write

A custom component (`.hatch/components/<name>.yaml`) gets one new field, `data`: where its numbers come from, how often to refresh them, and which values it reads out of the answer.

```yaml
title: GitHub stars
keys:
  repo:
    type: text
    required: true
    doc: owner/name, like vitejs/vite
data:
  url: https://api.github.com/repos/{{repo}}
  every: 1h
  keys:
    stars: { type: number, from: stargazers_count }
    forks: { type: number, from: forks_count }
    pushed: { type: date, from: pushed_at }
    about: { type: text, from: description }
template: |
  <a class="card" href="https://github.com/{{repo}}">
    <strong>{{repo}}</strong>
    {{#if stars}}<span>{{stars.short}} stars</span>{{else}}<span>Stars show once loaded</span>{{/if}}
  </a>
```

- `url`: `https://` only. The scheme and host are written literally (no `{{ }}` there), so a component names the one host it reads from. Holes in the path and query are filled from the block's own keys (text, number, enum) and percent-encoded. A `/` stays a `/` in the path (so `owner/name` works), `..` segments are refused.
- `every`: `5m`, `15m`, `30m`, `1h` (the default), `6h`, `12h` or `1d`.
- `keys`: like a component's keys, with `from`, a dot path into the JSON (`owner.login`, `items.0.name`, empty for the whole answer). Types: text, number, boolean, date (an ISO time becomes its day, so date parts work), link (web addresses only, never resolved as vault paths), list (of plain values), items. No image: sites' CSP allows only their own pictures (each item's keys have their own `from`, relative to the item).
- `token` (optional): the NAME of an environment variable holding a key for the host, always starting with `HATCH_DATA_` (so a vault can't name `AWS_SECRET_ACCESS_KEY`). Plugin components can't use one. The key itself never goes in the vault. Sent as `Authorization: Bearer` to the component's own host only. Used by `hatch-site build` and the Cloudflare worker. The app and Hatch's server never send one.
- Data keys are read in the template like any key. They can't share a name with the block's keys, and a block can't set them.
- Numbers get two parts, for every number key: `{{stars.grouped}}` (12,345) and `{{stars.short}}` (12.3k).
- `{{#if @data}}` is true once values have arrived (a 0 is still a value), so templates always have words for before then.

## Where values come from

1. **In notes (the app):** the editor asks a small loader for the values of the filled `url`. It fetches from the browser (desktop CSP already allows `https:`), keeps the picked values (not the whole answer) in memory for `every`, and redraws the block when they arrive. A source that refuses the browser (no CORS) leaves the fallback, with a line under the block saying values load on the published site.
2. **At build (`hatch-site build`, Publish in the app):** before pages are drawn, the builder scans published notes for blocks of components with `data`, fills each `url`, fetches them (deduplicated, 4 at a time, 5 s timeout, 512 KB cap, JSON only, no redirects to other hosts) and draws pages with the values. So the first paint has real numbers, with no script and nothing moving.
3. **Kept current on Cloudflare Pages:** each live block is drawn between `<!--hb-live MARK-->` and `<!--/hb-live-->`. The mark (base64 JSON, so nothing in it ends the comment) carries what drawing it again needs: the component, the block's values, its id prefix, the links it resolved on that page, and when its values were read. Blocks that show a picture from the vault get no mark (fingerprinted names and sizes can't be redone in the worker), so they keep their build values. `hatch-site build` writes a `_worker.js` (combined with the view-count worker when both are on) holding the live components' files. As an HTML page goes out, the worker reads values for each address from an in-isolate map backed by the Cache API, keyed by address, picked keys and token name; if they're older than `every` and newer than the build's, it redraws the block with the same `drawCustom` code (bundled from `liveWorker.ts` into `liveScript.ts`, kept fresh by a test) and swaps it in. Stale values go out at once and newer ones are read in the background (`waitUntil`); with none at all a page waits at most 1.5 s. A failed source isn't asked again for a minute and the page stays as built. At most 10 addresses per page. Pages get `cache-control: public, no-cache`, like view counts.
4. **Hatch's hosted sites:** a follow-up. The server reads the same manifest (`_live.json`, not served) and redraws with `@hatch/blocks` directly. It needs an SSRF-safe fetch (https only, public addresses only after DNS lookup, no redirects), a cap on sources per site, and per-plan limits. Until then, hosted sites show the values from publish time.

## Safety and speed

- Nothing runs on the page: values go through the same escaping and URL checks as block values.
- No `connect-src` change: browsers never fetch sources on published sites.
- No keys in the vault: `token` names an environment variable.
- Limits: 512 KB per answer, 5 s, at most 20 sources per site build, values capped like block values (text 500 characters, items at the template's item limit).

## Not in this change

- Charts reading `data` (the chart block gets `url`, `every` and paths for labels and series), next, on the same loader and worker.
- Hosted server refresh (above).

## Peer review

Plan reviewed by a Fable 5.2 subagent (2026-12-06). Findings and what happened:

- High: `token` could name any environment variable. Fixed: `HATCH_DATA_` prefix only, never for plugin components, no redirects when a key is sent.
- High: a worker redraw wouldn't match the build (global ids, per-page links, fingerprinted pictures). Fixed: each block's mark carries its id and resolved links, and blocks with vault pictures aren't marked.
- High: fetched links and pictures must never resolve as vault paths. Fixed: data values skip `ctx.link`/`ctx.asset`, and there's no image type.
- High: opening a note makes requests. Kept, as the point of the feature, but the loader is a host option (the editor package reads nothing without it), with no cookies, no referrer, public hosts only, and reads only once an address stops changing, at most 10 a minute.
- Medium: editor redraw, render cache keys, stale Cache API entries after a deploy, Workers limits (User-Agent, subrequests, `max-age`), bundle size (60 KB, fine), CORS in the app's Publish, keys in query strings, remote images and CSP. All handled as described above.
- Low: `@data` instead of a falsy 0, number parts in the checker, URL fill re-checked with `new URL`, nested live blocks in tabs and previews found at build.
- Simpler option (scheduled rebuilds, no worker): not taken, since Hatch's static sites have no scheduler to run them. The worker is optional: other hosts get build-time values.
