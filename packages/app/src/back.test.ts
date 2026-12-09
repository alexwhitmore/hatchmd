import { describe, expect, it } from 'vitest'
import { backTarget, type BackLayers } from './back.ts'

const phone: BackLayers = {
  floating: false,
  settingsPage: false,
  dialog: false,
  panel: false,
  sidebar: false,
  peek: false,
  history: false,
  narrow: true,
}

describe('backTarget', () => {
  it('closes the top layer first', () => {
    expect(backTarget({ ...phone, floating: true, dialog: true, sidebar: true, history: true })).toBe('floating')
    expect(backTarget({ ...phone, settingsPage: true, dialog: true })).toBe('settings')
    expect(backTarget({ ...phone, dialog: true, panel: true, sidebar: true })).toBe('dialog')
    expect(backTarget({ ...phone, panel: true, sidebar: true, peek: true })).toBe('panel')
    expect(backTarget({ ...phone, sidebar: true, peek: true, history: true })).toBe('sidebar')
    expect(backTarget({ ...phone, peek: true, history: true })).toBe('peek')
    expect(backTarget({ ...phone, history: true })).toBe('history')
    expect(backTarget(phone)).toBe('exit')
  })
  it('leaves the sidebar and the panel alone on a wide window', () => {
    const wide = { ...phone, narrow: false, sidebar: true, panel: true, history: true }
    expect(backTarget(wide)).toBe('history')
    expect(backTarget({ ...wide, history: false })).toBe('exit')
  })
})
