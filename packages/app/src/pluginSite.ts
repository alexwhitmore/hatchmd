import type { PluginHost } from '@hatch/plugin-api'
import type { OwnTemplate, TemplateId } from '@hatch/publish'

/**
 * What plugins with the `site` permission bring to sites, for every site build: their
 * components and looks. Both are data, checked where they're used (readComponents,
 * pluginLooks) against the vault's own, which win on a name or id both use
 */
export function pluginSite(plugins: Pick<PluginHost, 'components' | 'looks'>): { components: { name: string; source: string }[]; looks: OwnTemplate[] } {
  return {
    components: plugins.components.all().map((c) => ({ name: c.name, source: c.source })),
    looks: plugins.looks.all().map((l) => ({ id: l.id, name: l.name, help: l.help ?? '', ...(l.base ? { base: l.base as TemplateId } : {}), style: l.style as OwnTemplate['style'] })),
  }
}
