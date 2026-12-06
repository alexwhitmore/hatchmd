# Quick capture

In the desktop app, a shortcut that works in any app opens a small box over whatever is on screen. Type a note, a link or a prompt you want to try next, press Enter, and it lands in `Inbox.md` at the top of the open vault as a task (above any sections, until you pick one). Your agents read the vault, so what you keep from a chat in ChatGPT, Claude or Cursor is there for them too.

- **Shortcut:** ⌥⇧Space on a Mac, Alt+Shift+Space on Windows and Linux. Common apps hold the shortcuts around it (⌘Space Spotlight, ⌥Space ChatGPT, Alfred and Raycast, ⇧⌘Space 1Password, ⌃⌥ VoiceOver), so it stays clear of those. Change it or turn quick capture off in Settings, Hotkeys, under "Anywhere on this computer". It works in every app, so it needs two modifiers, one of them ⌘, Ctrl or ⌥, and ⌘C, ⌘Space or Alt+Tab can never be taken from other apps. If another app already holds the shortcut, Settings says so and keeps the old one. Some apps take a shortcut in a way Hatch can't see: if another app opens instead of the box, press a different shortcut in Settings.
- **What you just copied** is waiting in the box, selected, so Enter keeps it and typing replaces it. It's offered once: the next time the box opens, it's empty until you copy something new. Text a password manager marks as private is never offered.
- **Sections:** type `# Research` alone and press Enter. Captures go under `## Research` in the Inbox from then on, until you pick another section. A missing section is added at the end of the note. `#` alone (or `# Inbox`) goes back to no section: captures then go to the top part of the note, above its first section. Each vault remembers its own section.
- **Long captures** stay one item. Lines after the first are indented under it, so a pasted answer's own headings never become sections of the Inbox.
- **Esc** closes the box and the app you were in comes back. Clicking somewhere else closes it too.
- **From inside Hatch:** "Quick capture to Inbox" in the command palette opens the same box.

## Working through a list of prompts

Select some task lines and press ⇧⌘C (Ctrl+Shift+C), or run "Copy open tasks as a list" from the command palette. The open tasks are copied as a numbered list, ready to paste into ChatGPT, Claude or Cursor as one prompt. With nothing selected, every open task in the note goes. Done tasks stay behind, so you can check each one off once it's sent. This works in every version of Hatch, not only the desktop app.

## How captures are saved

The rest of the note is never rewritten. A capture is added at the end of its section (never inside a code block) and every other line stays as it was, line endings included. If Inbox is open with typing not saved yet, Hatch saves it first, then shows the new line. A locked Inbox (the lock in the note's menu) takes no captures until it's unlocked.

## In the code

- `apps/desktop/main/capture.ts`: the global shortcut, the box's window and its two IPC channels. The box can only save one capture (`capture:save`) and hide itself (`capture:hide`), and main checks every call comes from the box's own page. Main writes the note through the open vault's file system.
- `apps/desktop/main/captureText.ts`: what a capture adds to the note, `# Name` sections, and Hatch hotkeys written for Electron. Tested in `captureText.test.ts`.
- `apps/desktop/capture.html` and `src/capture.ts`: the box itself, with its own preload (`main/capturePreload.ts`) and a strict content policy.
- `packages/app/src/taskList.ts`: Copy open tasks as a list.
- `packages/app/src/components/settings/QuickCapture.tsx`: the setting. `platform.onFilesChanged` tells the app to read the vault again after a capture.
