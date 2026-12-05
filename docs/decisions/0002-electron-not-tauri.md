# 0002: The desktop app stays on Electron

The desktop app (`apps/desktop`) is an Electron shell around the web app. A Tauri build was tried on its own branch and was not adopted.

## Considered

- **Tauri** (the system WebKit or WebView2 instead of a bundled Chromium): a much smaller download. In the trial it launched slower than the Electron app. An audit of the app on WebKit found work in the shell (window dragging, PDF export at slide size, keeping the stored data's origin) and in the app (Safari-only bugs), and estimated weeks more to be solid on Mac, Windows and Linux, with Linux the long tail.
- **Electron**: the same Chromium everywhere, so the browser suites cover the desktop app too, and Chromium features the app uses (PDF export honouring `@page size`, `-webkit-app-region`) just work.

## Consequences

- The app's size is mostly the Electron runtime. Size, launch and memory have budgets that a check enforces ([desktop-size.md](../desktop-size.md)).
- Shell security follows the `electron-security` skill: context isolation, sandbox, a narrow preload bridge.
- Worth revisiting if launch time or download size starts costing users, or a WebKit shell is needed for another reason (mobile shares the work).
