import type { FileInfo } from './values.ts'
import { basename, dirname, extname, type Vault } from '@hatch/vault'

/** Every visible file in the vault, as collections see them */
export function vaultFiles(vault: Vault): FileInfo[] {
  return vault.entries().flatMap((e) => {
    if (e.kind !== 'file' || e.path.split('/').some((s) => s.startsWith('.'))) return []
    const name = basename(e.path)
    const ext = extname(e.path)
    const meta = ext === 'md' ? vault.get(e.path) : undefined
    const resolve = (t: string) => vault.resolveLink(t, e.path) ?? t
    return [
      {
        path: e.path,
        name,
        basename: ext ? name.slice(0, -(ext.length + 1)) : name,
        ext,
        folder: dirname(e.path),
        size: e.size,
        // Hatch doesn't know when a file was made yet: empty beats a wrong date
        ctime: 0,
        mtime: e.mtime,
        props: meta ? meta.frontmatter : null,
        tags: meta?.tags ?? [],
        links: (meta?.links ?? []).map(resolve),
        embeds: (meta?.embeds ?? []).map(resolve),
      },
    ]
  })
}

/** A collection file from a link like "Books", "Books.base" or "[[Books.base]]" */
export function findCollection(vault: Vault, target: string, from: string): string | null {
  const file = target
    .replace(/^\[\[|\]\]$/g, '')
    .split('|')[0]!
    .split('#')[0]!
    .trim()
  const withExt = /\.base$/i.test(file) ? file : `${file}.base`
  return vault.resolveLink(withExt, from) ?? vault.entries().find((e) => e.kind === 'file' && (e.path === withExt || e.path.endsWith(`/${withExt}`)))?.path ?? null
}
