# Newsletter review 1

Scope: security and correctness of email updates in `apps/server/src/newsletter.ts`, `mail.ts`, the newsletter parts of `sites.ts` and `app.ts`, `pageAsEmail`, the subscribe form, `NewsletterSettings` and the test. Verified means a throwaway test reproduced it. Traced means read from the code only.

## High

### H1. Test send mails any address, any content, with no limit (verified)
`sites.ts:486-489`, `auth.ts:48`
- Sign-up does not verify email. An attacker signs up as `victim@bank.example`, creates a site titled `security@paypal.com` and posts `{test: true}` to `/issues`.
- 30 calls in a row sent 30 mails from `"security@paypal.com" <hi@...>` with the attacker's subject and links.
- Test sends skip the 10 minute gap and have no rate limit.
- Fix: require a verified account email before any newsletter call. Limit test sends (for example 5 an hour per account). Reject titles that contain `@` or look like a domain as a sender name, or send as "Title via Hatch".

### H2. Subscription bombing limits are easy to walk around (verified)
`newsletter.ts:137`, `138`, `198-199`
- The IP key is the first `x-forwarded-for` value, which the client sets. Rotating it got 60 of 60 confirmation mails through.
- The email regex accepts `n1<victim@x.com>`, `n2<victim@x.com>` and so on. Each is a new key and a new row. Postmark and Resend read these as the same mailbox (traced). Plus addresses do the same.
- There is no Origin or `sec-fetch-site` check (the sign-in form at `sites.ts:389-392` has one). Any web page, or the site's own script, can post from visitors' browsers.
- There is no per-site newsletter switch on the server. Every public site accepts `__subscribe`, so the attacker does not need their own site.
- With no proxy all visitors share one `local` bucket of 20 an hour.
- Fix:
  1. Take the client IP from a configured trusted proxy hop, not the first header value.
  2. Use a strict address regex (letters, digits and `._%+-` only) and key the limit on the address across all sites.
  3. Copy the same-origin check from sign-in.
  4. Add a server-side `newsletter` flag per site and a global cap on confirmation mails per hour.

### H3. A crafted issue body crashes the server (verified)
`newsletter.ts:235`, `sites.ts:496`, `packages/publish/src/html.ts:83`
- `sanitizeHtml` recurses. 300,000 nested `<div>` (1.5 MB, under the 2 MB limit) throws `RangeError`.
- `issueEmail` runs outside the `try`, so `sendIssue` rejects. The call is `void sendIssue(...)`, so Node exits on the unhandled rejection (exit traced, rejection verified).
- The issue row stays "sending" forever.
- Fix: sanitize once in the route before `startIssue` and return 400 on failure. Add a depth limit to the walker. Add `.catch` on the background send that marks the issue done.

## Medium

### M1. Sanitizing per recipient blocks the event loop (verified)
`newsletter.ts:235`
- One `issueEmail` call on a 1.9 MB body took about 270 ms. At 5000 subscribers that is over 20 minutes of blocked server.
- Fix: build the email once and swap in the unsubscribe link per recipient. Cap issue HTML near 500 KB.

### M2. Private site titles leak through newsletter routes (verified)
`sites.ts:313-317`, `newsletter.ts:169`
- The hook runs before the visibility check. On a link-only site, `POST /__subscribe` and `/__unsubscribe?t=a.b` return pages that say "Back to Acme layoffs Q3".
- `GET /__subscribe` answers 302 where a missing site answers 404.
- Fix: for non-public sites, serve only a valid unsubscribe token. Return the plain 404 page for everything else.

### M3. Confirm happens on GET and HEAD (verified)
`newsletter.ts:184-187`
- Mail link scanners confirm for the victim. With H2 the attacker gets active subscribers to mail.
- Fix: show a "Confirm" button that posts, as unsubscribe already does.

### M4. No body limit on `__subscribe` (verified)
`app.ts:56`, `newsletter.ts:192`
- The limit only covers `/api/sites/*`. An 8 MB anonymous form post was parsed and answered 200.
- Fix: apply a 16 KB `bodyLimit` to site hosts and `/s/*` posts.

### M5. Sends are not resumable and have no pacing (traced)
`newsletter.ts:226-256`
- A restart mid-send leaves `done = 0` forever and the UI polls without end (`Publish.tsx:382-387`).
- There is no per-recipient record. Retrying needs `again`, which mails everyone a second time.
- Four workers with no retry will hit provider rate limits and 429s are lost. `fetch` has no timeout.
- Fix: store one row per recipient with a status. Resume unfinished issues at startup. Add a timeout and retry with backoff on 429 and 5xx.

### M6. Pending rows fill the subscriber cap (verified)
`newsletter.ts:78`, `92`
- The cap counts pending rows and they never expire. Junk sign-ups lock real readers out, who still see "Check your email".
- Fix: delete pending rows after `confirm_expires`. Count only active rows toward the cap, with a separate pending cap.

### M7. Subscribed or not can be told by timing (traced)
`newsletter.ts:200-213`
- The handler awaits the provider call only for addresses that are not active.
- Fix: send the confirmation without awaiting it.

## Low

- `sites.ts:488-489` (verified): a test send reports `ok` when the mailer fails. Return the error.
- `newsletter.ts:207` (verified): the site title is not stripped of CR and LF before it goes into the confirmation subject. JSON APIs should reject it, but strip it as the issue subject does.
- `newsletter.ts:172-186` (verified): confirm and unsubscribe tokens work on any site's host and show that site's title. Check `site_id` matches.
- `sites.ts:496` (traced): Reply-To is the owner's login email on every issue. Say so in the UI or make it a setting.
- `newsletter.ts:124` (traced): leaving out `path` skips the "already sent" check.
- `newsletter.ts:75` (traced): the owner list stops at 2000 while the cap is 5000.
- Providers (traced): Postmark broadcast streams add their own unsubscribe handling, and its suppressions will not sync back. There is no postal address in the footer, which CAN-SPAM expects for commercial mail.
- Tests do not cover test sends, rate limits, private sites or failed sends.

## Checked and clean

- Unsubscribe token: HMAC-SHA256 with a prefix, constant-time compare. A forged token gets 404.
- One-click: POST unsubscribes, GET only shows a button. Both List-Unsubscribe headers are set and the footer has a visible link.
- Confirm token: 24 random bytes, stored hashed, single use, 7 day expiry.
- Owner API: every route checks site ownership. Subscriber delete is scoped to the site.
- Deleting a site removes its subscribers and issues (foreign keys are on).
- Issue HTML: `javascript:`, `data:text/html`, event handlers, `style`, `svg`, `base`, `meta` and `link` are all dropped.
- Issue subject strips CR and LF. `withName` strips quotes, brackets and newlines.
- The 10 minute gap and the insert run without an await between them, so two requests cannot both pass.
- Only public sites take new subscribers or send issues.

## Resolution

Fixed:
- H1. Sending anything (tests too) needs a confirmed account email. With mail set up, new accounts get a confirmation link, and the settings page can send it again. Sends are limited to 10 an hour per account. Sender names can't contain `@`, `<`, `>` or quotes, so a site can't pose as an address.
- H2. Rate limits use the socket address, and `X-Forwarded-For` only behind `HATCH_TRUST_PROXY=1` (its last entry). Addresses must be plain `user@domain`. Posts need `Sec-Fetch-Site: same-origin`, or a matching Origin. Each inbox gets at most 5 confirmation emails a day across all sites. Each site has a server-side newsletter switch, off by default.
- H3. The sanitizer stops at 64 levels of nesting. `sendIssue` never throws, marks the issue done on failure, and the email is built once per issue.
- M1. Sanitizing happens once per issue. Each recipient only gets their unsubscribe link filled in.
- M2. Newsletter paths on a private or switched-off site answer with the same 404 as a missing site.
- M3. A confirm link shows a button. Only the button's POST confirms.
- M4. Form posts on site hosts are capped at 16 KB.
- M5. Mail calls time out after 15 seconds and retry once on 429 or 5xx. Per-recipient records and resuming a half-sent issue are still open.
- M6. Unconfirmed sign-ups expire after 7 days and stop counting toward the cap.
- M7. The confirmation email is sent without waiting, so the answer takes the same time either way.
- Low: a failed test send reports the failure, titles lose control characters before going into subjects, unsubscribe and confirm tokens only work on their own site, and Reply-To is no longer set.
