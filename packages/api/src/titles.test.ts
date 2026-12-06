import { describe, expect, it } from 'vitest'
import { type Route, routes } from './routes.ts'
import { TITLES } from './titles.ts'

describe('route titles', () => {
  it('names every route in a few words, and only routes that exist', () => {
    const ids = (Object.values(routes) as Route[]).map((r) => r.id)
    expect(ids.filter((id) => !TITLES[id])).toEqual([])
    expect(Object.keys(TITLES).filter((id) => !ids.includes(id))).toEqual([])
    expect(Object.values(TITLES).filter((t) => t.length > 28 || t.split(' ').length > 4 || /[.:]$/.test(t))).toEqual([])
  })
})
