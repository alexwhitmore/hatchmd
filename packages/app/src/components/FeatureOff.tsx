import { featureDef, type FeatureId } from '../features.ts'
import { useAppState, useStore } from '../store.ts'

/**
 * What a screen of a feature turned off shows in its place: a canvas or collection file, or
 * agent sessions from an old link. The file is still in the vault, untouched. One press turns the
 * feature back on and the screen draws where this was.
 */
export function FeatureOff({ feature }: { feature: FeatureId }) {
  const store = useStore()
  const canBack = useAppState((s) => s.back.length > 0)
  const def = featureDef(feature)
  return (
    <div className="h-notfound h-feature-off" role="status">
      <h1>{def.title} is turned off</h1>
      <p>{feature === 'sessions' ? 'Agent sessions is off on this device.' : 'This file is still in your vault, as it was. Turn the feature on to open it here.'}</p>
      <div className="h-row-actions">
        <button type="button" className="h-btn primary" onClick={() => store.features.set({ [feature]: true })}>
          Turn it on
        </button>
        <button type="button" className="h-btn" onClick={() => store.openSettings('features')}>
          Feature settings
        </button>
        {canBack && (
          <button type="button" className="h-btn" onClick={() => store.goBack()}>
            Go back
          </button>
        )}
      </div>
    </div>
  )
}
