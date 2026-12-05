# Careers kit plan

The Careers kit turns the careers site into a small hiring tool for a team. Roadmap scope: shared vaults (teams), hiring stages, candidate email, and resume retention rules. Mail stays behind config (`HATCH_MAIL=log` in development, nothing paid set up).

Principle that stays: hiring data lives in the vault. The server is a mailbox plus what must be online while devices are off.

## PR 1: Shared vaults

Server (`sync.ts`, new migration 7, new feature `sharing` in `features.ts`):
- `vault_member (vault_id, user_id, role, added_at)`, primary key (vault_id, user_id), both foreign keys cascade. Role is `editor` only for now (everyone you share with can edit). The owner stays in `sync_vault.user_id`.
- `vault_invite (id, vault_id, email, invited_by, created_at, expires_at)`. Invites last 14 days. They have no token and aren't emailed: the invitee sees them in the app once their address is confirmed.
- `sync.access(userId, vaultId)` returns `owner | editor | null`. Every `/api/sync/vaults/:vault/*` route and live's `canUse` use it instead of `owns`. Rename and delete stay owner-only. A member can leave.
- Writes by members count toward the owner's storage and file limits (already the case, limits read from the vault's owner).
- Feature `sharing`: entitlement `share`, limits `seats` (people you share your vaults with, counted once across all your vaults, default 50, `HATCH_MAX_SEATS`) and `invites` (per account per day, 20). Careers plan gets `share` with 3 seats. Free and Pro don't.
- Routes:
  - `GET /api/sync/vaults` adds shared vaults with `role` and `owner` (name and email of the owner), and `members` (how many people) on your own.
  - `GET /api/sync/vaults/:vault/people` (owner and members): people and pending invites.
  - `POST /api/sync/vaults/:vault/invites {email}` (owner only, plan check, seat check counting pending invites, rate limited).
  - `DELETE /api/sync/vaults/:vault/invites/:id`, `DELETE /api/sync/vaults/:vault/people/:user` (owner removes anyone, a member removes themselves).
  - `GET /api/sync/invites` returns `{invites, confirmed}` for the signed-in account's email. `POST /api/sync/invites/:id/accept`, `POST /api/sync/invites/:id/decline`. Accepting needs the account email to match the invite, the owner's plan to still have sharing and, when the server sends mail, a confirmed address.
- Deleting a vault drops its members and invites (cascade). Deleting an account drops its memberships (cascade) and its owned vaults as today.
- Live: tickets carry the account's name as well as the device, so peers from other accounts show as "Name (device)". Rooms follow the vault owner's plan, and people who lose access are sent out at once (on revoke) or within 20 seconds (plan changes).
- Encrypted vaults: the server never has the key, so the owner tells people the passphrase another way. The invite and the People list say so.

App:
- Settings, Sync: when a vault is linked and you own it, a People section lists members and pending invites, with Invite (email field) and Remove. A member sees the people and Leave.
- The remote vault list shows shared vaults with "Shared by Name".
- Pending invites show under Account and sync whether or not a vault is linked, with Accept and Decline. An unconfirmed account is asked to confirm, with a link to resend. Choosing a shared vault for a local vault asks first, since its notes go to everyone in it.
- After you're removed or you leave, sync and live editing stop with a clear message and the local copy stays on the device.

Tests: unit tests in `sharing.test.ts` (access for non-members, member writes counted to owner, seats, invite email mismatch, unconfirmed email, expiry, invite reuse, removal ends access, account deletion, a Free member's live ticket) and `live.test.ts` (recheck). Browser suite `scripts/e2e-sharing.py`: two accounts, invite, accept, edit, see the edit, remove.

## PR 2: Hiring team and candidate email

Server (`careers.ts`, migration 8):
- `site.vault_id` (nullable). The owner links a careers site to a synced vault they own (`PATCH /api/sites/:id/vault`). Members of that vault are the site's hiring team.
- Careers owner routes (`applications`, `resume`, delete) accept the owner or a team member, so any teammate's app can bring applications in. Each pull already dedupes by application id.
- `career_contact (site_id, email_hmac, application_id, created_at, expires_at)`. When an application is deleted from the inbox (pulled), a contact row is kept: HMAC-SHA256 of the lowercased email with the server secret and site id. The server keeps no plain address after the pull.
- `POST /api/sites/:id/candidates/email {to, subject, text}`: owner or team member, plan check (`publish.careers`), `to` must match a contact row for this site that hasn't expired, subject is one line (200 chars), text is plain (10,000 chars), no HTML. Rate limits: 30 per account per hour, 200 per site per day, 5 per candidate per day. Sent from the server address with the site title as the name, Reply-To the sender's confirmed account email. Mail not set up answers 503 with "Email isn't set up on this server".
- Server mail stays stubbed: `HATCH_MAIL=log` (and `HATCH_MAIL_OUTBOX`) in development and tests.

App:
- Candidate notes and the board: "Email candidate" opens a dialog with templates (Received, Invite to interview, Not moving forward, Offer, or blank). Templates are notes in `Candidates/Templates/` with `{{name}}`, `{{role}}`, `{{company}}`, made on first use, so teams edit them as notes. The dialog shows the final text before sending.
- After sending, the note gets a line under `## Emails`: date, subject and who sent it (not the body). Written through the open view's save path when the note is open, else `Vault.write`.
- The board for `Candidates` uses the hiring stages from `.hatch/site.json` (`stages`, default today's six), so teams can rename or add stages. Moving to a closing stage (Hired, Rejected, the last two) records `closed: <date>` in frontmatter, used by retention.
- New candidate notes get a `## Scorecard` section copied from the template note `Candidates/Templates/Scorecard.md`, which the team edits.

Tests: unit (contact kept after pull, HMAC match, unknown address refused, team member allowed, non-member refused, rate limits, header injection in subject, mail off gives 503), app unit (templates fill, note line), extend `scripts/e2e-careers.py` (email a candidate with `HATCH_MAIL=log` and an outbox file, team member pulls).

## PR 3: Retention rules

- Site config `retention`: months to keep candidates after they're closed (Rejected or withdrawn), and after they apply if never closed. Options Off, 6, 12, 24 months. Default 12 for new careers sites, off for existing ones until the owner picks (no surprise deletes).
- The app checks once a day, on a device of the site owner or a team member, after the vault is loaded: candidate notes past the rule are listed in a callout on the board ("3 candidates are past your 12 month rule") with Delete now. They are never deleted without that click. This keeps "never rewrite a file the user didn't change" and avoids a sync race deleting on several devices.
- Delete candidate (note menu and board card): deletes the note, its resume and other attachments in the note's folder that only it links to, its saved versions in history (`historyDb`), and the server contact row (`DELETE /api/sites/:id/candidates/contact {email}`).
- Server: applications waiting longer than 90 days are deleted (daily sweep). Contact rows expire after the site's retention or 24 months at most. Nothing else about candidates is on the server.
- Docs: `docs/careers.md` explains what is kept where, including that git backups and other devices' trash are out of reach.

Tests: unit for the rule (dates, closed vs applied, Hired never listed), server sweep, browser check of the callout and Delete candidate.

## Not in this kit

- View-only members, per-folder permissions, an audit log, SSO.
- Inbound email (candidate replies go to the sender's own inbox through Reply-To).
- Sharing an encrypted vault's key through the server.

## Order and checks

PR 1, then PR 2, then PR 3. Each gets `scripts/check.sh affected` while building, a full `scripts/check.sh` on the Mac before merging, and a Neon diff review for PR 1 and PR 2 (auth and candidate data).

## Changes after the plan review (Neon, round 1)

- Teammates find the site through `GET /api/sync/vaults/:vault/careers`, not `GET /api/sites` (which would expose owner secrets). `site.vault_id` is `on delete set null`, so deleting a vault never deletes the site.
- Live: a shared vault's rooms follow its owner's plan, and people who lose access are sent out of rooms at once.
- Candidate email checks the site owner's plan, a takedown, a confirmed sender, and caps per account, per site and per candidate address across sites.
- Invites aren't emailed and have no token. An unconfirmed account sees no invites.
- Closing stages are listed on the board (`closing` in `.hatch/boards.json`, default Hired and Rejected), not guessed from column order. Moving a card back to an open stage clears `closed`.
- Templates live in `Hiring/Email templates`, outside `Candidates/`, with `publish: false`. The scorecard template is `Hiring/Scorecard.md`.
- The server forgets a candidate by application id. Contacts expire after 24 months. The 90-day sweep of waiting applications deletes their resumes too.
- Delete candidate gets its own purge path (history queue, comments and their `.deleted` copies, the note's `.assets` folder) and tells sync the deletions were on purpose. PR 3 gets a peer review too.
