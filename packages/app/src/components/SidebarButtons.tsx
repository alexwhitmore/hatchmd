import { hotkeyAria } from '@hatch/ui-dom'
import { hotkeyOf } from '../hotkeys.ts'
import { useAppState, useStore } from '../store.ts'
import { Icon } from './Icon.tsx'
import { Keys } from './ui.tsx'

/** Search, under the sidebar's header, with its shortcut as the person set it */
export function SearchButton() {
  const store = useStore()
  const key = useAppState((s) => hotkeyOf(s.prefs.hotkeys, 'app:search', 'Mod-k'))
  const os = store.platform.os
  return (
    <button type="button" className="h-search-btn" onClick={() => store.openPalette()} aria-keyshortcuts={key ? hotkeyAria(key) : undefined}>
      <Icon name="search" size={14} />
      <span>Search</span>
      {key && <Keys hotkey={key} isMac={os === 'mac' || os === 'ios'} />}
    </button>
  )
}

/** Settings, at the foot of the sidebar */
export function SettingsButton() {
  const store = useStore()
  const key = useAppState((s) => hotkeyOf(s.prefs.hotkeys, 'app:settings', 'Mod-,'))
  return (
    <button type="button" className="h-icon-btn" aria-label="Settings" aria-keyshortcuts={key ? hotkeyAria(key) : undefined} onClick={() => store.openSettings()}>
      <Icon name="settings" />
    </button>
  )
}
