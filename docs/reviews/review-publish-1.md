# Security review: site publishing and hosting (1)

Scope: `packages/publish/src`, `apps/server/src/sites.ts`, `app.ts`, `Publish.tsx`.
Findings are **verified** (reproduced in a throwaway vitest run) or **traced** (read from code).

Note: deploy accepts any zip from any signed-in user, so the `html.ts` sanitizer does nothing against a hostile site owner.

## High

### 1. Invite sites can be entered by registering an invited email (verified)
`apps/server/src/auth.ts:48`, `apps/server/src/sites.ts:284-290`

- Sign-up has no email verification. Invites are matched on the email string alone.
- Scenario: owner invites `bob@corp.com`, who has no Hatch account yet. An attacker signs up as `bob@corp.com`, posts to `/s/team-notes/__signin`, gets 302 and reads the site.
- Fix: require `user.emailVerified` before issuing the viewer cookie, and turn on `requireEmailVerification`. Or replace the password form with an emailed magic link to the invited address.

### 2. All sites share one origin with each other and, by default, with the API (verified headers, traced browser behavior)
`apps/server/src/sites.ts:161`, `:216`

Uploaded `x.js` is served as `text/javascript` under `script-src 'self'; connect-src 'self'`. An attacker site at `/s/evil/` can therefore:

1. Read any other private site the viewer can open. `fetch('/s/team-notes/')` is same-origin, so the path-scoped HttpOnly `hs_*` cookie is sent. Path scoping is not a security boundary.
2. Call `/api/*` with whatever credentials the browser holds for that origin. If the web app is ever reverse-proxied onto the same origin, the bearer token in `localStorage` is readable and the account is taken over.
3. Phish on the real hostname. A copy of the sign-in form at `/s/evil/` gets password-manager autofill for the Hatch origin. CSP does not stop exfiltration by top-level navigation.

`HATCH_SITES_HOST` only fixes item 2. All sites still share one origin, and `/api/*` and `__signin` still answer on the sites host.

Fix:
- Serve each site on its own origin, `<slug>.<sites-host>`, with host-only cookies. Make a separate sites host mandatory in production.
- Refuse `/api/*` on the sites host and `/s/*` on the API host.
- Add `sandbox allow-scripts allow-popups` to `SITE_CSP` as a stopgap. It gives each response an opaque origin, which blocks items 1 and 2.
- Put the sign-in form on the API host, not the sites host.

### 3. Zip bomb and quota bypass: declared size is trusted (verified)
`apps/server/src/sites.ts:144`, `packages/import/src/zip.ts:75,84`

- `total += e.size` uses the uncompressed size from the central directory, which the uploader writes. `inflate()` has no cap.
- Verified: a 122 KB zip with two entries declaring 1 byte each stored 125,829,120 bytes, over the 100 MB limit.
- A 100 MB upload can inflate to tens of GB in memory. The 20,000 file check at `:149` runs after everything is read.
- There is no per-account byte quota, and sign-up is open.
- Fix: inflate through a counting stream that aborts at the remaining budget, count real bytes, check the file count inside the loop, and add a per-user byte quota like sync has.

### 4. `__signin` is an unthrottled password oracle for every account (verified)
`apps/server/src/sites.ts:279-289`

- `auth.api.signInEmail` called server-side skips better-auth's rate limiter. 60 wrong guesses in a row all returned 401, then the right password worked.
- The form answers for any slug, including public sites. 401 means wrong password, 403 means right password but not invited. So any public slug tests credentials for any Hatch account.
- Fix: rate limit per IP and per email, return 404 for `__signin` on non-invite sites, and return one generic error for both cases.

## Medium

### 5. Each viewer sign-in leaves a live API session behind (verified)
`apps/server/src/sites.ts:284`

- 6 successful form posts added 6 rows to `session`, each a valid 30 day token. The comment on `:283` is wrong.
- Fix: check the password with `(await auth.$context).password.verify` against the credential account row, or revoke the returned session token immediately.

### 6. `publish: false` variants are ignored and the note is published (verified)
`packages/publish/src/site.ts:68`

- Inside a published folder, these all got published with their body in `search.json`: `publish: False`, `publish: no`, `publish: off`, `publish: 0`, `Publish: false`, `publish: false # comment`, `publish:false`.
- Only `false` and `"false"` are honored.
- Fix: fail closed. If a `publish` key exists in any case and is not exactly true, exclude the note and warn.

### 7. Sanitizer lets `javascript:` URLs through with control characters (verified)
`packages/publish/src/html.ts:67`

- `<a href="&#1;javascript:alert(1)">` and `<a href="jav&#9;ascript:alert(1)">` keep their href. Browsers strip those characters before parsing the scheme.
- Hatch hosting's CSP blocks it. A downloaded zip hosted elsewhere runs it. The risk is authors publishing clipped or imported notes.
- Fix: strip `[\x00-\x20]`, then allowlist `http:`, `https:`, `mailto:`, `tel:`, relative URLs and image `data:` types. Use the same function for Markdown URLs.

### 8. Private site titles are public, and private slugs are detectable (verified)
`apps/server/src/sites.ts:273-276`, `:240`

- `GET /s/<slug>/__signin` returns the title of link and invite sites to anyone.
- A missing slug returns plain "Not found". A link site returns the "This site is private" page.
- Fix: serve `__signin` only for invite sites with a generic heading, and return the identical 404 body for missing and link-protected sites.

### 9. Viewer cookie is not `Secure` behind a TLS proxy (traced)
`apps/server/src/sites.ts:232`, `:290`

- `secure` comes from `c.req.url`, which is `http` behind a terminating proxy.
- Fix: derive it from the configured `baseURL`, as `auth.ts` does.

### 10. Slug squatting and reuse (verified)
`apps/server/src/sites.ts:37`, `:121`

- `support`, `security`, `help`, `account`, `auth`, `docs`, `official`, `sign-in` were all accepted.
- A deleted slug is free at once, so old links and bookmarks land on the new owner's content.
- Fix: widen the reserved list, hold deleted slugs for a cooling period, and require a verified email to create sites.

## Low

- **Login CSRF** (verified). `POST __signin` with `Origin: https://evil.example` succeeded. Fix: check `Origin` or `Sec-Fetch-Site`.
- **Unhandled input gives 500** (verified). A multibyte `?key=` makes `timingSafeEqual` throw (`:231`). A bad percent escape or `%0d%0a` makes `decodeURIComponent` or the redirect throw (`:221`). A non-zip body and duplicate zip names also give 500. Fix: compare SHA-256 digests of the key, catch decode errors as 404, map zip errors to 400.
- **Link key exposure** (traced). The key is in the query string, so it reaches access logs and history, and it is stored inside the cookie. The redirect strips it, and the effective `Referrer-Policy` is `no-referrer` (`secureHeaders()` overrides `:262`). Fix: scrub `key` in logs.
- **Public cache after going private** (traced, `:263`). `public, max-age=60` keeps content in shared caches for a minute after a switch to link or invite.
- **Tag `..` writes `tags/../index.html`** (verified, `site.ts:305`). The server drops it, but an unzip of the download can overwrite the home page. Skip `.` and `..` tags.
- **Folder `Docs` also publishes the root note `Docs.md`** (verified, `site.ts:70`).
- **Folder names leak in URLs** (verified, `site.ts:120`). A `publish: true` note in `Private/Deep/` is served at `private/deep/pub/`.
- **`%% comment %%` is published as text** (verified). HTML comments are stripped, Obsidian comments are not, and they also land in `search.json`.

## Checked and clean

- Escaping of frontmatter title, description, tags, code fence language and callout kind (verified).
- KaTeX runs with `trust: false`. `\href` and `\htmlData` render as error text (verified).
- Mermaid renders with `securityLevel: 'strict'` in `packages/editor/src/render.ts:185`. The SVG is passed through unsanitized, so safety rests on that setting (traced).
- `search.js` escapes title and snippet. `p.u` is unescaped in an `href`, but it only ever holds slugified paths (traced).
- Zip path traversal: files go into SQLite keyed by path, and `..` and dot segments are dropped (verified).
- Unpublished note bodies do not leak, and their names appear only where the author typed them (verified).
- The key redirect cannot leave `/s/<slug>/` (verified). Revoked invites and rotated keys take effect on the next request.

## Resolution

Fixed:

1. Invite sign-in no longer uses passwords. People enter their email and, if it was invited, get a one-time link that works for 15 minutes. Only a hash of the link is stored. This also fixes 4 (no password to guess), 5 (no API session is created) and the login CSRF note.
2. With `HATCH_SITES_HOST`, every site has its own origin (`<slug>.<sites-host>`) and host-only cookies. The sites host never reaches the API, and old `/s/` links redirect. Without a sites host, sites are served with a CSP `sandbox` (opaque origin), and link and invite sites are refused. The server refuses a sites host equal to the API host.
3. Zip entries are inflated through a counter that stops at the remaining budget, so declared sizes don't matter. The file count is checked in the loop. Each account has a byte quota across its sites (`HATCH_MAX_SITE_BYTES`, 500 MB).
4. The sign-in form asks only for an email and answers the same way for invited and uninvited addresses. It is rate limited per IP and per email, and only exists for invite sites.
6. A `publish` key in any case that isn't plainly `true` or `yes` keeps the note out.
7. URLs have control characters and spaces removed, then must be http, https, mailto, tel, relative, or an inline raster image.
8. `__signin` exists only on invite sites, with no title. Link sites without the key return the same 404 page as a missing site.
9. Cookie `Secure` comes from the configured server URL.
10. The reserved list is much longer, and a deleted address is held for its owner for 30 days.

Low:
- Login CSRF: posts need a same-origin `Origin` or `Sec-Fetch-Site`.
- Bad input: keys are compared as SHA-256 digests, bad escapes give 404, bad zips give 400, and duplicate names keep the last copy.
- The link cookie holds a hash of the key, not the key.
- Public pages are sent with `no-cache`, so a switch to private takes effect at once.
- Tags made only of dots and slashes are skipped.
- A folder no longer publishes the note of the same name next to it.
- `%% comments %%` are removed before publishing. Code is left alone.

Not changed:
- Email verification at sign-up. With email sign-in for viewers it no longer guards site access. It is still worth adding for site owners once mail is set up.
- Folder names in URLs. A `publish: true` note keeps its folder path. The settings screen shows which notes will be published.
