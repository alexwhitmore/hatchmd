import { FEATURES, type FeaturePreset, NOTES_ONLY, ALL_ON, presetOf } from '../../features.ts'
import { useAppState, useStore } from '../../store.ts'
import { Icon } from '../Icon.tsx'
import { Button, Segmented, Switch } from '../ui.tsx'
import { Row } from './Row.tsx'

// -- Features -------------------------------------------------------------------------------

/** Whole areas of Hatch, on or off: a plain notes app, everything, or anything between */
export function FeatureSettings() {
  const store = useStore()
  const features = useAppState((s) => s.features)
  const preset = presetOf(features)
  const options: { value: FeaturePreset; label: string }[] = [
    { value: 'notes', label: 'Notes only' },
    { value: 'all', label: 'Everything' },
    // Shown only while the switches match neither, so it never reads as a choice that does something
    ...(preset === 'custom' ? [{ value: 'custom' as const, label: 'Your mix' }] : []),
  ]
  return (
    <>
      <p className="h-settings-intro">
        Turn off what you don't use and it leaves Hatch: its menus, commands, panels and settings. Your notes and files stay as they are, and come back the moment you turn it on again.
      </p>
      <Row
        label="Start from"
        description="Notes only keeps writing, links, tags, search and daily notes."
        control={<Segmented label="Start from" value={preset} options={options} onChange={(v) => v !== 'custom' && store.features.set(v === 'notes' ? NOTES_ONLY : ALL_ON)} />}
      />
      <div className="h-plugin-list h-features-list">
        {FEATURES.map((f) => (
          <div key={f.id} className="h-plugin-row">
            <span className="h-plugin-icon" aria-hidden>
              <Icon name={f.icon} size={16} />
            </span>
            <div className="h-plugin-text">
              <div className="h-plugin-name">{f.title}</div>
              <p className="h-setting-desc" id={`h-feature-${f.id}-desc`}>
                {f.description}
              </p>
            </div>
            <Switch label={f.title} describedBy={`h-feature-${f.id}-desc`} checked={features[f.id]} onChange={(on) => store.features.set({ [f.id]: on })} />
          </div>
        ))}
      </div>
      <Row
        label="Smaller pieces"
        description="The outline, graph, comments, version history and more each have a switch in Plugins."
        control={
          <Button size="sm" onClick={() => store.openSettings('plugins')}>
            Open Plugins
          </Button>
        }
      />
    </>
  )
}
