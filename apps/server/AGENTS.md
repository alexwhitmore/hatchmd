# @hatch/server

Accounts, sync, live editing and hosted sites: Hono, Better Auth and SQLite.

## Recipe: a public form on a published site

`pnpm make feature` makes an account feature. Something visitors send from a site (a vote, a signup, a suggestion) is a site module instead, answered from its `visit` hook. `votes.ts` (`__vote`) and `forms.ts` (`__form`) are the models to copy.

1. List the path in the feature's `sitePaths` in `features.ts` (`features.test.ts` checks each path has one owner).
2. Answer only where it belongs: a public site of the right kind (return `null` otherwise, which is a 404).
3. Refuse posts from other sites: check `Sec-Fetch-Site` first, then `Origin` (see `handleVotes`).
4. Rate limit per visitor with `rateLimit(name, n, ms)` and `clientIp(c)`, sized for one honest person (a handful an hour), under a name of its own (it keys the limit's counts in the database).
5. Cap every field (`.slice(0, MAX)` or a 400) and the rows a site keeps (a `limits` entry in `FEATURES`, read with `limit()`).
6. New tables: a migration in the feature's `migrations` with the next free id, ending in `strict`.
7. Answer JSON when the request asks for it (`Accept: application/json`), otherwise redirect back to the page, so the plain form works without the script.
8. The owner reads what arrived through a route in `packages/api/src/routes.ts` under `/api/sites/:id/...`, then `pnpm api:openapi`.
