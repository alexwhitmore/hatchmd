/** What an agent reads before writing a routine (the MCP `routines` tool) */
export const ROUTINES_GUIDE = `# Routines

A routine is a YAML file at .hatch/routines/<id>.yaml that runs on a schedule on the owner's runner, with no model in the loop. Use one for a chore that needs no judgment: pulling a feed into the daily note, a weekly list of open tasks, a note per new item. Anything that needs judgment stays with an agent.

## Example

\`\`\`yaml
name: Morning reading list
on:
  schedule: every day at 07:30
timezone: Europe/London
steps:
  - fetch: https://example.com/feed.json
    as: feed
  - pick: feed.items
    new: url
    max: 10
    as: items
  - write:
      daily: true
      section: Reading
      each: items
      line: "- [{{title}}]({{url}})"
\`\`\`

## Schedule

"every 30 minutes" (15 at least), "every 2 hours", "every day at 07:30", "every weekday at 08:00", "every monday and thursday at 18:15". 24-hour time, in timezone (an IANA name) or the runner's own.

## Steps

Each step is one of these. Results are named with as: and used by later steps.

- fetch: an https address answering JSON, or an RSS or Atom feed, which reads as { title, items } with each item's id, title, url, date and summary (pick: feed.items, new: id). key: names a key set up on the runner (never the key itself). as: required.
- pick: a list from an earlier result, like feed.items. new: a field that tells items apart, so only items not seen before go on. max: 1 to 100, 20 by default. as: required.
- query: notes by folder, tag, where (property, op, value: = != < <= > >= contains in exists), sort (property, direction) and limit (100 at most). Each item has path, title, link ([[note|title]]), tags, date and its properties. as: required.
- write: where is exactly one of note: <path>, daily: true (the vault's daily note), or create: { folder, title, template }. section: adds under that heading. What is either each: <result> with line: (one line per item) or text: (once). create with each makes one note per item.

In line, text and a created note's title, {{field}} is the item's field (or an earlier result by name), {{date}}, {{time}} and {{date:FORMAT}} the run's date. Values go in as plain text. An item whose link address isn't http(s) is skipped.

## Rules

- Keys and passwords never go in a routine file. The runner keeps them and decides which hosts get each.
- Routines never read or write hidden folders or notes kept from agents.
- A new or changed routine runs only after the owner approves it on the runner.
- Call check_routine before save_routine, and tell the owner a routine is waiting for approval.`
