import { describe, expect, it } from 'vitest'
import { ALL_ON, FEATURES, featureOfView, featuresOff, heldPlugins, NOTES_ONLY, presetOf, readFeatures } from './features.ts'

describe('feature switches', () => {
  it('starts with everything on, and keeps a feature added later on', () => {
    expect(readFeatures(undefined)).toEqual(ALL_ON)
    expect(readFeatures(['slides'])).toEqual({ ...ALL_ON, slides: false })
    // An id this build doesn't know (from a newer or older one) is ignored
    expect(readFeatures(['slides', 'teleport'])).toEqual({ ...ALL_ON, slides: false })
  })

  it('saves only what is off, and reads it back the same', () => {
    const mix = { ...ALL_ON, ai: false, canvas: false }
    expect(featuresOff(mix)).toEqual(['ai', 'canvas'])
    expect(readFeatures(featuresOff(mix))).toEqual(mix)
  })

  it('names the preset the switches match', () => {
    expect(presetOf(ALL_ON)).toBe('all')
    expect(presetOf(NOTES_ONLY)).toBe('notes')
    expect(presetOf({ ...ALL_ON, publish: false })).toBe('custom')
  })

  it('holds the plugins of features that are off', () => {
    expect(heldPlugins(ALL_ON)).toEqual([])
    expect(heldPlugins({ ...ALL_ON, ai: false, slides: false }).sort()).toEqual(['ai', 'slides'])
    expect(heldPlugins(NOTES_ONLY).sort()).toEqual(FEATURES.flatMap((f) => f.plugins).sort())
  })

  it('knows which screens need a feature', () => {
    expect(featureOfView('Boards/Trip.canvas')).toBe('canvas')
    expect(featureOfView('Reading.base')).toBe('collections')
    expect(featureOfView('/sessions:board')).toBe('sessions')
    expect(featureOfView('/board:Projects')).toBeNull()
    expect(featureOfView('Notes/Plan.md')).toBeNull()
    expect(featureOfView(null)).toBeNull()
  })
})
