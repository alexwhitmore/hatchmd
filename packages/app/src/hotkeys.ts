/**
 * Shortcuts people change in Settings, Hotkeys.
 *
 * Every command keeps the hotkey it was written with as its default. What a
 * person changes is saved with this device's preferences as overrides, by command id
 * ("app:new", or "<plugin>:<command>" for a plugin's): a hotkey, or null
 * for none. Everything that runs or shows a command's shortcut reads it
 * through {@link hotkeyOf}, so a change shows up in menus, the palette and
 * tooltips at once.
 */
import type { Store } from './store.ts'

/** Changed shortcuts, by command id. Null takes a command's shortcut away */
export type HotkeyOverrides = Record<string, string | null>

/** The shortcut command `id` has now: the person's own, or the one it comes with */
export function hotkeyOf(overrides: HotkeyOverrides, id: string, fallback?: string): string | undefined {
  if (!Object.hasOwn(overrides, id)) return fallback
  const v = overrides[id]
  return typeof v === 'string' ? v : undefined
}

/** Commands with the shortcuts they have now */
export function withHotkeys<T extends { id: string; hotkey?: string }>(cmds: T[], overrides: HotkeyOverrides): T[] {
  return cmds.map((c) => (Object.hasOwn(overrides, c.id) ? { ...c, hotkey: hotkeyOf(overrides, c.id) } : c))
}

/**
 * Give command `id` a shortcut, take its shortcut away (null), or put back the
 * one it comes with (undefined). Saved with the rest of this device's preferences
 */
export function setHotkey(store: Store, id: string, hotkey: string | null | undefined) {
  const hotkeys = { ...store.state.prefs.hotkeys }
  if (hotkey === undefined) delete hotkeys[id]
  else hotkeys[id] = hotkey
  store.setPrefs({ hotkeys })
}

/** The shortcut shown for a panel's tab: its command's, as the person set it */
export function panelHotkey(store: Store, panel: { pluginId: string; hotkey?: string }): string | undefined {
  if (!panel.hotkey) return undefined
  const cmd = store.plugins.commands.all().find((c) => c.pluginId === panel.pluginId && c.hotkey === panel.hotkey)
  return cmd ? hotkeyOf(store.state.prefs.hotkeys, `${cmd.pluginId}:${cmd.id}`, cmd.hotkey) : panel.hotkey
}
