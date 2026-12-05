import { describe, expect, it } from 'vitest'
import { checkStyle } from './siteStyle.ts'
import { fontFor, styleFromMeasure, toHex } from './styleMeasure.ts'

const base = {
  viewport: 1280,
  bg: 'rgb(255, 255, 255)',
  text: 'rgb(9, 9, 11)',
  link: 'rgb(9, 9, 11)',
  linkUnderline: true,
  bodyFamily: '"Schibsted Grotesk", sans-serif',
  bodySize: 14,
  bodyLine: 20,
  colLeft: 96,
  colWidth: 416,
  h1: null,
  h2: { size: 16, weight: 500 },
  headerSticky: false,
}

describe('a starting style from a measured page', () => {
  it('reads colors and fonts', () => {
    expect(toHex('rgb(9, 9, 11)')).toBe('#09090b')
    expect(toHex('rgba(0, 0, 0, 0)')).toBeNull()
    expect(fontFor('"Iowan Old Style", serif')).toEqual({ font: 'book', exact: true })
    expect(fontFor('Georgia, serif').font).toBe('serif')
    expect(fontFor('Geist, "Geist Fallback", sans-serif')).toEqual({ font: 'sans', exact: false })
    expect(fontFor('"JetBrains Mono", monospace').font).toBe('mono')
  })

  it('maps a small left-hand column to settings that pass the checker, naming what it can’t carry', () => {
    const { style, notes } = styleFromMeasure(base)
    expect(style).toMatchObject({ size: 14, leading: 1.43, width: 416, align: 'left', scale: 1.14, headingWeight: 500, links: 'underline', header: 'plain' })
    expect(style.colors).toEqual({ light: { bg: '#ffffff', text: '#09090b', accent: '#09090b' } })
    expect(checkStyle(undefined, style)).toEqual([])
    expect(notes[0]).toContain('Schibsted Grotesk')
    expect(notes.at(-1)).toContain('same in dark mode')
  })

  it('takes a dark mode, centers a centered column and keeps values in range', () => {
    const { style } = styleFromMeasure({ ...base, colLeft: 340, colWidth: 600, bodySize: 30, dark: { bg: 'rgb(27, 26, 25)', text: 'rgb(232, 229, 223)', link: null } })
    expect([style.align, style.size, style.width]).toEqual(['center', 22, 600])
    expect(style.colors?.dark).toEqual({ bg: '#1b1a19', text: '#e8e5df', accent: '#e8e5df' })
    // A page that is dark from the start is its dark palette
    expect(styleFromMeasure({ ...base, bg: 'rgb(28, 28, 28)', text: 'rgb(243, 244, 246)' }).style.colors).toEqual({ dark: { bg: '#1c1c1c', text: '#f3f4f6', accent: '#09090b' } })
  })
  it('says when the column width is only a guess', () => {
    const { notes } = styleFromMeasure({ ...base, colWidth: 303, colGuess: true })
    expect(notes.some((n) => n.includes('is a guess. Measure a post instead.'))).toBe(true)
    expect(notes.some((n) => n.includes('the closest Hatch takes'))).toBe(false)
  })
})
