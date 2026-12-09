# @hatch/mobile

Hatch for iOS and Android (Capacitor).

## Rules

- Capacitor shell around `@hatch/app`. Try builds on a real phone (see `docs/plans/backlog.md`).

## Share into Hatch

There is no iOS or Android project in this repo yet, so a share extension and a share intent cannot be built or checked here. When those projects exist, share works like this.

- iOS: a share extension accepts text and a URL, then opens the app with them.
- Android: a SEND intent does the same.
- The app writes a new note in the Inbox folder, named from the title. It is its own page. It does not append a task to Inbox.md. Desktop quick capture appends to Inbox.md (see `apps/desktop/main/captureText.ts`). Form responses already make a new file under Inbox (see `packages/app/src/inbox.ts`). Share follows the form, not the capture.
- The title is the link title, or the first line of the text, or Shared.
- The body is the shared text, then the link on its own line.
- The note's front matter sets publish to false.
- The new note opens after it is written.
- Sharing again writes another note. It does not change the first one.

This could not be checked on a device.
