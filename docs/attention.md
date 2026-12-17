# The attention map

Where the work in your vault went lately: by area, yours and your agents', and which areas got none. Open it from the Attention tab in the right panel, or the command palette (Open attention map). Turn it off in Settings, Plugins (Attention map). While it's off, nothing is recorded.

## What it shows

- One sentence on top, like "Most of your week went to Work, 71% of it. Agents did 43% of all the work. Nothing happened in Family and Health."
- One row per area. A row is a line from the start of the range (left) to today (right). Each dot is a note on one day: bigger means more separate half hours on it that day. Neutral dots are your work, blue ones an agent's, a neutral dot ringed in blue had both. Point at a dot to see the note, the day and who, and click it to open the note.
- Areas with notes that got no work are listed last, under Untouched. Archive, Templates, Attachments, Inbox and folders starting with `_` or `.` are never called untouched.
- All, You or Agents, and a range of 7 days, 2 weeks or 30 days.

## Areas

A note's area is its `area` property (`area: Health`, or a link like `area: "[[Areas/Health]]"`), or else its top folder. Notes at the top of the vault are Unfiled. Names match in any case, so `home` and `Home` are one area. Past 12 areas, the smallest share a row called Other.

## Who did it

- **Agents**: every write through Hatch's MCP tools (create, append, replace, add to a section, add to the daily note) and every edit the in-app chat makes adds a line to `.hatch/agent-writes.jsonl` in the vault: when, which note, the agent's name and a hash of what it wrote. The file syncs between devices, keeps the newest 4,000 writes and is never shown as a note. On desktop, agent sessions you've opened (Agent sessions in the sidebar) add the notes those sessions changed.
- **You**: your saves on this device, kept in this device's settings for 45 days, never in the vault.
- A note that changed with nothing to say who did it (on another device, or in another editor) counts as yours, at the time it changed. An agent that edits files directly, without Hatch's tools and outside a session Hatch can read, is counted as you.

Code: `packages/app/src/attention/` (`map.ts` works it out and writes the sentence), `packages/vault/src/agentLog.ts`. Suite: `scripts/e2e-attention.py`.
