import { type BlockDef, COMPONENTS_DIR, componentFile, type ReadComponent, readComponents, withPluginComponents as withPlugins } from '@hatch/blocks'
import { resolveLang } from '@hatch/highlight'
import type { Vault, VaultEvent } from '@hatch/vault'

/** One component file the vault has, with what's wrong with it */
export type OwnComponent = ReadComponent

/**
 * Read the vault's own components from `.hatch/components/`. A broken file
 * still gets a definition, so its blocks say what's wrong instead of showing
 * code. Nothing is installed here: the caller checks the vault is still the
 * open one, then hands the definitions to `setCustomBlocks`.
 */
export async function readOwnComponents(vault: Vault, listing?: { path: string }[]): Promise<OwnComponent[]> {
  const paths = (listing ?? (await vault.fs.list().catch(() => []))).map((e) => e.path).filter((p) => componentFile(p) !== null)
  const files = await Promise.all(paths.map(async (path) => ({ path, text: await vault.fs.readText(path).catch(() => null) })))
  return readComponents(files, { reserved: (n) => resolveLang(n) !== null })
}

/**
 * The definitions to install: the vault's own components, then those plugins bring (with
 * the `site` permission), checked the same way. The vault's own wins on a name both use
 */
export function withPluginComponents(own: OwnComponent[], fromPlugins: readonly { name: string; source: string }[]): BlockDef[] {
  return withPlugins(own, fromPlugins, { reserved: (n) => resolveLang(n) !== null })
}

/** Whether a vault change touched a component file */
export function touchesComponents(e: VaultEvent): boolean {
  const hit = (p: string) => p.startsWith(`${COMPONENTS_DIR}/`)
  switch (e.type) {
    case 'changed':
    case 'created':
    case 'deleted':
      return hit(e.path)
    case 'renamed':
      return hit(e.from) || hit(e.to)
    case 'reindexed':
      return [...e.changed, ...e.removed].some(hit)
    case 'moved':
      return e.moves.some(([a, b]) => hit(a) || hit(b))
  }
  return false
}
