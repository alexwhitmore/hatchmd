# Review: paid plans and Stripe billing

What was reviewed: the uncommitted change that adds plans and Stripe billing. That is `apps/server/src/billing.ts`, `stripe.ts`, `plans.ts`, `billing.test.ts`, the plan checks added to `app.ts`, `auth.ts`, `db.ts`, `features.ts`, `index.ts`, `live.ts`, `newsletter.ts`, `sites.ts` and `sync.ts`, the client changes in `packages/account/src/index.ts`, `packages/app/src/store.ts` and `Settings.tsx`, and `scripts/e2e-billing.py`. `npx vitest run src/billing.test.ts` passes (9 tests) and `pnpm typecheck` is clean.

Checked and found sound:

- Webhook signatures are checked with HMAC over the raw body, a constant time compare and a 5 minute window. Bad JSON or headers answer 400 inside the same try.
- The webhook never trusts the event body. It reads the subscription fresh from Stripe and matches it to an account only by the customer id we created, so nobody can grant themselves a plan or move one between accounts.
- Replays are harmless: event ids are remembered, and a replay only re-reads current state anyway.
- Return URLs only go to `http(s)` origins in `HATCH_ORIGINS`, with a fallback to `/billing/done`. Bodies are capped (4 KB, 512 KB for the webhook) and checkout and portal are rate limited per account.
- Unsubscribe links keep working after a downgrade (`sites.ts:395` exempts `__unsubscribe`).
- Without `STRIPE_SECRET_KEY` everything is allowed and `/api/me` is unchanged, apart from the small points in finding 8.

## Findings

1. **High. Two checkouts make two subscriptions, and the untracked one keeps charging after the account is deleted.**
   `apps/server/src/billing.ts:193` (checkout guard), `billing.ts:137-146` (`apply`), `billing.ts:154-157` (`beforeDelete`).
   The only guard against a second subscription is `isPaid(uid)` at the moment the checkout link is made. Stripe checkout sessions stay open for 24 hours. Scenario: a free user clicks "Choose Pro", the Stripe page opens, they go back and click "Choose Careers", then pay on both pages (or pay in two tabs). Both sessions complete and Stripe now bills two subscriptions on one customer. `apply` lets whichever paid subscription sent the latest event take over and only logs a warning. Only that one id is stored. So:
   - the person pays twice every month,
   - the plan flips between Pro and Careers on each renewal event of either subscription,
   - deleting the account cancels only the stored subscription. The other one keeps charging a card for an account that no longer exists.
   The same gap opens when the first payment is `incomplete` (3D Secure pending), because `isPaid` is false then.
   Fix: in `beforeDelete`, delete the Stripe customer (`DELETE /v1/customers/:id` cancels every subscription it has), or list `GET /v1/subscriptions?customer=...&status=all` and cancel each one that isn't ended. When `apply` sees a second paid subscription take over, cancel the older one (or the newcomer, with a refund), instead of only warning. Also expire the account's earlier open checkout session before making a new one (`POST /v1/checkout/sessions/:id/expire`), or turn on Stripe's "limit customers to one subscription".

2. **High. Billing turns on without a webhook secret, so people pay, get nothing, and keep paying after deleting their account.**
   `apps/server/src/stripe.ts:296-299`, `stripe.ts:283`, `apps/server/src/billing.ts:215-218`.
   With `STRIPE_SECRET_KEY` set and `STRIPE_WEBHOOK_SECRET` missing, the server only warns. Checkout still works and Stripe charges the card. Every webhook then fails `verify` and answers 400, so `account_plan` never gets a plan, status or `subscription_id`. The person stays on Free after paying. Since `subscription_id` is never stored, `beforeDelete` cancels nothing and the subscription outlives the account. A webhook endpoint that is misconfigured (wrong URL, events not selected) has the same effect, and nothing ever reconciles.
   Fix: refuse to start (throw in `stripeFromEnv`) when the key is set without the webhook secret. Make `beforeDelete` ask Stripe for the customer's subscriptions (or delete the customer, see 1) instead of trusting the local row. Optionally, when the person returns from checkout, read the customer's subscriptions once so a lost webhook doesn't leave them on Free. Document which events the endpoint needs (`checkout.session.completed`, `customer.subscription.*`) next to the env vars in `stripe.ts`.

3. **Medium. Deleting an account leaves subscriptions alive unless their stored status is active, trialing or past_due.**
   `apps/server/src/billing.ts:156`.
   `beforeDelete` cancels only when `PAID.has(r.status)`. A subscription in `unpaid`, `incomplete` or `paused` is left as it is. Scenario: the card fails for long enough that the subscription goes `unpaid`. The person deletes their account. Stripe keeps the subscription, keeps creating invoices and keeps emailing them about it, and if they later update the card in an old portal session or Stripe retries, they are charged for a deleted account. A stale local status (a missed webhook) has the same result.
   Fix: cancel any subscription that isn't `canceled` or `incomplete_expired`, read fresh from Stripe. Deleting the customer (finding 1) covers this too.

4. **Medium. After a price change in plans.ts, a subscriber who switched plan in the portal can get the wrong plan.**
   `apps/server/src/stripe.ts:177` with `stripe.ts:211`.
   The plan comes from the price's `lookup_key`, and falls back to `subscription.metadata.plan`. That metadata is written once at checkout and never updated when the person switches plan in the portal. When the operator changes a price in plans.ts, `ensurePrice` makes a new price with `transfer_lookup_key: true`, so the old price loses its lookup key and every existing subscriber on it hits the fallback. Scenario: someone checks out Careers ($29), switches to Pro ($6) in the portal, so metadata still says `careers`. Later the Pro price changes. On their next renewal webhook their Pro price has no lookup key, the fallback reads `careers`, and they get Careers for $6. The reverse (paying for Careers, getting Pro) also happens.
   Fix: read the plan from `item.price.metadata.hatch_plan`, which `ensurePrice` sets on every price it makes and which doesn't move with the lookup key. Keep the subscription metadata only as a last resort, or drop it.

5. **Medium. On the phone app, choosing a plan navigates the app's own web view to Stripe, with no way back.**
   `packages/app/src/store.ts:1286-1294`, `packages/platform/src/mobile.ts:115` (the mobile platform has no `openExternal`).
   `openBilling` treats any platform that isn't `web` as external, but uses `this.platform.openExternal?.bind(...)`, which is undefined on mobile. So `external` is undefined, `returnTo` becomes the `capacitor://` address (refused by the server, so it falls back to `/billing/done`), and `location.assign(url)` loads Stripe inside the Capacitor web view. After paying, the app lands on the server page that says "close this tab and go back to Hatch", and the app itself is gone until it's killed and reopened. Selling digital plans inside an iOS app this way also runs against App Store payment rules.
   Fix: only call `location.assign` when `platform.kind === 'web'`. On mobile, open the page with the system browser (Capacitor Browser or App plugin) or hide the buy buttons there and show where to manage the plan instead.

6. **Low. The free plan's forms limit (50 a day) is never enforced.**
   `apps/server/src/plans.ts:45`, `apps/server/src/forms.ts:82`.
   `forms.ts` still uses a server wide `rateLimit(limit(FEATURES.forms.limits.perDay))` (300). Nothing reads `plans.limit(owner, 'forms', 'perDay')`, so free sites take 300 responses a day like paid ones. The plan table promises a limit that doesn't exist.
   Fix: look up the site owner's plan limit in the forms visit handler, or remove the limit from `PLANS.free` until it's wired.

7. **Low. Live editing keeps working after a downgrade until the socket drops.**
   `apps/server/src/live.ts:366`.
   The plan is checked only when a ticket is issued. A socket opened while on Pro stays in its room after the subscription ends, for as long as the app stays connected (days, on a desktop left open).
   Fix: check `plans.has(userId, 'live')` again when a ticket is redeemed, and close the account's live sockets when `apply` moves it off a plan with live (or recheck on a timer).

8. **Low. Servers without billing see small changes.**
   `apps/server/src/sites.ts:292`, `sites.ts:296`, `apps/server/src/sync.ts:392-396`, `sync.ts:422`.
   - With `HATCH_MAX_SITES=1` or `HATCH_MAX_VAULTS=1`, the error now says "Your plan has one site..." or "Your plan syncs one vault..." on a server that has no plans.
   - `ownerMaxBytes` is now `min(opts.maxBytes, catalog limit)`. Before, `opts.maxBytes` replaced the catalog limit, so a `SitesOptions.maxBytes` above `HATCH_MAX_SITE_BYTES` (or 500 MB) is now silently capped. The same goes for `createSyncStore` limits above the catalog values and for `createSitesStore` limits above `HATCH_MAX_SITES`.
   Fix: use the plan wording only when `plans.enforced`, and apply the plan cap only when enforced, so non-billing servers keep their own limits as given.

9. **Low. Stripe API version isn't pinned.**
   `apps/server/src/stripe.ts:190-194`.
   Requests send no `Stripe-Version` header, so they follow the account's default version. The code already has to guess where `current_period_end` lives. An account upgrade in the dashboard can change field shapes (period fields, `cancel_at`, portal configuration params) under a running server with no code change.
   Fix: send a fixed `Stripe-Version` header that the code is written and tested against.

10. **Low. The Stripe customer outlives the account.**
    `apps/server/src/billing.ts:154-157`.
    Deleting an account removes the `account_plan` row (cascade) but leaves the Stripe customer with the person's email, name and `metadata.user_id`. Hatch promises that deleting an account removes what's stored with it.
    Fix: delete the customer in `beforeDelete`. This also fixes findings 1 and 3.

## Resolution

1. Fixed. A new checkout expires the customer's other open checkout pages first. A second paid subscription while one is already running is cancelled at once by the webhook, and the server logs it so the first payment can be refunded by hand. Deleting an account deletes the Stripe customer, which ends every subscription it has.
2. Fixed. The server refuses to start with `STRIPE_SECRET_KEY` but no `STRIPE_WEBHOOK_SECRET`. Account deletion no longer depends on what the database knows (see 1).
3. Fixed by 1: deleting the customer ends subscriptions in any status.
4. Fixed. The plan comes from the price's own `hatch_plan` metadata, which stays after a newer price takes the lookup key. The subscription's metadata is no longer read.
5. Fixed. The phone apps show the plan but don't sell one. They say to change it on the web or on a computer.
6. Fixed by removing the free plan's forms limit. Forms count per site per day on the server's limit for now.
7. Open, on purpose. A live session that started on a paid plan runs until its socket closes. New sessions check the plan.
8. Fixed. Without billing, every limit is the server's own, including limits passed in above the defaults. The messages no longer say "your plan".
9. Fixed. Requests send `Stripe-Version: 2025-03-31.basil`. Checked against the test account: checkout, the portal, subscriptions, cancelling and deleting a customer.
10. Fixed by 1.
