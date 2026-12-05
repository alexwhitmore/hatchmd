import type { IconName } from './components/Icon.tsx'
import { SESSIONS } from './views.ts'

/**
 * Feature switches: whole areas of Hatch a person can turn off, for a plain notes app, or leave on
 * for everything. Settings, Features shows them. Turning one off takes away its screens, menus,
 * commands, panels and settings page, and its code is never fetched. Files in the vault stay as
 * they are: a canvas or collection opens on a page that says the feature is off.
 *
 * The choice is kept on this device, like which plugins are on (`features:off` holds the ones
 * turned off, so a feature added later starts on). See docs/features.md.
 */

export type FeatureId = 'ai' | 'sessions' | 'publish' | 'slides' | 'canvas' | 'collections'

export interface FeatureDef {
  id: FeatureId
  title: string
  /** What turning it on gives you, in a line */
  description: string
  icon: IconName
  /** Built-in plugins that belong to it: they stay off while it's off */
  plugins: readonly string[]
}

export const FEATURES: readonly FeatureDef[] = [
  {
    id: 'ai',
    title: 'AI chat',
    description: 'Chat about your notes with a model or a coding agent, review the changes it proposes, and send a note to the AI apps you use.',
    icon: 'chat',
    plugins: ['ai'],
  },
  { id: 'sessions', title: 'Agent sessions', description: 'What coding agents on this computer did: a board, search, corrections and usage.', icon: 'board', plugins: [] },
  { id: 'publish', title: 'Publishing', description: 'Turn notes into sites, with forms, email updates and job applications.', icon: 'open', plugins: ['site-page'] },
  { id: 'slides', title: 'Slides', description: 'Present a note as slides, and export them as PowerPoint or PDF.', icon: 'presentation', plugins: ['slides'] },
  { id: 'canvas', title: 'Canvas', description: 'Boards of cards, notes and pictures you arrange freely.', icon: 'canvas', plugins: [] },
  { id: 'collections', title: 'Collections', description: 'Notes as tables, boards and calendars you can sort and filter.', icon: 'base', plugins: [] },
]

export type Features = Record<FeatureId, boolean>

const IDS = FEATURES.map((f) => f.id)

export const ALL_ON: Features = Object.fromEntries(IDS.map((id) => [id, true])) as Features
export const NOTES_ONLY: Features = Object.fromEntries(IDS.map((id) => [id, false])) as Features

/** The device setting that holds the features turned off */
export const FEATURES_KEY = 'features:off'

/** Features from the saved list of the ones turned off. Anything not listed is on */
export function readFeatures(off: unknown): Features {
  const list = Array.isArray(off) ? off : []
  return Object.fromEntries(IDS.map((id) => [id, !list.includes(id)])) as Features
}

/** What to save: the features turned off */
export const featuresOff = (f: Features): FeatureId[] => IDS.filter((id) => !f[id])

export type FeaturePreset = 'notes' | 'all' | 'custom'

/** Which preset these switches match */
export function presetOf(f: Features): FeaturePreset {
  const on = IDS.filter((id) => f[id]).length
  return on === IDS.length ? 'all' : on === 0 ? 'notes' : 'custom'
}

/** Built-in plugins that stay off because their feature is off */
export const heldPlugins = (f: Features): string[] => FEATURES.flatMap((d) => (f[d.id] ? [] : d.plugins))

/** The feature a screen in the main area needs: a canvas, a collection, agent sessions. A folder as a board needs none */
export function featureOfView(path: string | null | undefined): FeatureId | null {
  if (!path) return null
  if (path.endsWith('.canvas')) return 'canvas'
  if (path.endsWith('.base')) return 'collections'
  if (path.startsWith(SESSIONS)) return 'sessions'
  return null
}

export const featureDef = (id: FeatureId): FeatureDef => FEATURES.find((f) => f.id === id)!
