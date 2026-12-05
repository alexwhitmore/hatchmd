# Design review 3: sync experience

Scope: signed-out and signed-in account settings, Set up sync and the remote vault chooser, sync status, held deletes, the conflict toast, the sidebar account chip and the status bar sync item. Checked in Hatch Light and Hatch Dark at 1280px and 390px, with Playwright on two devices against the :8787 server. Screenshots are in `/tmp/claude-0/sync-review/`.

What works: plain, honest copy, text contrast passes everywhere (lowest 5.1:1), visible focus rings, and live regions that always exist.

## High

**H1. Danger button turns unreadable on hover** (`app.css`, `.h-btn.danger`; `50-danger-hover-*.png`, `43-m-held-light.png`)
`.h-btn:hover:not(:disabled)` (0,3,0) beats `.h-btn.danger` (0,2,0), so "Delete everywhere" goes to white on #ececef (1.2:1) in light and #111113 on #1f1f23 in dark. On touch the hover sticks after a tap.
Fix:
```css
.h-btn.danger:hover:not(:disabled) { background: color-mix(in srgb, var(--h-danger) 88%, var(--h-text)); }
.h-btn.danger:active:not(:disabled) { background: color-mix(in srgb, var(--h-danger) 78%, var(--h-text)); }
```

**H2. Focus drops to `<body>` at every step of setup** (`SyncSettings`, `SignIn`)
Measured: after Create account / Sign in, after Set up sync, after picking a vault, and after Sync now (it turns `disabled`), `document.activeElement` is `body`. Keyboard and screen reader users lose their place (WCAG 2.4.3).
Fix:
- After sign-in, focus the "Set up sync" button (or the `h3` with `tabIndex={-1}`).
- After Set up sync, focus the first `.h-sync-choice`.
- After linking, focus the "Sync now" button.
- On Sync now, use `aria-disabled="true"` and ignore clicks while syncing instead of `disabled`, so focus stays on the button.

**H3. "Sync needs you" opens the wrong screen on phones** (`Settings.tsx`, `phonePage`)
At 390px, `openSettings('account')` (account chip, status bar item) shows the section list. `phonePage` is local state that `openSettings` never sets. The user taps a warning and lands on a menu (`31-mobile-account-synced.png`).
Fix: start from the store tab when the dialog opens.
```tsx
useEffect(() => { if (open && narrow && tab) setPhonePage(tab) }, [open, tab])
```
Only do this when the open came with an explicit tab, by adding `settingsDeep: true` in `openSettings(tab)`.

**H4. Held deletes make the destructive choice the default** (`14-held-settings-*.png`)
"Delete everywhere" is the filled red button, it runs at once, and it never says which files.
Fix:
- Make "Restore them here" `primary` and "Delete everywhere" a plain `.h-btn` with danger text (`color: var(--h-danger)`).
- Show the files in a `<details>` element: "Show 22 files", listing up to 10 paths and then "and 12 more".
- Confirm before deleting: "Delete 22 files from all your devices? You can't undo this." Buttons: "Delete 22 files" and "Cancel".
- Copy: replace "Waiting for you" with "Paused. 22 deletions need your OK." Change the callout lead to "22 files were deleted on this device." and keep the rest.
- Hide "Sync now" while held, because it does nothing useful there.

## Medium

**M1. Conflict toast is cramped on phones** (`.h-toasts`; `11-conflict-toast-*-390.png`)
With `left: 50%` plus `translateX(-50%)`, the toast can only use half the viewport, so it is 195px wide and wraps over 5 lines, breaking the date.
Fix:
```css
.h-toasts { left: 16px; right: 16px; transform: none; bottom: calc(40px + env(safe-area-inset-bottom)); }
```

**M2. Conflict toast gives no next step and is announced as urgent**
The text "Changed on two devices. Kept both: Obsidian (conflict 2026-11-28 Linux browser).md" packs the raw filename into the sentence, and there is no way to open the copy.
Fix:
- Copy: "**Obsidian** was edited on two devices. Both versions are kept."
- Add an action button "Show copy" that opens the conflict file, and support `action` on toasts.
- Send `warning` toasts to the polite region. Keep `role="alert"` for `error` only. A conflict loses no data, so it should not interrupt the user.

**M3. Live region repeats the time every 15s** (`SyncSettings`, `<span aria-live="polite">{status}</span>`)
The 15s tick rewrites "Last synced 2 minutes ago", so screen readers keep announcing it while settings is open.
Fix: render `timeAgo` outside the live region, as `aria-hidden` visible text. Put a separate `sr-only` `role="status"` span next to it that changes only when `cloud.status` changes ("Syncing", "Synced", "Offline", "Paused").

**M4. Account chip name breaks Label in Name** (`Account.tsx`)
The visible text is "Alex" but the accessible name is "Account: you@x.com. Synced" (WCAG 2.5.3, so voice control fails).
Fix: `aria-label={\`${name}. ${sync.text}. Account settings\`}`, or drop `aria-label` and add the status as `sr-only` text after the name.

**M5. Sync state shown by color alone in the chip**
When idle, the chip shows only a 6px dot: green for synced, grey for signed in but not syncing. The two states look alike and depend on hue (WCAG 1.4.1).
Fix: show a 12px icon instead of the dot (`check` for Synced, `cloud-off` for Not syncing, `alert` in warning color). Signed in without sync should show the text "Not syncing".

**M6. Chooser puts "New remote vault" first on a second device** (`07-chooser-second-device-*.png`)
Both cards have equal weight, so a second device can easily create a duplicate "Demo vault".
Fix:
- When remotes exist, list them first and move "New remote vault" last with the meta "Start fresh. Your other devices won't see it."
- Remote meta: "9 notes, 6 KB. Merge with this device's notes".
- If a remote has the same name as the local vault, add a "Matches this vault" chip to it.

**M7. Pulsing dot flickers under reduced motion** (`base.css`)
The global rule sets `animation-duration: 1ms` but keeps `infinite`, so `h-pulse` strobes at frame rate.
Fix:
```css
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation-iteration-count: 1 !important; } }
```
Show syncing as text ("Syncing") instead of the pulse.

**M8. Touch targets are below the app's own 44px token at 390px**
At 390px, Sign out, Sync now, Stop syncing, Restore and Delete are 30px tall.
Fix:
```css
@media (max-width: 760px) { #set-panel .h-btn { height: var(--h-tap); } }
```
Stack the row so the actions sit on their own line below the label (`.h-setting { flex-wrap: wrap }`, `.h-row-actions { width: 100% }`).

## Low

**L1. Double divider** (`04-signedin-nosync-*.png`): the row's border and `.h-sync { border-top }` stack 9px apart. Fix: `.h-setting + .h-sync { border-top: 0; margin-top: 0; }`.

**L2. Callout touches the row divider** (`14-held-settings`): add `margin-top: var(--h-space-3)` to `.h-callout.warning`, plus a 16px `alert` icon before the bold lead.

**L3. "Syncing with “Demo vault”" reads as in progress while idle.** Use the label "Remote vault" and the value "Demo vault. Synced just now".

**L4. Status bar sync item** is 20px tall. It passes the WCAG 2.5.8 spacing exception, but a 24px height with `padding: 0 8px` makes it easier to hit. It only shows when the sidebar is closed, which works, but add it to the mobile status bar too, since there is nowhere else to see sync state there.

**L5. Toast close X turns warning-colored** because `.h-toast.warning svg` also matches it. Use `.h-toast.warning > svg:first-child`. Raise the close target to 24px.

**L6. Sign-in heading** "Sync your vault" is an `h3` under the `h3` "Account and sync". Make it `h4`, or hide the panel header on this view. Also add a "Show password" toggle, and a "Forgot password?" link once the server supports it.


## Resolution

Fixed:
- H1–H4.
- M1–M8.
- L1, L2, L3, L5 and L6.

Details:
- The danger button has its own hover and active states.
- Focus moves at every step of setup. "Sync now" uses `aria-disabled` while it works.
- Settings opens straight to the named page on phones.
- Held deletes: Restore is the primary action and Delete is plain red text. The held files are listed, and deleting asks for confirmation.
- Toasts span the width on phones and have a "Show copy" action. Conflicts go to the polite live region.
- The sync status live region only announces state changes.
- The account chip shows an icon and a word, and its accessible name includes the visible name.
- The chooser lists matching remote vaults first.
- Under reduced motion, animations run once.
- Buttons are 44px tall on phones.

Not done: L4 (sync state in the mobile status bar). The account chip in the drawer covers that state for now.
