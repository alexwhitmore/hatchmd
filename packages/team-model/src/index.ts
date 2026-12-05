/**
 * Projects, tasks, docs and chat kept as plain notes in a vault: the formats,
 * and `Team`, which reads them from the vault's index and writes them through
 * `Vault.write`. No React and no DOM, so the Team app, `@hatch/react`'s hooks,
 * a server or a script all read and write the same files the same way.
 */
export { Team, NoteGone, DOCS, type DocNode, type Saved, type TaskInput, type TeamHit, type TeamInfo } from './team.ts'
export { columns, DEFAULT_STATUSES, keyFor, PRIORITIES, PROJECTS, type Project, type Task } from './tasks.ts'
export { appendMessage, CHAT, dayOf, dayPath, formatMessage, mentions, type Message, parseMessages, replaceMessage, THREADS, threadOf, threadPath } from './chat.ts'
export { Notes } from './notes.ts'
export { linkTarget, list, noteText, retitle, setBody, setProps, splitNote, str, titleHeading } from './note.ts'
export { starterWorkspace } from './seed.ts'
