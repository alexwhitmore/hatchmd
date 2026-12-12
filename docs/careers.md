# Careers kit

A careers site lists open roles and takes applications. The hiring team works on them as notes in the vault. This page says what is kept where, and for how long.

## Where candidate data lives

| What | Where | How long |
| --- | --- | --- |
| A waiting application and its resume | Server inbox | Until someone on the team brings it in, at most 90 days. Then the server deletes it, resume and all. |
| The candidate note and resume | `Candidates/<Role>/<Name>.md` and `<Name>.assets/` in the vault, on every device that syncs it | Until someone deletes it. The site's retention rule lists who is past it. |
| Emails | Written in the sender's own email app, from their address. A line per email goes under `## Emails` in the note. Hatch's server sends nothing to candidates. | With the note, and in the team's own mailboxes |
| Saved versions of the note | History on each device (IndexedDB) | With the note, or 60 days after it's deleted the ordinary way |
| Comments | `.hatch/comments/` in the vault | With the note |

Candidate notes have `publish: false`, so they never go on a site.

## Retention

The site setting **Keep candidates** (Publish, Careers) is 6, 12 or 24 months, or until deleted. New careers sites start at 12. Sites made before the setting existed start with none, so nobody is surprised by a list of deletions.

The rule counts from `closed` (set when a card moves to a closing stage, Hired and Rejected by default) or from `applied` when the process never ended. People who were hired are never listed.

Past the rule, the hiring board shows who it is. Nothing is deleted until someone clicks Delete and confirms. The app never deletes on its own, so devices can't race each other, and nobody loses a note they didn't choose to delete.

## Delete candidate

From the card menu, the command palette or the board's retention callout. It deletes, with no undo:

- the note, its `.assets` folder, and files it links to that no other note uses
- its saved versions in History on this device
- its comments, and the copy kept from an earlier delete

The server already has nothing of theirs: an application leaves it when it's brought in.

Sync passes the deletions on to other devices without asking again. Out of reach: git backups, exports, the trash or History of devices that were offline, and email replies in the team's own inboxes.

## Email

Email candidate opens the message in your own email app (a `mailto:` link), filled in from a template. Hatch only sends mail to addresses someone confirmed, and an applicant's address comes from a public form, so the server never mails candidates. Replies come to you. Templates are notes in `Hiring/Email templates`: until someone chooses Edit the templates, the starter ones are used without writing anything.

## The hiring team

The owner links the site to the synced vault it brings applications into. Everyone the vault is shared with can bring applications in, read resumes and email candidates, unless a folder rule hides `Candidates` from them: the rule covers applications still waiting on the server too. Viewers read and change nothing. See [live.md](live.md) for shared vaults.
