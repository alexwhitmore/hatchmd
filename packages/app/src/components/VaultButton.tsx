import type { SavedVault } from '@hatch/platform'
import { useState } from 'react'
import { type Store, useAppState, useStore } from '../store.ts'
import { Menu, type MenuEntry } from './ui.tsx'

/** A folder as people say it: the home folder as ~ */
export function shortPath(path: string): string {
  return path.replace(/^(\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)(?=[/\\]|$)/, '~')
}

/** The vaults in the list, or the open one alone when the list hasn't come yet */
function vaultsToShow(store: Store): SavedVault[] {
  const { vaults, vaultLocation, vaultName } = store.state
  return vaults.length > 0 ? vaults : vaultLocation ? [{ name: vaultName, path: vaultLocation, open: true, missing: false }] : []
}

/**
 * The vault menu: every vault in the list with its folder under its name, then
 * opening another folder and naming them in Settings, Vaults
 */
function vaultMenuItems(store: Store): MenuEntry[] {
  const rows: MenuEntry[] = vaultsToShow(store).map((v) => ({
    label: v.name,
    detail: v.missing ? `Not found: ${shortPath(v.path)}` : shortPath(v.path),
    icon: v.open ? 'check' : 'folder',
    disabled: v.missing,
    onSelect: () => {
      if (!v.open) store.attempt(() => store.savedVaults.switchTo(v.path), `"${v.name}" could not be opened.`)
    },
  }))
  return [
    ...rows,
    'separator',
    { label: 'Open another vault', icon: 'open', onSelect: () => store.attempt(() => store.pickVault(), 'That vault could not be opened.') },
    { label: 'Name and manage vaults', icon: 'edit', onSelect: () => store.openSettings('vaults') },
  ]
}

/**
 * The vault's name at the top of the sidebar. On desktop it opens the vault menu, to
 * switch in one click (store/vaults.ts). Elsewhere it opens another folder
 */
export function VaultButton() {
  const store = useStore()
  const location = useAppState((s) => s.vaultLocation)
  // The name the person gave it in Settings, Vaults, else the folder's
  const vaults = useAppState((s) => s.vaults)
  const vaultName = useAppState((s) => s.vaultName)
  const name = vaults.find((v) => v.path === location)?.name ?? vaultName
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const switches = !!store.platform.vaults

  return (
    <>
      <button
        type="button"
        className="h-vault no-drag"
        data-tip={location}
        aria-label={switches ? `${name}, switch vault` : `${name}, open another vault`}
        {...(switches ? { 'aria-haspopup': 'menu' as const, 'aria-expanded': !!menu } : {})}
        onClick={(e) => {
          if (!switches) return store.attempt(() => store.pickVault(), 'That vault could not be opened.')
          if (menu) return setMenu(null)
          setMenu(e.currentTarget)
          // A folder may have gone since the list was read
          void store.savedVaults.refresh()
        }}
      >
        <span className="h-vault-name">{name}</span>
      </button>
      {menu && <Menu anchor={menu} items={vaultMenuItems(store)} label="Switch vault" onClose={() => setMenu(null)} />}
    </>
  )
}
