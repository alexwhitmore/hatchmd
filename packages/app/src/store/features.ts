import { hideSlashItems } from '@hatch/editor'
import { FEATURES_KEY, type FeatureId, type Features, featuresOff, heldPlugins } from '../features.ts'
import type { Store } from '../store.ts'

/** The `/` menu items of features turned off */
const slashHidden = (f: Features) => [...(f.collections ? [] : ['collection']), ...(f.publish ? [] : ['agents', 'humans'])]

/** Feature switches (Settings, Features): whole areas turned on or off. See features.ts and docs/features.md */
export class FeatureSwitches {
  constructor(private store: Store) {
    // Plugins that belong to a feature turned off never start
    void store.plugins.hold(heldPlugins(store.state.features))
    hideSlashItems(slashHidden(store.state.features))
    // The panel kept on this device may be one of a feature now off
    if (!this.shows(store.state.panel)) store.set({ panel: null })
    this.forgetPanel()
  }

  /** The panel, or null when it belongs to a feature turned off (an old link, the panel kept on this device) */
  shows(panel: string | null | undefined): panel is string {
    return !!panel && !this.store.plugins.isHeld(panel.split(':')[0]!)
  }
  /** Forget the panel kept on this device when it belongs to a feature turned off */
  private forgetPanel() {
    const saved = this.store.platform.settings.get<string | null>('panel', null)
    if (saved && !this.shows(saved)) this.store.platform.settings.set('panel', null)
  }

  /** Is this feature on? */
  on(id: FeatureId): boolean {
    return this.store.state.features[id]
  }

  /** Turn features on or off. What a feature turned off showed goes away at once, and its plugins stop */
  set(patch: Partial<Features>) {
    const { store } = this
    const features = { ...store.state.features, ...patch }
    store.platform.settings.set(FEATURES_KEY, featuresOff(features))
    const held = new Set(heldPlugins(features))
    const panelGone = !!store.state.panel && held.has(store.state.panel.split(':')[0]!)
    // A turn in progress stops, and local agents close: nothing keeps writing with no chat on screen to stop it
    if (store.state.features.ai && !features.ai) store.ai.turnOff()
    hideSlashItems(slashHidden(features))
    // Notes draw collections (```base) with the app's own code: editors build again to draw them, or their source
    const rebuild = features.collections !== store.state.features.collections ? { extensionsVersion: store.state.extensionsVersion + 1 } : {}
    store.set({ features, ...rebuild, ...(panelGone ? { panel: null } : {}), ...(!features.slides ? { presenting: null } : {}) })
    void store.plugins.hold(held).then(() => this.forgetPanel())
  }
}
