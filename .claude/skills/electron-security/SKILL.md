---
name: electron-security
description: Security checklist for Hatch's Electron shell (apps/desktop) - context isolation, sandbox, the preload bridge, IPC handlers, CSP, navigation, external links and permissions. Use before adding or changing an IPC channel, a BrowserWindow, a protocol handler, the preload, or anything in apps/desktop/main, and when reviewing desktop security.
license: MIT
---

# Electron security

Adapted from jwynia's [electron-best-practices](https://github.com/jwynia/agent-skills) (MIT, see `LICENSE`). Only the security parts are kept. Its project setup advice (electron-vite, Electron Forge, Zustand, electron-store, electron-trpc, Zod, Deno scripts) doesn't apply: Hatch builds with `apps/desktop/build-main.ts` and electron-builder, keeps state in its own store, and never adds a dependency to follow this skill. `AGENTS.md` wins wherever they disagree.

Desktop changes touch vault writes and the trust boundary, so they get a `hatch-peer-review` pass before merging.

## How Hatch's shell is built

Learn these before changing anything. They are the patterns to copy.

- **Windows.** The main window and the PDF export window both run with `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false` (`apps/desktop/main/main.ts`). The export window also turns JavaScript off and uses its own `partition`. Never loosen any of these.
- **The app's own origin.** The UI loads from `hatch://app/`, served by `protocol.handle('hatch', ...)`. It resolves every path and refuses anything outside `dist`. Plugin pages (`plugin-frame*.html`) get a `sandbox allow-scripts` CSP header, so a community plugin never runs with the app's origin.
- **The preload bridge.** `apps/desktop/main/preload.ts` exposes one object, `window.hatch`, made of named functions. Never expose `ipcRenderer`, `require` or a generic "send any channel" function. Event subscriptions return an unsubscribe function, and React effects call it on cleanup.
- **IPC handlers.** Every `invoke` channel is registered through the local `handle()` wrapper in `registerIpc()`. It throws `Untrusted sender` unless the call comes from the app's own top frame at `hatch://app/index.html`, never a plugin frame. `ipcMain.on` listeners check `trusted(e)` themselves.
- **Arguments are hostile.** The renderer can be compromised by a note, a plugin or pasted HTML. Each handler narrows every argument (`typeof x === 'string'`, `String(x)`, `?? {}`) before use. File calls go through `fsFor(vault)`, which only accepts a vault the main process opened, and `NodeFileSystem` checks every path against the vault root.
- **Leaving the app.** `setWindowOpenHandler` denies new windows and `will-navigate` is blocked. Links go out through `shell.openExternal` only for `http(s)` and `mailto:` URLs. Never pass a `file:`, custom-scheme or unchecked URL to `openExternal`.
- **CSP.** `apps/desktop/index.html` sets the page's policy: `script-src 'self' blob:`, `object-src 'none'`, and an explicit `frame-src` list for embeds. Adding a host to it is a security change. Say why in the commit.
- **Secrets.** Chat provider keys live in the system keychain (`safeStorage` in `main/ai.ts`), never in the vault or `hatch.json`.

## Checklist for a new IPC channel

1. Register it with `handle()` (or check `trusted(e)` in an `ipcMain.on`). No exceptions.
2. Give it a narrow name and purpose (`export:pdf`, not `run`). One action per channel.
3. Narrow every argument from `unknown`. Check types, lengths and allowed values. Paths go through the vault file system, never straight to `fs`.
4. Return plain data. Electron keeps only an `Error`'s `message` across IPC, so make that message useful, and quote any file name in it (see `docs/errors.md`).
5. Add the function to `window.hatch` in `preload.ts` and to its type in the renderer.
6. Ask: what's the worst a malicious note or plugin could do with this channel? If the answer is "read or write outside the vault", "run a program" or "reach the network as the user", redesign it.

## Checklist for a new window, view or protocol

- Same `webPreferences` as above, plus its own `partition` when it shows untrusted content.
- `setWindowOpenHandler` returns `{ action: 'deny' }`, and `will-navigate` is blocked or allow-listed.
- Content that isn't Hatch's own UI loads with JavaScript off or inside a sandboxed frame.
- A protocol handler resolves and normalizes the path, then checks it stays under its root.

- **Web permissions.** Every session denies permission requests and checks except `fullscreen` (presenting, video embeds) and `clipboard-sanitized-write` from the app's own pages (`allowedPermission` in `main.ts`). A feature that needs another permission adds it there, limited to the app's origin.

## References

The original skill's security guides are in `references/`: `security-checklist.md` (the full audit list), `context-isolation.md` (bridge patterns and mistakes) and `csp-and-permissions.md` (CSP and permission handlers). Links in them to the original's IPC, packaging and tooling guides point to files that weren't brought over.
