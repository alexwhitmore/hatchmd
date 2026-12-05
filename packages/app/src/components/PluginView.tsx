import { parseViewPath } from '@hatch/plugin-api'
import { useExternal } from '../storeContext.ts'
import { useAppState, useStore } from '../store.ts'
import { Button, DomSlot } from './ui.tsx'

/** The registered view an activePath points at, if its plugin is on and added it */
function useView(path: string | null) {
  const store = useStore()
  const all = useExternal(store.plugins.views, store.plugins.views.all)
  const place = parseViewPath(path)
  return { place, view: place ? all.find((v) => v.pluginId === place.pluginId && v.id === place.id) : undefined }
}

/** The title of the plugin view that's open, for the window title. Undefined when none is */
export function usePluginViewTitle(path: string | null): string | undefined {
  return useView(path).view?.title
}

/**
 * A plugin's own screen in the main area (`ctx.ui.addView`). It draws into an element that
 * fills the main area. When the plugin is off (or hasn't started yet), a page says so.
 */
export function PluginView({ path }: { path: string }) {
  const store = useStore()
  const canBack = useAppState((s) => s.back.length > 0)
  const { place, view } = useView(path)
  if (!view || !place) {
    const plugin = store.plugins.list().find((p) => p.manifest.id === place?.pluginId)
    return (
      <div className="h-notfound" role="status">
        <h1>{plugin ? `${plugin.manifest.name} is turned off` : 'This view is from a plugin that isn’t here'}</h1>
        <p>{plugin ? 'Turn the plugin on to open this here.' : 'Add the plugin to this vault and turn it on to open this here.'}</p>
        <div className="h-row-actions">
          <Button variant="primary" onClick={() => store.openSettings('plugins')}>
            Plugin settings
          </Button>
          {canBack && <Button onClick={() => store.goBack()}>Go back</Button>}
        </div>
      </div>
    )
  }
  return (
    <section className="h-plugin-view" aria-label={view.title}>
      <DomSlot className="h-plugin-view-body" render={(el) => view.render(el, { arg: place.arg })} deps={[view, place.arg]} />
    </section>
  )
}
