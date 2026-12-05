# Forms and roadmap review 1

Scope: forms and roadmap voting end to end. The build, the server routes and stores, the inbox pull, the Roadmap settings and the tests. "Verified" means I ran a throwaway test. "Traced" means I read the code path.

## High

**1. A field called Website or Form breaks the form** (verified)
`packages/publish/src/forms.ts:115`, `apps/server/src/forms.ts:129-131,135`
- The honeypot input is named `website` and the hidden form id is named `form`. Field names come from labels, so an owner's "Website" field gets the same name.
- A visitor who fills in Website gets "Sent" and the submission is dropped. Nothing tells the owner.
- A "Form" field with text in it gives "That form is gone". Left empty, the form id is saved as its value.
- Fix: give the two built-in inputs names a label can't produce, for example `_hp` and `_form`. Field names never start with an underscore.

**2. Votes have no ceiling and are easy to stuff** (verified)
`apps/server/src/votes.ts:13,34-37,57,81`, `apps/server/src/mail.ts:121`
- 40 addresses in one IPv6 /64 added 40 votes and 40 rows. The table has no row cap, no byte budget and no age limit.
- Rows for items that left `roadmap.json` are never deleted. 43 rows stayed after a redeploy.
- With no `Sec-Fetch-Site` header a post with `Origin: https://evil.example` is accepted (200). The form route checks Origin in this case and the vote route doesn't.
- Fix:
  - Key the limit and the per-item cap on the /64 for IPv6.
  - Cap rows per site and delete rows for unknown items on deploy.
  - Reuse the form route's Origin check.

**3. Form spam flows straight into the vault** (verified)
`apps/server/src/forms.ts:94,145`, `packages/app/src/inbox.ts:61-79`
- The only brakes are 30 an hour per full IP and 1000 waiting. 200 posts from 200 addresses in one /64 all landed.
- The app empties the queue every 10 minutes, so the 1000 cap never holds. A spammer can add thousands of notes a day, which then sync and back up.
- Fix: add a per-site hourly cap, key IPv6 by /64, refuse submissions with every field empty, and cap notes written per pull.

## Medium

**4. Voting misbehaves on shared hosting** (verified on the server, browser side traced)
`apps/server/src/votes.ts:76,81,87-91,98`, `packages/publish/src/roadmap.ts:59`
- Sandboxed pages have an opaque origin. The script's fetch sends no cookie and can't read the reply, because `__vote` sends no CORS header. The button never changes.
- Each click still counts as a new voter, up to 3. Undo removes nothing (count stayed 3).
- `Origin: null` with `Sec-Fetch-Site: cross-site` is accepted, so any web page can cast votes from its visitors.
- Fix: in shared mode send `access-control-allow-origin: *` on `__vote`, skip the cookie and count one vote per IP per item. Or turn voting off without a sites host.

**5. The per-IP cap never expires** (verified)
`apps/server/src/votes.ts:13,34-37`
- 3 votes per IP per item is for all time. An office, campus or mobile carrier behind one address gets 3 votes in total.
- The fourth voter gets a 200. The script marks the button pressed and the count doesn't move.
- Fix: count only the last day per IP, and return whether the vote counted so the script can say so.

**6. Renaming a note wipes its votes, in the vault too** (verified keys change, pull traced)
`packages/publish/src/roadmap.ts:21`, `packages/app/src/inbox.ts:82-89`
- The item key is a hash of the note path. After a rename or move the key is new, the server count is 0, and the pull writes `votes: 0` over the old number.
- Hand-set counts are overwritten the same way.
- Fix: store a stable id in the note the first time it is published, such as `roadmap-id`, and key votes on that. Don't lower `votes` when the server has no row for the key.

**7. `forms.json` publishes vault folder names** (verified)
`packages/publish/src/forms.ts:123`, `packages/publish/src/site.ts:361`
- Anyone can fetch `/forms.json` and read each form's `folder`, for example `Clients/Secret Leads`.
- Fix: leave `folder` out of the published file and have the app look it up from the form block by form id.

**8. A field named Constructor blocks the inbox** (verified)
`packages/app/src/inbox.ts:20,25`
- `s.values['constructor']` is a built-in function on a plain object. `submissionNote` throws on every pull and the submission never leaves the server.
- Fix: read values with `Object.hasOwn` and require a string.

## Low

- **Brackets in labels are read as types** (verified). `forms.ts:45-61`. "Name (first, last)" becomes a dropdown. "Budget (USD)" loses "(USD)". Options with double spaces can never be chosen. Document an escape and collapse whitespace.
- **Visitor text can still shape the note** (verified not escaped). `asText` leaves setext headings (`===`, `---`), `$math$` and `%%comments%%`, which can hide text from the owner. No tags or links get through.
- **Promoting an idea publishes the whole note** (traced). Text fields other than the title sit in the body, such as a phone number. Say so in the settings text.
- **`ROADMAP_JS` stops if `hatch-votes` is not a list** (traced). `null` in storage throws on `mine.includes`. Check `Array.isArray`.
- **Small build slips** (traced). A note's form titled Ideas replaces the built-in ideas form (`site.ts:292-294`). Non-Latin statuses all get the column id `rm--` (`roadmap.ts:43`).
- **IP hashes are kept forever** next to a timestamp (traced). Clear the `ip` column after the cap window.
- **Test gaps.** Nothing covers shared mode, reserved field names, the waiting cap, the vote pull or a rename. The e2e check accepts a count of 4 or 0.

## Checked and clean

- Only the owner can list or delete submissions and read all counts (existing test with a second account).
- Votes and forms return 404 on sites that aren't public.
- `roadmap.json` holds only keys and titles of published items (verified).
- Submission notes carry `publish: false` and stay out of a whole-vault build (verified). A field named `publish` can't override it.
- Folder traversal, hidden folders and backslashes are stripped in the build and again in the app (verified). Notes never overwrite, because of `freePath`.
- Form HTML escapes labels, options, titles and button text. Names and ids are ASCII slugs (verified with a `<b>" onx=1` label).
- `ROADMAP_JS` writes only `textContent` and attributes. Item keys are hex.
- The vote pull writes only when a count changed, and goes through the editor for the open note.
- Duplicate form ids across pages get a numbered suffix. Non-hosted builds show a notice in place of the form.

## Resolution

Fixed:
1. The form id and honeypot are now `_form` and `_hp`. A label can't produce those names, because field names never start with `_`.
2. Votes count per network (an IPv6 /64 counts as one), at most 5 per item per day, and at most 100,000 rows per site (`HATCH_MAX_VOTES`). Votes for items no longer on the roadmap are pruned. Posts from other sites are refused, with or without `Sec-Fetch-Site`.
3. Each site takes at most 300 responses a day (`HATCH_MAX_SUBMISSIONS_PER_DAY`), limits count per network, and empty responses are refused.
4. Voting is off on shared hosting (no sites domain). The script disables the button and says so.
5. The per-network cap resets every day, so a shared office isn't locked out for good.
6. A note can set an `id` property to keep its votes across renames and moves. The pull only writes counts the server has, so an item with no votes keeps its own number.
7. `forms.json` is no longer served publicly. The server still reads it.
8. Field values are read with `Object.hasOwn`, so a field named "constructor" works.

Low, fixed: choices now use `|` (`Plan (Free | Pro)`), so "Name (first, last)" stays a label. `$`, `%%` and setext heading lines are escaped in responses. The script ignores a malformed `hatch-votes` value. The e2e test checks the exact live count. `docs/forms.md` explains the syntax.

Still open: promoting an idea to the roadmap publishes its body as written. IP hashes are kept as long as the vote.
