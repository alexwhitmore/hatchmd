import { isHiddenPath, normalizePath, type Vault } from '@hatch/vault'
import type { Theme } from '@hatch/theme'
import type { SiteConfig } from './config.ts'
import { announceCss, checkAnnouncements, readAnnouncement, readPopup } from './announce.ts'
import { checkStyle, type OwnTemplate, resolveStyle, type SiteStyle, styleThemes } from './siteStyle.ts'
import { fontFaceCss, styleCss } from './siteStyleCss.ts'

/** A site's template and style, its font files and its announcements, ready for the build */
export function siteLook(config: SiteConfig, vault: Vault, assetUrl: (path: string) => string, warnings: string[], now: Date, saved: readonly OwnTemplate[] = []) {
  // Blogs and portfolios can take a template and typed style
  const style: SiteStyle | null = config.kind === 'blog' || config.kind === 'portfolio' ? resolveStyle(config.template, config.style, saved) : null
  // Problems in the settings show as publish warnings; what can't be used is left out
  if ((style || config.template !== undefined) && (config.kind === 'blog' || config.kind === 'portfolio') && (config.template !== undefined || config.style !== undefined))
    warnings.push(...checkStyle(config.template, config.style ?? {}, saved))
  // Colors: the site's own style.colors win; a template's only until a theme is picked for that mode
  const own = styleThemes(resolveStyle(undefined, { colors: config.style?.colors }))
  const fromTemplate = styleThemes(style)
  const themes: { light?: Theme; dark?: Theme } = {
    light: own.light ?? (config.theme?.light ? undefined : fromTemplate.light),
    dark: own.dark ?? (config.theme?.dark ? undefined : fromTemplate.dark),
  }
  // Font files from the vault: copied with the site, preloaded so text doesn't change face late
  const fontFile = (raw: string) => {
    const path = normalizePath(raw.trim().replace(/^!?\[\[|\]\]$/g, ''))
    if (!path || isHiddenPath(path) || !vault.entries().some((e) => e.kind === 'file' && e.path === path)) {
      warnings.push(`The font "${raw}" isn't a font file in the vault.`)
      return null
    }
    return assetUrl(path)
  }
  const fontUrls = new Map((style?.fonts ?? []).map((f) => [f.file, fontFile(f.file)]))
  if (config.announcement !== undefined || config.popup !== undefined) warnings.push(...checkAnnouncements(config.announcement, config.popup))
  // The bar and popup, unless past their last day. The build allows a day for time zones;
  // announce.js hides them on the reader's own last day, even if nobody publishes again
  const today = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10)
  const announcement = readAnnouncement(config.announcement, today)
  const popup = readPopup(config.popup, today)
  const css =
    (announcement || popup ? announceCss(announcement?.dismissible === false ? null : (announcement?.id ?? null)) : '') +
    (style ? fontFaceCss(style, (f) => fontUrls.get(f) ?? null) + styleCss(style) : '')
  return { style, ...themes, fontUrls, announcement, popup, css }
}
