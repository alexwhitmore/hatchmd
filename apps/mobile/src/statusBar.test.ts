import { describe, expect, it } from 'vitest'
import { syncStatusBar, type StatusBarApi } from './statusBar.ts'

function capture() {
  const calls: { style?: string; color?: string } = {}
  const api: StatusBarApi = {
    setStyle(style) {
      calls.style = style
    },
    setBackgroundColor(color) {
      calls.color = color
    },
  }
  return { calls, api }
}

describe('syncStatusBar', () => {
  it('uses light icons and the page hex on a dark theme', () => {
    const { calls, api } = capture()
    expect(syncStatusBar('dark', '#0e0e0e', api)).toBe('#0e0e0e')
    expect(calls).toEqual({ style: 'DARK', color: '#0e0e0e' })
  })
  it('uses dark icons and turns rgb() into hex on a light theme', () => {
    const { calls, api } = capture()
    expect(syncStatusBar('light', 'rgb(255, 255, 255)', api)).toBe('#ffffff')
    expect(calls).toEqual({ style: 'LIGHT', color: '#ffffff' })
  })
  it('keeps the icon style when the color cannot be sent, and falls back to theme-color', () => {
    const bad = capture()
    expect(syncStatusBar('dark', 'not-a-color', bad.api)).toBeNull()
    expect(bad.calls).toEqual({ style: 'DARK' })
    const fallback = capture()
    expect(syncStatusBar('light', 'not-a-color', fallback.api, '#112233')).toBe('#112233')
    expect(fallback.calls).toEqual({ style: 'LIGHT', color: '#112233' })
  })
})
