# Careers review 1

Scope: the careers feature end to end. Server applications store and `__apply`, published job pages, pulling applications into the vault, and the Board view. "Verified" means I ran a throwaway test. "Traced" means I read the code path.

## High

**1. Applications sit outside every storage limit** (verified)
`apps/server/src/careers.ts:15,100,170`, `apps/server/src/sites.ts:300`
- Scenario A: 1000 waiting applications of 5 MB each is 5 GB per site and 50 GB per account. None of it counts toward `HATCH_MAX_SITE_BYTES`. The only brake is 10 posts an hour per IP, held in memory and keyed on the full IPv6 address.
- Scenario B: a site owner uploads a `jobs.json` with a huge question. The server copies the question text into every application row. A 2 MB question gave a 2 MB row and a 2 MB list response from a tiny form post.
- Fix:
  - Count application bytes against the account quota and add a per-site byte cap.
  - Validate `jobs.json` when it is read. Require an array, at most 10 questions of 300 characters, title at most 200.
  - Add a per-site hourly cap and key IPv6 clients by /64.
  - Delete applications older than a set age, for example 90 days.

**2. One bad application blocks all the others, and retries make duplicates** (traced)
`packages/app/src/careers.ts:15,69-83`
- The loop has no per-item error handling. If one item throws, every later application waits, and the pull retries every 10 minutes.
- An applicant picks the name, so they can trigger it. `CON` or `NUL` cannot be written on Windows. A name starting with a dot writes a hidden file the vault never indexes, then the server copy is deleted (verified that dot files are not indexed).
- If the delete call fails after the note is written, the next pull writes `Name 1.md` and a second resume. Two devices that pull at once both write the note, and the slower one stops on a 404.
- Fix:
  - Wrap each application in try and catch, then carry on.
  - Write `application: <id>` in the frontmatter and skip ids already in the vault.
  - Treat a 404 on delete as done.
  - In `fileName`, strip leading dots and trailing dots, and prefix Windows reserved names.

## Medium

**3. Anyone can suppress or probe another person's application** (traced, the drop is in the existing test)
`apps/server/src/careers.ts:158`
- Scenario: an attacker posts junk under a rival's email for a role. The rival's real application within a day gets "Already received" and is dropped. The same message also reveals that an email has applied.
- Fix: always answer "Application sent". Keep both copies, or replace the older one, and let the owner sort it out.

**4. Candidate notes and resumes can be published** (verified)
`packages/publish/src/site.ts:66-75`, `packages/app/src/careers.ts:22-31`
- Scenario: the owner ticks Candidates in the folder list, or the config publishes the whole vault. `selectNotes` returns the candidate notes, and the linked resume goes out as an asset.
- Fix: add `publish: false` to the frontmatter in `candidateNote`. Hide Candidates from the folder picker on careers sites.

**5. Applicants can inject Markdown into the note** (verified)
`apps/server/src/careers.ts:101-105`, `packages/app/src/careers.ts:17,37,42`
- `clean` keeps `\r` and `\n`, so a name can carry extra lines. Name and answers can add headings, tasks, tags and links. A test name produced the tags `pwned`, `urgent` and `todo` in the vault index, plus a `javascript:` link.
- Wikilinks, embeds and HTML are blocked correctly.
- Fix: strip line breaks from name, phone and job on the server. In the app, collapse whitespace in the name and pass typed text through `escapeText` from `@hatch/markdown`.

**6. The resume check reads only four bytes** (verified)
`apps/server/src/careers.ts:92-98`
- Any zip is stored as `.docx`. Any OLE file, such as an installer or a macro spreadsheet, is stored as `.doc`. A PDF header followed by HTML passes.
- Serving it back is safe. The risk is the owner opening the file from the vault.
- Fix: for docx, require `[Content_Types].xml` and a `word/` entry. For PDF, require `%%EOF` near the end. Tell the owner that resumes come from strangers.

**7. The `board:` path leaks into note features** (traced)
`packages/app/src/store.ts:334-336,367-373,401`
- New note or New canvas on a nested board creates a real folder named `board:Candidates`. On a top-level board the note lands in the vault root.
- Plugins get `board:...` as the active note. The history panel and the top bar look it up as a file. The last-opened setting stores it, then drops it at startup.
- Fix: keep the board in its own state field, or add one helper that returns the real note path and use it in `newNote`, `newCanvas`, `emitActiveNote`, the history panel and the top bar.

**8. `boards.json` can be overwritten or crash the board** (traced)
`packages/app/src/components/BoardView.tsx:26-33,48,73-78`
- A file that fails to parse is read as empty, and the next save replaces it. This breaks the "never save over a file you couldn't parse" rule.
- It is read once on mount, so two devices overwrite each other's boards.
- A `columns` value that is not a list of strings throws during render.
- Fix: refuse to save after a parse failure, re-read before each save, and validate the shape.

## Low

- **Cross-site posts pass on shared hosting** (verified, 200). `careers.ts:134` accepts `Origin: null` with `Sec-Fetch-Site: cross-site`. Any page can make visitors apply from their own IPs. The per-site cap in finding 1 limits the damage.
- **Bad `jobs.json` gives a 500** (verified). `careers.ts:141`. Covered by the validation in finding 1.
- **Moving a card can race a save** (traced). `store.ts:609-621` does not call `flushActive` before the read and write, and two quick moves overlap. Await `flushActive` and queue writes per path.
- **Property name is not checked** (verified). A `property` in `boards.json` with a line break adds extra frontmatter keys. Allow only names matching `^[\w -]+$`.
- **Board speed** (traced). `BoardView.tsx:51-55,221`. `notes` is rebuilt each render, so `useMemo` never hits. Every card renders with its own menu and no windowing. Memoize on `indexVersion` and group notes once.
- **Focus is lost after a menu move** (traced). `BoardView.tsx:134`. Only the Alt and arrow path puts focus back. Refocus the card in `move`.
- **The 5 MB body limit matches any path ending in `/__apply`** (traced). `sites.ts:314`. Compare the decoded site path instead.
- **Hosted sites that are not public still show the form**, which then returns 404 (traced). `packages/publish/src/careers.ts:85`.
- **Test gaps.** Nothing covers the waiting cap, the 5 MB limit, line breaks in names, a failed delete, or the card menu.

## Checked and clean

- Only the site owner can list, download or delete applications (verified with a second account).
- Resume downloads use `attachment`, `nosniff`, a fixed type and no client filename (verified). The stored name is rebuilt from a filtered candidate name.
- Deleting a site deletes its applications (verified, foreign keys are on).
- Applications are refused on private sites, closed roles and unknown job ids.
- The result page escapes the name and job title.
- Published pages escape titles, teams, locations and questions. `CAREERS_JS` uses only `dataset` and `textContent`.
- Frontmatter values in candidate notes are quoted. Column names with YAML characters round-trip (verified).
- Wikilinks, embeds, raw HTML and non-http links from applicants are neutralised (verified).

## Resolution

Fixed:
1. Waiting applications count toward the owner's storage, together with their published sites (`HATCH_MAX_SITE_BYTES`). Deploys count them too. At most 300 wait per site (`HATCH_MAX_APPLICATIONS`). Job titles and questions read from `jobs.json` are checked and capped.
2. Each application is brought in on its own, so one failure doesn't block the rest, and a failed one stays on the server for next time. Notes record the application id, so a retry or a second device deletes the server copy instead of writing a duplicate. File names drop leading dots and get a suffix for Windows device names.
3. Applying always gets the same answer. Up to 3 applications a day per email and role are kept, then extras are dropped quietly.
4. Candidate notes carry `publish: false`, so they never publish, even from a published folder.
5. Names, emails and phones are one line on the server. In the note, applicant text is escaped, and `#` gets an invisible joiner, so nothing becomes a heading, task, list, link, tag or HTML. A test checks the vault index sees no tags or links.
6. PDFs must end with `%%EOF` and have no HTML near the start. Word files must be zips with `word/document.xml`.
7. Board paths stay out of note features: new notes and canvases go in the board's folder, plugins and the history panel see no active note, and the top bar shows the board's name.
8. `boards.json` is checked on read and read again before every save. A file that can't be parsed is never saved over, and the board says so.

Low, fixed: a malformed `jobs.json` gives a 404, not a 500. Moving a card flushes the open note first. Property names with line breaks or colons are refused. Focus returns to a card after moving it from its menu. The bigger upload limit applies only to the real `__apply` paths.

Still open:
- On shared hosting (no sites domain), `Origin: null` posts are accepted. That's needed for the sandboxed pages to post at all.
- A hosted site that isn't public still shows the form and then refuses applications. The build doesn't know the site's visibility.
- The board doesn't window very large folders.
