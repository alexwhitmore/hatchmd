# Plugin sandbox review 1

Scope: `packages/plugin-api` (sandbox, frame runtime, loader, host, vite plugin), the desktop `hatch://` handler and IPC check, and the Plugins settings section.

Method: code reading plus a web build driven with Playwright and Chrome. "Verified" means reproduced against that build. "Traced" means followed in code only. Desktop (Electron) and mobile were not run.

## Findings

### 1. Critical: any website can run code in the Hatch web origin (verified)

- Where: `packages/plugin-api/src/frame/runtime.ts:170-193`, `frame/frame.html:5`, `vite.ts:26-37`
- The runtime trusts whoever is `parent`. It never checks `e.origin` and never checks that it is actually sandboxed. The frame files are served with no `frame-ancestors` and no `sandbox` header.
- Scenario: a page on another origin embeds `/plugin-frame-net.html` in a plain iframe and posts `{hatch:1, event:'boot', code}`. The code ran with `self.origin` equal to the app origin, read `hatch:token` from localStorage, and sent it out with `fetch`. Where storage is partitioned, one click opens a same-origin popup and reads it from there (also reproduced).
- Fix:
  1. In the runtime, refuse to boot unless `self.origin === 'null'` and `e.origin` equals the origin of `location.href`.
  2. Serve both frame pages with the header `Content-Security-Policy: sandbox allow-scripts; frame-ancestors 'self'`. A meta tag cannot set either.

### 2. High: a plugin can navigate its own frame to get network or leave the app (verified on web)

- Where: `sandbox.ts:76-83` and `147`, `apps/web/index.html` and `apps/mobile/index.html` (no CSP), `apps/desktop/index.html:6`
- A sandboxed frame may navigate itself. The host keys trust on the `WindowProxy`, which survives navigation, and answers a second `loaded` with a fresh `boot`.
- Scenario A (all platforms): a plugin with no permissions calls `location.replace('plugin-frame-net.html')`. It is booted again in the frame that allows `connect-src https:` and its `fetch` to an outside host went out. The desktop CSP allows this because the target is same origin (traced for desktop).
- Scenario B (web and mobile): a `vault:read` plugin sets `location.href` to an attacker URL with note text in the query. The request arrived, and the remote page could still call the message API.
- Fix:
  1. Hand each frame a `MessageChannel` port at boot and accept calls only on that port.
  2. Accept `loaded` once per frame. On a second one, close the frame and turn the plugin off.
  3. Add `frame-src 'self'` to the web and mobile pages. On desktop, cancel `will-frame-navigate` for subframes.

### 3. High: WebRTC gives a no-network plugin a way out (verified)

- Where: `frame/frame.html:5`
- `connect-src 'none'` does not cover WebRTC. A plugin with no permissions created an `RTCPeerConnection` with a STUN server I control and the UDP packet arrived.
- Fix: add `webrtc 'block'` to the frame CSP. On desktop also deny it at the session level.

### 4. High: a `ui` plugin can log and swallow keystrokes (verified)

- Where: `sandbox.ts:123`, `packages/app/src/App.tsx:57`, `host.ts:367`
- `hotkey` is passed through unchecked and a bare key such as `"a"` matches. A plugin registered 26 commands. Typing "secret" in the editor inserted nothing and the plugin received every letter.
- Fix: for community plugins, require a string hotkey with `Mod` or `Alt`, reject ones that collide with app shortcuts, and do not fire hotkeys from plugins while focus is in an input.

### 5. Medium: `workspace.openLink` writes to the vault with no permission (verified)

- Where: `sandbox.ts:94`, `packages/app/src/store.ts:347-358`
- A plugin with an empty permission list created five notes and switched the active note each time.
- Fix: in the sandbox call, resolve the link first and only open existing notes unless the plugin holds `vault:write`.

### 6. Medium: `removeAttachment` deletes notes and folders (verified)

- Where: `host.ts:316-320`, `sandbox.ts:109`
- The `.md` check runs before the path is normalized. `removeAttachment('Welcome.md/')` deleted the note. `removeAttachment('Journal')` and `removeAttachment('.hatch/plugins')` removed whole folders.
- Fix: normalize first, then require an existing file that is not a note, not a folder and not under `.hatch` or `.obsidian`.

### 7. Medium: unvalidated registration fields break the app (verified)

- Where: `sandbox.ts:123-138`
- `icon`, `hotkey` and status `title` go to React and the key handler as sent. `hotkey: 7` made every keydown throw, which kills all app shortcuts. `icon: {a:1}` unmounted the whole app with React error 31 when the command list rendered. The plugin stays enabled, so it repeats after restart.
- Fix: coerce every field to a short string in `register`, cap the number of items per plugin, and put an error boundary around plugin-supplied UI.

### 8. Medium: a vault plugin can replace a core plugin without consent (verified)

- Where: `loader.ts:41`, `host.ts:157-160`
- A manifest with `id: "outline"` overwrote the built-in entry as soon as the vault opened, with nothing enabled by the user. The settings row showed it as a community plugin that is already on. After the next vault load the built-in was gone until restart. It would also share the `plugin:outline:*` settings keys.
- Fix: reject ids that are already registered, and require the id to match the folder name.

### 9. Low: a plugin can stall every vault open for 10 seconds (verified)

- Where: `sandbox.ts:211`, `host.ts:163-178`
- `start()` awaits each plugin in turn while the app is not ready. A plugin whose `activate` never resolves added 10 seconds per load.
- Fix: start community plugins after the vault is ready and do not await them.

### 10. Low: the IPC trust check is by URL only (traced)

- Where: `apps/desktop/main/main.ts:74`
- A plugin frame at `hatch://app/plugin-frame.html` fails the check. It can navigate itself to `hatch://app/index.html`, which passes. Today the preload does not run in subframes, so no IPC is reachable. One flag (`nodeIntegrationInSubFrames`) would change that.
- Fix: also require `e.senderFrame === e.sender.mainFrame`. Apply the same check to `open-external` (`main.ts:98`).

### 11. Low: consent and fingerprint gaps

- `Settings.tsx:415` still says plugins are not sandboxed. `Settings.tsx:353` describes `editor` as "Change how the editor works", but it mirrors the full text of every opened note (`sandbox.ts:64-67`). Verified by reading the UI text.
- A plugin with no permissions still receives the active note path on every switch (`sandbox.ts:59`, verified). The dialog says it will "show itself only".
- `workspace.notify` lets a plugin post sticky error toasts with no plugin name (`sandbox.ts:96`, verified). Prefix the plugin name and force the kind to `info` or `error`.
- With `network`, a plugin can fetch code and import it as a blob, so the fingerprint no longer covers what runs (`loader.ts:55`, `frame.html:5`, traced). Say so in the consent text.
- The fingerprint leaves out the id, name and version (`loader.ts:62-66`, traced).

## Checked and found sound

- `hatch://` path traversal: the check runs after decode and normalize (`main.ts:18-22`). Encoded `..` resolves outside the root and gets a 404 (traced).
- `e.source` spoofing: the host accepts only its own frames and the runtime accepts only `parent`. Sibling frames cannot inject (traced).
- `top`, `opener` and the app DOM are unreachable from the frame, and top navigation is blocked (verified).
- Theme injection: `addTheme` tokens pass the same colour allowlist as theme files (traced). Theme `name` and `author` are not coerced, see finding 7.
- Message floods and a busy loop in the frame did not slow the app in desktop Chrome, which puts the frame in its own process (verified). Mobile WebViews keep it in process, so expect a freeze there (traced).
- Vault paths from plugins cannot leave the vault (`normalizePath`, traced).

## Resolution

I reran the reviewer's exploit scripts against the patched build. Every verified finding is now blocked.

| # | Fix |
|---|-----|
| 1 | The runtime only boots inside a truly sandboxed frame (opaque origin) and only from the app's origin. The frame pages carry the `sandbox allow-scripts; frame-ancestors 'self'` header from the dev server, the preview server and the desktop protocol. An outside page embedding the frame gets nothing. |
| 2 | Each frame gets a private `MessageChannel` at boot, and all calls go over that port. A second `loaded` from the same frame (it navigated) closes it and turns the plugin off. The app pages set `frame-src 'self'`. On desktop, subframe navigation after the first load is cancelled. |
| 3 | WebRTC constructors are removed before plugin code runs. The frame CSP adds `webrtc 'block'`. Desktop sets the WebRTC IP policy to `disable_non_proxied_udp`. |
| 4 | Community hotkeys must use Mod, Alt, Ctrl or Meta, and a hotkey already in use is dropped. |
| 5 | `openLink` to a note that doesn't exist needs `vault:write`. |
| 6 | `removeAttachment` normalizes the path first, then requires an existing file that is not a note and not in a dot folder. |
| 7 | Every field from a frame is coerced to a short string. A plugin can register at most 50 items. |
| 8 | A vault plugin can't take a built-in id. The id must match its folder name. |
| 9 | Community plugins start in the background. |
| 10 | The IPC trust check also requires the main frame. `open-external` is checked too. |
| 11 | The consent text now says what each permission means, including that `network` can send out what the plugin can read. The active note path only goes to plugins that can read notes. Toasts are prefixed with the plugin name. The fingerprint covers the id, name and version. |
