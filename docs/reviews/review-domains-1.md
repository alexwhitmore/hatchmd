# Security review: sites on their owners' own domains (1)

Scope: `apps/server/src/domains.ts`, the `sitesHostGate`, `ownDomain` and `siteUrl` changes in `sites.ts`, `/tls/ask` in `app.ts`, the `domains` feature in `features.ts`, `deploy/Caddyfile`, `docs/deploy.md`, `packages/app/src/components/SiteDomain.tsx`.
Findings are **verified** (reproduced in a throwaway vitest run, since deleted) or **traced** (read from code).

Summary: the TXT proof is sound. A site can't serve or redirect to a domain its owner hasn't proven, tokens are per site and random, and another account can't read or change a site's domain. The problems are around the edges of that proof: who may hold a domain before proving it, how long a proof lasts, and what the old address and old emails do when things change.

## High

### 1. Any paid account can lock a domain forever without proving it (verified)
`apps/server/src/domains.ts:129-136`, `:123`, `sites.ts:362-367`

- `set` refuses a domain that any other site has stored, proven or not. An unproven claim never expires.
- While it's claimed, the gate answers 404 for every request on that domain, so the real owner can't use it on Hatch at all.
- The same happens when an account's plan lapses: its verified domain stays claimed, and nobody else can add it, including the same person from a new account.
- Scenario: a company announces it is moving `docs.acme.com` to Hatch. Someone on a paid plan adds `docs.acme.com` to their own site first. Acme's owner gets "That domain is already used by another site" and has no way out short of the operator editing the database.
- Fix: let any number of sites hold an unproven claim to the same domain. Make `domain` unique only among verified rows (a partial unique index `where verified_at is not null`). When a site proves the domain, drop every other claim on it, including an older verified one whose TXT is gone (see 2). Expire unproven claims after a week.

### 2. A proof lasts forever, and the old address keeps redirecting to the domain (verified)
`apps/server/src/domains.ts:112`, `:137-141`, `sites.ts:351-357`

- `verified_at = coalesce(verified_at, ?)` means a later check that finds no TXT never takes verification away. Verified stayed `true` after the TXT record was deleted.
- Nothing re-checks a verified domain, and the `<slug>.<sites host>` redirect doesn't look at whether the domain still points here.
- Scenario: Alex verifies `blog.alex.dev` for a link-only site, then lets `alex.dev` expire. Someone else registers it and points it at their own server. Every old link to `alex-blog.sites.example.com/?key=...` now 301s to the new owner's server with the key in the query string (verified: `301 http://blog.alex.dev/?key=abc`). The same goes for `__signin/verify?t=...` links from invite emails. The new owner collects working keys and sign-in tokens.
- Fix:
  - Re-check verified domains in the background (daily is plenty). If the TXT is missing for several checks in a row, clear `verified_at` and tell the owner.
  - Let a new proof from another site take over a domain whose own TXT is gone (ties in with 1).
  - Don't send private sites' secrets through the redirect at all (see 6).

## Medium

### 3. The TXT record alone moves the site, before the domain points here (traced)
`apps/server/src/sites.ts:323-327`, `:351-357`, `domains.ts:193-197`

- Verification only needs the TXT record. The redirect starts the moment it's seen, whether or not the CNAME or A record exists yet.
- The redirect is a 301, cached by browsers for an hour and treated as permanent by search engines.
- Scenario: an owner adds the TXT record first (the app lists it second, but many DNS panels save records one at a time). Hatch sees it on the next poll and every visitor to the site's Hatch address is sent to a domain that still points at the old host, or nowhere. Search engines drop the working address in favor of the broken one.
- Fix: keep serving on the Hatch address until the site has actually been reached over HTTPS on the new domain. For example, record `live_at` the first time the gate serves the domain with `X-Forwarded-Proto: https`, and only redirect after that. This also works behind Cloudflare, where `pointing` stays false. Consider a 302 for the first day.

### 4. Hatch sends HSTS with includeSubDomains on the owner's domain (verified)
`apps/server/src/app.ts:53`

- `secureHeaders` adds `Strict-Transport-Security: max-age=15552000; includeSubDomains` to every response, including site pages on custom domains.
- On a root domain (the app explicitly supports `someone.com` with A records) this forces every subdomain of `someone.com` to HTTPS in visitors' browsers for 180 days.
- Scenario: a small business puts its site on `shop-name.com`. Their `printer.shop-name.com` or an HTTP-only staging host stops loading in every browser that visited the site, and removing the domain from Hatch doesn't undo it for six months.
- Fix: on responses served for a custom domain, set HSTS without `includeSubDomains` (or a short max-age, or none). The owner can add their own policy through their DNS provider if they want it.

### 5. Links in emails stop working when the domain is removed or the plan lapses (traced)
`apps/server/src/sites.ts:550`, `newsletter.ts:218`, `:288`, `sites.ts:362-367`, `app.ts:72-80`

- `siteUrl` returns the custom domain while it's verified, so newsletter unsubscribe links, `List-Unsubscribe` headers, subscribe confirmations and invite sign-in links all point at the custom domain.
- After the plan lapses, the gate answers 404 for everything on that domain (the `claimed` branch runs before `serveSite`, whose exemption for `__unsubscribe` is never reached). `/tls/ask` also says no, so a new visitor may not even get a certificate.
- After the owner removes the domain, the host falls through to the API, which 404s.
- Scenario: a newsletter goes out from `blog.acme.com`. Acme's plan lapses the next week. Every unsubscribe link and one-click `List-Unsubscribe` in that issue now fails. That breaks the "leaving a mailing list always works" promise and the legal requirement to honor unsubscribes.
- Fix: put the Hatch address (`<slug>.<sites host>`) in every emailed link. GETs there already redirect to the custom domain while it's live, and POSTs (one-click unsubscribe) are served there directly. Separately, let `__unsubscribe` through on a claimed domain whose plan lapsed.

### 6. The redirect reveals private sites and their domains, and lets shared caches keep it (verified)
`apps/server/src/sites.ts:351-357`

- The redirect runs before `serveSite`, so it doesn't look at visibility. A link-only site with a domain answers `301` with its domain to anyone, where a missing slug answers `404`. Before this change both answered the same 404 on purpose ("no hint that something is here").
- The 301 is `cache-control: public, max-age=3600`. A CDN in front would store the redirect for `/?key=<secret>` under that URL. Private sites are otherwise never stored by shared caches.
- Scenario: someone guesses slugs like `acme-board` and learns that a private site exists and that it lives at `board.acme.com`.
- Fix: redirect only public sites, or redirect private ones only after the viewer has passed the key or cookie check. Use `private, max-age=3600` (or `no-store` for non-public sites) on the redirect.

### 7. Certificate requests are bounded only by how fast a site can swap domains (traced)
`apps/server/src/domains.ts:187`, `:207-217`, `app.ts:72-80`, `deploy/Caddyfile`

- Each verified domain gets a certificate on its first visit. A site can change its domain up to 30 times in 10 minutes (the same budget as DNS checks), and each new domain on a domain the attacker owns verifies at once.
- The limit is per site, not per account as the comment says, and resets on restart. An account with several sites gets several budgets.
- Caddy's ACME account is shared by every site and every Hatch address. Let's Encrypt limits new orders per account and failed validations per hostname. Old certificates also stay in `caddy-data`.
- Scenario: an attacker with a paid account and a few cheap domains scripts `PUT /api/sites/:id/domain` with `a1.evil.dev`, `a2.evil.dev`, ... and visits each one. Within hours the server's ACME account is rate limited, and real customers' new domains and new slugs can't get certificates.
- Fix: limit domain changes to a few per site per day and per account per day. In `/tls/ask`, keep a global cap on how many domains never seen before get a yes per hour. Key the limit by account.

## Low

### 8. Hosts the server doesn't know still reach the API (verified)
`apps/server/src/sites.ts:362-372`, `deploy/Caddyfile`

- The new `https://` block in Caddy sends every Host to the server. Caddy routes by the Host header, so any client can present a valid SNI and then any Host.
- The gate passes unknown hosts to the API. Verified: `blog.alex.dev.` (trailing dot) and `whatever.example.org` both reached `/api/sites` and got the API's 401. `alex-blog.sites.example.com.` reaches the API the same way, since the gate doesn't strip a trailing dot.
- A removed domain that still points here, with Caddy's cached certificate, also serves the API.
- Nothing sensitive leaks today: API cookies are host-only to the API host and the app uses bearer tokens. It does break the "sites host never answers `/api`" rule from the publish review, and makes future host-based logic easy to get wrong.
- Fix: strip a trailing dot from the Host before any matching. When a sites host is configured, answer 404 for any host that isn't the API host, a slug host or a verified domain, instead of calling `next()`.

### 9. DNS lookups have no timeout and some aren't rate limited (traced)
`apps/server/src/domains.ts:55-59`, `:188-192`, `:201-206`

- `dns.resolve*` uses Node's defaults (several tries with multi-second timeouts each). An owner can point `_hatch.<domain>` at a slow nameserver they run and hold a request open for a long time on each check. Checks are rate limited, so this is bounded, but nothing caps how long one takes.
- `GET /api/sites/:id/domain` looks up the target's addresses on every call, with no rate limit. It's always the same name, so it should be cached.
- `normalizeDomain` refuses `.local`, `.internal` and a few others, but accepts `.corp`, `.lan`, `.home.arpa` and similar private names. These go to the server's own resolver (Docker's DNS). Only two booleans come back, so this leaks very little, but there's no reason to look them up.
- Fix: use a `new dns.Resolver({ timeout: 2000, tries: 2 })` and race each check against an overall timeout. Cache the target's addresses for a few minutes. Refuse any name whose last label isn't a real public TLD (a short check against the IANA list, or the public suffix list).

### 10. Abuse reports can't name a site by its own domain (traced)
`apps/server/src/abuse.ts:179-194`

- `slugFrom` only understands `<slug>.<sites host>` and `/s/<slug>`. A reporter who only knows `https://blog.acme.com/page` gets an empty slug. Visitors to a custom domain never see the Hatch address unless they follow `__report`.
- Fix: in `slugFrom`, look the host up in the domains store (verified or not) and use that site's slug.

### 11. Sibling subdomains can shadow a site's viewer cookie (traced)
`apps/server/src/sites.ts:424-425`

- On a custom domain the `hs_*` cookie is host-only, which is right. But any other host under the owner's registrable domain can set a cookie with the same name and `Domain=.acme.com`. The token is signed, so it can't be forged, but a shadowing cookie can sign viewers out of a private site, or fix them to an attacker's own invite identity if the attacker was invited.
- This is mostly the owner's own domain to manage. Worth a line in the help text for private sites.
- Fix: use a `__Host-` prefixed cookie name when the site is served over HTTPS. Browsers refuse `__Host-` cookies set with a `Domain`.

## Notes

- `DELETE /api/sites/:id/domain` works on a taken-down site, while `PUT` refuses. After a takedown the owner can detach the domain, so the domain stops showing the 451 page. They own the domain and can point it anywhere anyway, but the takedown is less visible. Consider refusing the delete while the site is down, to match how deleting the site itself is refused.
- `SiteDomain.tsx` treats a domain as a root domain when it has exactly two labels. `acme.co.uk` is shown the CNAME instruction, and DNS providers will refuse it. Use the public suffix list, or show both options when unsure.
- Requests arriving on a custom domain while the plan has lapsed get a plain 404. An owner who looks at their site sees "Not found" with no hint why. The app explains it, but the page could say the site is paused.
- `HATCH_DNS_FILE` swaps real DNS for a JSON file in the production entry point. Anyone who can set env vars owns the server already, but a startup warning when it's set would stop it leaking into a real deploy by accident.
- `index.ts` builds the domains store even when no sites host is set. `createApp` drops it in that case, which is right, but `siteFeatures` then reports `domains: false` with no explanation in the app.

Tests don't cover:

- One site claiming a domain another site has only claimed (finding 1), or a plan lapse on the site that holds a verified domain while a second account tries to add it.
- TXT removal after verification (finding 2).
- The redirect on link and invite sites, and its cache header (finding 6).
- Trailing dots, ports and uppercase in the Host header on custom domains, and unknown hosts (finding 8).
- `__unsubscribe` and `__signin` on a custom domain, before and after a plan lapse or removal (finding 5).
- A taken-down site on its custom domain (451 there, and the old address).
- `normalizeDomain` with IDN input, which works (`bücher.de` becomes `xn--bcher-kva.de`), deserves a test so it stays that way.

## What was checked

- Proof: the token is 16 random bytes per claim, replaced whenever the domain changes, and compared exactly against `hatch-verify=<token>` at `_hatch.<domain>`. A second site can't reuse the first site's record (the existing test covers it). Names with `_` are refused, so `_hatch.` names can't be claimed as domains.
- Ownership: every owner route goes through `ctx.owned`, so another account gets 404 for read, set, check and remove. `set` runs synchronously in one handler, so two sites can't race past the uniqueness check in one process (the unique index would catch it across processes, as a 500).
- Normalization: lowercase, one trailing dot, scheme, path, query, port and userinfo are removed. IPs, bracketed IPv6, numeric last labels, single labels and `localhost`, `local`, `internal`, `test`, `invalid`, `example` are refused. IDN input becomes punycode. The API host, the sites host and everything under it (including `cname.<sites host>`), and the app origins are refused, ports ignored.
- Serving: a verified, entitled domain is served with base `/`, the site CSP and a host-only cookie. `/api/*` on a custom domain is a site path, never the API (the existing test covers it). Unproven claims answer 404, never the API. The redirect target is always `siteUrl` plus the path, so there's no open redirect, including `//evil.com` paths.
- `/tls/ask`: yes only for an existing slug under the sites host, or a verified domain whose owner's plan includes domains. Lowercased before lookup. Cheap single-row queries.
- Deletes: `site_domain.site_id` cascades on site delete with `foreign_keys = ON`. The domain stops serving and `/tls/ask` says no at once (the existing test covers it).
- Plan lapse: serving, the redirect and `/tls/ask` all stop at once, and come back on a new plan (the existing test covers it).
- Takedown: the custom domain serves the 451. The Hatch address redirects there first, which ends in the same 451.
- `npx vitest run apps/server/src/domains.test.ts` passes (5 tests).

## Resolution

Fixed in the same pull request, before it merged.

1. Fixed. Only proven domains are unique (a partial unique index on `verified_at is not null`). Anyone can claim a domain, and the claim blocks nobody. Whoever proves it with the current DNS wins it, and a site that proved it before loses it. Test: "gives a domain to whoever proves it".
2. Fixed. A failed check drops the proof. Proven domains are looked up again every day, and two misses in a row put the site back on its Hatch address. Test: "drops a domain whose records are gone".
3. Fixed. A domain is proven only when the TXT record is there and the domain points here (CNAME or matching addresses). The app says which record is still missing.
4. Fixed. Responses on an own domain carry `max-age=86400` for that host only, never `includeSubDomains`.
5. Fixed. Emailed links (sign-in, confirm, unsubscribe and `List-Unsubscribe`) use the site's Hatch address, which never changes. Page visits there still move to the domain.
6. Fixed. Only public sites redirect to their domain. Link and invite sites stay on both addresses, so the redirect says nothing about them.
7. Fixed. Checks are rate limited per account, not per site, and an account can add at most 10 new domains a day. Let's Encrypt also limits certificates per registered domain, so an attacker's subdomains count against their own domain.
8. Fixed. Caddy's catch-all marks requests with `X-Hatch-Own-Domain`, and the server answers those with a 404 unless the host is a proven domain. Trailing dots are stripped before the lookup.
9. Fixed. Lookups use a resolver with a 2.5 second timeout and 2 tries. The GET route no longer looks anything up. `.corp`, `.lan`, `.home`, `.arpa`, `.intranet`, `.private` and `.localdomain` are refused.
10. Fixed. The report form finds a site by its own domain too.
11. Fixed (2026-12-02). On its own HTTPS origin a private site's viewer cookie is `__Host-hs_<id>` (`viewerCookie` in `sites.ts`), so another subdomain can't shadow it.

Notes: DELETE is refused on a taken-down site, like PUT. The app's root-domain hint now shows for any domain still waiting, since it can't tell `acme.co.uk` from `blog.acme.com`. `HATCH_DNS_FILE` is ignored when `NODE_ENV` is `production`.
