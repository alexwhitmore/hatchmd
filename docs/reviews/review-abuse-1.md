# Security review: abuse reports, takedowns and site headers (1)

Scope: commit `ee4ba6d` (plus the styling follow-up `09be2aa`). `apps/server/src/abuse.ts`, `admin.ts`, the `hardenSite` and takedown parts of `sites.ts`, the `secureHeaders` change in `app.ts`, migration 3 in `db.ts`, and the deploy files that run them.
Findings are **verified** (reproduced in a throwaway script against `createApp`) or **traced** (read from code). Line numbers are for the current `HEAD`.

## High

### 1. Deleting and recreating a site undoes its takedown (verified)
`apps/server/src/sites.ts:595`, `:155`, `:177`, `apps/server/src/db.ts:207`

- A taken-down site can still be deleted by its owner. Delete retires the slug, but only for other people. The same owner can create it again at once (`held.user_id !== userId` lets them through).
- The new row has no takedown columns, so the owner deploys the same content and it is live again.
- Verified: takedown gave 451, then `DELETE /api/sites/:id`, `POST /api/sites` with the same slug and a deploy gave 200 at the same address.
- `abuse_report.site_id` is `on delete cascade`, so the delete also wipes every report about the site. The admin loses the evidence and the review links stop working.
- Fix: refuse delete (and account delete, or at least keep the takedown) while a site is down. Or keep the takedown on the slug, for example in `site_retired`, and refuse to create a slug that was taken down. Keep reports when a site goes away (store the slug and owner on the report, drop the cascade).

### 2. A taken-down site can still mail its subscribers (verified for test sends, traced for real sends)
`apps/server/src/sites.ts:630-662`

- `POST /api/sites/:id/issues` never looks at `s.takenDown`. A phishing or scam site that was taken down keeps its subscriber list and can send them any HTML from the server's own mail domain, up to 10 times an hour.
- Verified: after a takedown, a test issue was sent (`[Test] Hi` in the outbox). The real send path has the same checks plus `visibility === 'public'`, which a taken-down site still is.
- This hurts the server's mail reputation, which every other site and account depends on.
- Fix: refuse issues, test sends included, while the site is down. Hide the send button in the app for a site that's down.

## Medium

### 3. Subscribers can't unsubscribe from a site that's down (traced)
`apps/server/src/sites.ts:417`, `:439`

- The takedown check runs before the newsletter routes, so `__unsubscribe` links and the one-click `List-Unsubscribe` POST in every mail already sent answer 451.
- Together with finding 2 this means people keep getting mail they can't stop. Even without it, a working unsubscribe is a legal requirement for bulk mail, and mail providers count failed one-click unsubscribes against the sender.
- Fix: let `__unsubscribe` (GET and POST) through on a site that's down, before the 451.

### 4. Reports can be silenced (verified for the cap, traced for the mail budget)
`apps/server/src/abuse.ts:55`, `:96`, `:173`, `:264`

- Each site keeps at most 50 open reports. Past that, new reports are dropped without a trace and the reporter still sees "Thanks for telling us". No mail goes out.
- Verified: with 50 open reports on a site, a new phishing report returned 200, stored nothing and sent no mail.
- The owner of a bad site can fill its own queue first. At 5 reports an hour per IP (per /64 for IPv6), that takes 10 addresses for an hour, which is cheap with IPv6.
- The admin mail budget is 30 an hour for the whole server (`limits.mail('all')`). Six addresses sending 5 reports each about any site use it up, and every real report in that hour is stored but never mailed. Repeat each hour and the admin never hears about anything.
- Fix: never drop a report silently. Store it (or at least count it) past the cap. Budget mail per site, and when the global budget runs out send one digest later instead of nothing. Always mail the first report about a site.

### 5. Abuse handling doesn't work in the Docker deploy (traced)
`deploy/docker-compose.yml:11-18`, `deploy/Dockerfile:14-27`, `apps/server/src/abuse.ts:240`

- `docker-compose.yml` passes a fixed list of env vars to the server, and `HATCH_ABUSE_EMAIL` isn't one of them. Reports are stored and never mailed.
- The server image holds only `server.mjs` and `better-sqlite3`. There's no pnpm workspace, `tsx` or `src/admin.ts`, so `pnpm --filter @hatch/server admin` (the documented fallback, and what the "Link expired" page tells the admin to use) can't run.
- On the documented deploy, nobody is told about reports and the only way to take a site down is raw SQL.
- Fix: add `HATCH_ABUSE_EMAIL` to the compose file and `.env.example`. Bundle `admin.ts` to `dist/admin.mjs` like the server, copy it into the image, and document `docker compose exec server node admin.mjs reports`.

## Low

### 6. `__report` and `/report` show that a link-only site exists (verified)
`apps/server/src/sites.ts:416`, `apps/server/src/abuse.ts:260-262`

- `<slug>.<sites-host>/__report` redirects (302) for any existing site, including link-only ones, before the key check. A missing site gives 404. Review publish 1 (finding 8) made link sites answer exactly like missing ones, and this undoes that.
- `POST /report` says "There's no site at that address" only for missing slugs, and that check runs before the rate limit, so it's an unlimited lookup.
- Impact is small: `/tls/ask` and certificate transparency logs already show which slugs exist on a sites host.
- Fix: redirect `__report` for any slug, known or not, or only after the visibility check. Rate limit before the lookup.

### 7. Hashed files stay in shared caches for a day after a takedown (traced)
`apps/server/src/sites.ts:516`

- Files named by their content hash get `s-maxage=86400`. That includes `js`, `pdf`, `mp4` and images, so a CDN keeps serving a taken-down site's scripts and downloads for up to a day. Browsers that already fetched them keep them for a year.
- HTML is `public, no-cache`, so pages themselves turn into 451 at once.
- Fix: document a CDN purge in the takedown steps, or call the CDN's purge API on takedown. A shorter `s-maxage` also works.

### 8. Review links are 14-day bearer tokens for every action (traced)
`apps/server/src/abuse.ts:148-161`, `:288-306`

- The token is bound to the report id only. It isn't single use, isn't tied to an action, and keeps working after the report is dismissed or actioned. Any old link can bring a site back.
- Ways it can leak: click tracking at Resend or Postmark (links are rewritten through and logged by the provider), forwarding, a shared abuse inbox or ticket system, a CDN that logs full URLs.
- Fix: turn off click tracking for this mail (or send it with a header that disables it). Make restore need a fresh link or the CLI. Consider a shorter lifetime.

### 9. Owner-controlled site title in mail subjects (traced)
`apps/server/src/abuse.ts:132`, `:269`, `apps/server/src/sites.ts:158`, `:168`

- Titles are only cut to 120 characters. Line breaks and control characters stay, and they go into `Report: <title> (...)` and `<title> was taken down`.
- The JSON mail APIs won't let this inject headers, but a provider may reject the subject, which drops the report mail (another way to do finding 4). The owner also picks text in the admin's inbox, like "Report: duplicate, already handled".
- Fix: strip control characters from titles on save, and put the slug, not the title, in the admin subject.

### 10. The admin CLI prints reporter text raw (traced)
`apps/server/src/admin.ts:25`, `apps/server/src/abuse.ts:252`

- Reports have C0 controls and DEL removed, but not C1 controls (U+0080 to U+009F) or bidi overrides. Some terminals read U+009B as an escape sequence start, and bidi characters can make a report read differently in the terminal.
- Fix: strip all `\p{Cc}` and bidi controls when printing.

## Gaps worth a follow-up (not bugs)

- No account-level action. The owner of a taken-down site can make a new slug and publish the same thing. Consider flagging the account, blocking new sites from it, or showing its other sites on the review page.
- After a takedown, the review page says the owner "has no confirmed email" even when the mail just failed to send (`abuse.ts:297-298`). It should say which one happened.
- Resolved reports and reporter emails are kept forever. Prune them after some months.
- The Permissions-Policy leaves out `accelerometer`, `gyroscope`, `magnetometer`, `ambient-light-sensor`, `publickey-credentials-create`, `screen-wake-lock`, `xr-spatial-tracking`, `local-fonts` and `window-management`. Sensors are on by default for the page itself and help fingerprinting.
- The honeypot field can be filled by browser autofill or password managers, which drops the report silently. `aria-hidden` on a label that holds an input is also flagged by accessibility checkers.
- Tests don't cover delete and recreate, newsletter sends or unsubscribe on a site that's down, the 50 report cap, or link-site `__report`.

## What was checked

- Review tokens: HMAC-SHA256 with a domain prefix (`abuse-review:`), constant-time compare, expiry enforced, bound to the report id. No other use of the auth secret signs a string an attacker can make start with that prefix (site cookies, votes and unsubscribe tokens all use a UUID or `unsub:` prefix).
- CSRF: both POST routes check `Sec-Fetch-Site` first and refuse `Origin: null`. Admin actions also need the token in the body. Cross-site posts are refused (verified in the existing test).
- Token in the URL: `Referrer-Policy: no-referrer` still applies to the review page (`overwrite: false` only keeps headers a handler set). The site link has `rel="noreferrer"`. GET is read-only, so mail link scanners can't act. Responses are `no-store` and `noindex`. Caddy has no access log by default.
- HTML escaping in the report form (including values put back after an error), the review page, the admin mail and the owner mail. `r.id` in the form action is a UUID from the database, reached only after the token check.
- Mail abuse: the reporter's email is never mailed. Owner mail goes only to a confirmed address. Admin mail goes only to `HATCH_ABUSE_EMAIL`, at most 30 an hour.
- Takedown coverage: every path on the sites host and in `/s/` mode, the site's own 404 page, assets, HEAD, 304 revalidation, `?key=` links, `__form`, `__apply`, `__votes`, `__subscribe` and `__signin`. The 451 is `no-store`. Deploys are refused. The old `/s/` redirect on the API host leads to the 451.
- Headers: no handler sets any header that `secureHeaders` sets, other than `hardenSite`'s `X-Frame-Options: DENY`, so `overwrite: false` lets nothing weaker through. HSTS, CORP, COOP and Referrer-Policy are unchanged for the API and sites. The Permissions-Policy names are valid. `hardenSite` also covers redirects, the bare sites host, unknown slugs and 413s.
- Storage: report bodies are capped at 32 KB, details at 5000 characters, 50 open reports per site, 5 reports an hour per IP.
- `npx vitest run src/abuse.test.ts` passes (6 tests).

## Resolution

Fixed:

1. An owner can't delete a site that's down (403), so its address and reports stay until it's restored. Deleting the whole account still removes it, see the open items.
2. A site that's down can't send email updates, test sends included.
3. `__unsubscribe` still works on a site that's down.
4. The per-site cap is 200 open reports. Report mail is limited per site (3 an hour) and overall (100 an hour), so one site's reports can't use up the budget.
5. `docker-compose.yml` and `.env.example` pass `HATCH_ABUSE_EMAIL`. The build makes `dist/admin.mjs` and the image ships it (`node admin.mjs ...`). `docs/deploy.md` says how.
6. `__report` answers 404 for sites that aren't public. `/report` rate limits before it looks the site up.
9. Site titles and report text are made one line, without control or direction characters, in mail subjects and the CLI (`oneLine`).
10. Same as 9 for the CLI.
- The review page no longer claims the owner has no confirmed email when the send just failed.

Still open:

7. Hashed assets can stay in a CDN for up to a day after a takedown. Purge the CDN when one is added.
8. Review links are bearer tokens for 14 days and every action. Fine for one admin. Make them single use, or add an admin sign-in, before more people handle reports.
- An owner can delete their account and sign up again. Account-level suspension is a follow-up.
- Resolved reports are kept with no expiry.
