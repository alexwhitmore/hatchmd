import type { Store } from '../store.ts'

/**
 * The desktop app's list of vaults: switch to one in a click (sidebar, vault name),
 * from the command palette, or manage the list in Settings, Vaults. Each vault keeps
 * a name the person picks and its folder. The shell holds the list (platform `vaults`),
 * this keeps a copy in state for the menus. Part of the store: call these through `store`.
 */
export class SavedVaults {
  constructor(private readonly store: Store) {}

  /** Read the list again. Quiet when it can't: the menus then show the open vault alone */
  async refresh() {
    const list = await this.store.platform.vaults?.list().catch(() => null)
    if (list) this.store.set({ vaults: list })
  }

  /** Switches one at a time, so two quick shortcuts can't leave the shell on one vault and the window on another */
  private switching: Promise<unknown> = Promise.resolve()

  switchTo(path: string): Promise<void> {
    const run = this.switching.then(() => this.switchNow(path))
    this.switching = run.catch(() => {})
    return run
  }

  private async switchNow(path: string) {
    const vaults = this.store.platform.vaults
    const before = this.store.state.vaultLocation
    if (!vaults || path === before) return
    const opened = await vaults.open(path)
    try {
      await this.store.loadVault(opened.fs, opened.name, opened.location ?? '')
    } catch (e) {
      // The window couldn't show it: go back to the vault it came from, in the shell (captures, plugins) and on screen
      const back = before ? await vaults.open(before).catch(() => null) : null
      if (back) await this.store.loadVault(back.fs, back.name, back.location ?? '').catch(() => {})
      throw e
    } finally {
      await this.refresh()
    }
  }

  async rename(path: string, name: string) {
    await this.store.platform.vaults?.rename(path, name)
    await this.refresh()
  }

  async forget(path: string) {
    await this.store.platform.vaults?.forget(path)
    await this.refresh()
  }
}
