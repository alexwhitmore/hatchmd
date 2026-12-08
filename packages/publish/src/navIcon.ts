// Sidebar icons on docs sites: a page or a folder's own note sets `icon`, and only
// those entries get one, so a site that sets none looks as it did. The value is a
// Lucide icon's name (from the list in scripts/site-icons.json), an emoji, or a
// picture in the vault. Idea from Fumadocs' page and folder icons (@fuma_nama).
import { isImage } from '@hatch/markdown'
import { esc } from '@hatch/text'
import { isHiddenPath, normalizePath, type Vault } from '@hatch/vault'
import { SITE_ICONS } from './siteIcons.ts'

/** A resolved icon: a Lucide icon's SVG inside, a picture's address from the site root, or an emoji */
export type NavIcon = { svg: string } | { src: string } | { text: string }

/** One emoji (flags, skin tones and joined ones count as one) */
const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}]|\u{200D}|\u{FE0F})*$/u

/**
 * Reads an `icon` property. A vault path or [[link]] to a picture goes through
 * `assetUrl`, which publishes the picture and gives its address. Anything else
 * adds a warning naming the note and gives no icon.
 */
export function navIconOf(raw: unknown, notePath: string, vault: Pick<Vault, 'resolveLink'>, assetUrl: (vaultPath: string) => string, warn: (w: string) => void): NavIcon | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined
  const v = raw.trim()
  const name = v.toLowerCase().replace(/[\s_]+/g, '-')
  if (Object.hasOwn(SITE_ICONS, name)) return { svg: SITE_ICONS[name]! }
  if (EMOJI.test(v)) return { text: v }
  if (/[./]/.test(v) || v.startsWith('[[')) {
    const target = v
      .replace(/^!?\[\[|\]\]$/g, '')
      .split('|')[0]!
      .trim()
    let path: string | null = null
    try {
      path = vault.resolveLink(target, notePath) ?? normalizePath(target)
    } catch {
      // A path out of the vault: not a picture in it
    }
    if (path && isImage(path) && !isHiddenPath(path)) return { src: assetUrl(path) }
  }
  warn(`${notePath}: icon "${v}" isn't an icon Hatch knows, an emoji or a picture in the vault, so it has none. See docs/docs-sites.md, Sidebar icons.`)
  return undefined
}

/** The icon's HTML before a sidebar entry's name. `root` leads back to the site root, for pictures */
export function navIconHtml(icon: NavIcon | undefined, root: string): string {
  if (!icon) return ''
  if ('svg' in icon)
    return `<svg class="nav-i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${icon.svg}</svg>`
  if ('src' in icon) return `<img class="nav-i" src="${esc(root + icon.src)}" alt="" width="16" height="16" loading="lazy" decoding="async">`
  return `<span class="nav-i nav-emoji" aria-hidden="true">${esc(icon.text)}</span>`
}
