# Quick capture

In the desktop app, a shortcut that works in any app opens a small box over whatever is on screen.

Type a note, a link or a prompt you want to try next, press Enter, and it lands in `Inbox.md` at the top of the open vault as a task (above any sections, until you pick one).

Your agents read the vault, so what you keep from a chat in ChatGPT, Claude or Cursor is there for them too.

- **Shortcut:** ⌥⇧Space on a Mac, Alt+Shift+Space on Windows and Linux. Change the shortcut or turn Quick capture off in **Settings**, **Hotkeys**, under "Anywhere on this computer".
  - The default shortcut avoids shortcuts held by common apps: ⌘Space (Spotlight), ⌥Space (ChatGPT, Alfred and Raycast), ⇧⌘Space (1Password) and ⌃⌥ (VoiceOver).
  - Because the Quick capture shortcut works in every app, it needs two modifiers, including ⌘, Ctrl or ⌥. Shortcuts like ⌘C, ⌘Space and Alt+Tab are not allowed.
  - If another app already holds your chosen shortcut, **Settings** says so and keeps the old one. Some apps claim shortcuts in a way Hatch can't detect: if another app opens instead of the Quick capture box, pick a different shortcut in **Settings**, **Hotkeys**.
- **What you just copied** is waiting in the box, selected, so Enter keeps it and typing replaces it. It's offered once: the next time the box opens, it's empty until you copy something new. Text a password manager marks as private is never offered.
- **Sections:** type `# Research` alone and press Enter. Captures go under `## Research` in the Inbox from then on, until you pick another section. A missing section is added at the end of the note. `#` alone (or `# Inbox`) goes back to no section: captures then go to the top part of the note, above its first section. Each vault remembers its own section.
- **Long captures** stay one item. Lines after the first are indented under it, so a pasted answer's own headings never become sections of the Inbox.
- **Esc** closes the box and the app you were in comes back. Clicking somewhere else closes it too.
- **From inside Hatch:** "Quick capture to Inbox" in the command palette opens the same box.

## Copy open tasks as a numbered list

Select task lines in any note and press ⇧⌘C (Ctrl+Shift+C on Windows and Linux), or run **Copy open tasks as a list** from the Command palette. Hatch copies the open tasks as a numbered list, ready to paste into ChatGPT, Claude or Cursor as one prompt. With nothing selected, Hatch copies every open task in the note and leaves completed tasks behind. **Copy open tasks as a list** works in every version of Hatch, not only the desktop app.

## How captures are saved

The rest of the note is never rewritten. A capture is added at the end of its section (never inside a code block) and every other line stays as it was, line endings included.

If Inbox is open with typing not saved yet, Hatch saves it first, then shows the new line. A locked Inbox (the lock in the note's menu) takes no captures until it's unlocked.

## In the code

- `apps/desktop/main/capture.ts`: the global shortcut, the box's window and its two IPC channels. The box can only save one capture (`capture:save`) and hide itself (`capture:hide`), and main checks every call comes from the box's own page. Main writes the note through the open vault's file system.
- `apps/desktop/main/captureText.ts`: what a capture adds to the note, `# Name` sections, and Hatch hotkeys written for Electron. Tested in `captureText.test.ts`.
- `apps/desktop/capture.html` and `src/capture.ts`: the box itself, with its own preload (`main/capturePreload.ts`) and a strict content policy.
- `packages/app/src/taskList.ts`: Copy open tasks as a list.
- `packages/app/src/components/settings/QuickCapture.tsx`: the setting. `platform.onFilesChanged` tells the app to read the vault again after a capture.
