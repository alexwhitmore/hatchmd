import { describe, expect, it, vi } from 'vitest'
import { deepLinkAddress, joinAddress, memoryAddress, splitAddress } from './address.ts'
import { parseAsArrayOf, parseAsInteger, parseAsString, parseAsStringLiteral } from './parsers.ts'
import { createUrlState, defineUrlState } from './state.ts'

describe('addresses', () => {
  it('split and join', () => {
    expect(splitAddress('/a/b?x=1#h')).toEqual({ path: '/a/b', query: 'x=1', fragment: 'h' })
    expect(splitAddress('a')).toEqual({ path: '/a', query: '', fragment: '' })
    expect(joinAddress({ path: '/a', query: '', fragment: 'h' })).toBe('/a#h')
  })
  it('take deep links only from our own origins and scheme', () => {
    const opts = { origins: ['https://app.example.com'], schemes: ['hatch'] }
    expect(deepLinkAddress('https://app.example.com/Reading/Red-Rising?panel=outline#ch-1', opts)).toBe('/Reading/Red-Rising?panel=outline#ch-1')
    expect(deepLinkAddress('hatch://open/Reading/Red-Rising', opts)).toBe('/Reading/Red-Rising')
    expect(deepLinkAddress('https://app.example.com/#/note/A.md', opts)).toBe('/note/A.md')
    expect(deepLinkAddress('https://evil.example.com/Reading', opts)).toBeNull()
    expect(deepLinkAddress('hatch://app/index.html', opts)).toBeNull()
    expect(deepLinkAddress('javascript:alert(1)', opts)).toBeNull()
    expect(deepLinkAddress('not a url', opts)).toBeNull()
  })
})

const tick = () =>
  new Promise((r) => {
    setTimeout(r, 0)
  })

describe('createUrlState', () => {
  it('reads typed values with defaults, and leaves other keys alone', async () => {
    const mem = memoryAddress('/Notes/A?e2e&page=x')
    const url = createUrlState(mem)
    const page = parseAsInteger.withDefault(1)
    expect(url.get('page', page)).toBe(1)
    await url.set('page', page, 3)
    expect(mem.read()).toBe('/Notes/A?e2e&page=3')
    await url.set('page', page, 1)
    expect(mem.read()).toBe('/Notes/A?e2e')
  })
  it('batches writes in one tick into one entry, and push wins', async () => {
    const mem = memoryAddress('/')
    const url = createUrlState(mem)
    void url.set('a', parseAsString, 'one')
    void url.set('b', parseAsString, 'two', { history: 'push' })
    const done = url.set('a', parseAsString, (prev) => `${prev}!`)
    expect(url.get('a', parseAsString)).toBe('one!')
    expect(mem.entries).toEqual(['/'])
    await done
    expect(mem.entries).toEqual(['/', '/?a=one!&b=two'])
  })
  it('throttles quick replaces into one write', async () => {
    vi.useFakeTimers()
    try {
      const mem = memoryAddress('/')
      const write = vi.spyOn(mem, 'write')
      const url = createUrlState(mem, { throttleMs: 50 })
      await url.set('q', parseAsString, 'a')
      void url.set('q', parseAsString, 'ab')
      void Promise.resolve().then(() => url.set('q', parseAsString, 'abc'))
      await vi.advanceTimersByTimeAsync(10)
      expect(write).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(60)
      expect(write).toHaveBeenCalledTimes(2)
      expect(mem.read()).toBe('/?q=abc')
    } finally {
      vi.useRealTimers()
    }
  })
  it('hears Back and Forward, and drops writes meant for the old address', async () => {
    const mem = memoryAddress('/')
    const url = createUrlState(mem)
    await url.set('tab', parseAsString, 'one', { history: 'push' })
    const heard = vi.fn()
    url.subscribe(heard)
    void url.set('tab', parseAsString, 'two')
    mem.go(-1)
    await tick()
    expect(heard).toHaveBeenCalled()
    expect(url.get('tab', parseAsString)).toBeNull()
    expect(mem.entries).toEqual(['/', '/?tab=one'])
  })
  it('forgets a push and settles its promise when the address moves under it', async () => {
    vi.useFakeTimers()
    try {
      const mem = memoryAddress('/')
      const url = createUrlState(mem, { throttleMs: 50 })
      await url.set('q', parseAsString, 'a', { history: 'push' })
      const late = url.set('q', parseAsString, 'b')
      void url.set('x', parseAsString, 'y', { history: 'push' })
      mem.go(-1)
      // The dropped write's promise settles, with nothing written
      await late
      expect(mem.entries).toEqual(['/', '/?q=a'])
      // And the next plain write is a replace, not a leftover push
      void url.set('q', parseAsString, 'd')
      await vi.advanceTimersByTimeAsync(60)
      expect(mem.entries).toEqual(['/?q=d', '/?q=a'])
    } finally {
      vi.useRealTimers()
    }
  })
  it('sends a push at once, even while a replace waits on the throttle', async () => {
    vi.useFakeTimers()
    try {
      const mem = memoryAddress('/')
      const url = createUrlState(mem, { throttleMs: 50 })
      await url.set('q', parseAsString, 'a')
      void url.set('q', parseAsString, 'ab')
      await vi.advanceTimersByTimeAsync(1)
      await url.set('tab', parseAsString, 'two', { history: 'push' })
      expect(mem.entries).toEqual(['/?q=a', '/?q=ab&tab=two'])
    } finally {
      vi.useRealTimers()
    }
  })
  it('keeps colons and commas readable', async () => {
    const mem = memoryAddress('/')
    const url = createUrlState(mem)
    await url.set('tags', parseAsArrayOf(parseAsString), ['ai:chat', 'a b'])
    expect(mem.read()).toBe('/?tags=ai:chat,a%20b')
    expect(url.get('tags', parseAsArrayOf(parseAsString))).toEqual(['ai:chat', 'a b'])
  })
})

describe('defineUrlState', () => {
  const filters = defineUrlState({
    view: parseAsStringLiteral(['list', 'board']).withDefault('list'),
    page: parseAsInteger.withDefault(1),
    q: parseAsString,
  })
  it('reads a whole schema, typed', () => {
    expect(filters.read('view=board&page=nope&other=1')).toEqual({ view: 'board', page: 1, q: null })
  })
  it('writes only its own keys, in place', () => {
    expect(filters.write('e2e&view=board&x=1', { view: 'list', q: 'cabin stove' })).toBe('e2e&x=1&q=cabin%20stove')
    expect(filters.write('', { page: 2 }, { clearOnDefault: false })).toBe('page=2')
  })
  it('writes many keys as one entry through the state', async () => {
    const mem = memoryAddress('/')
    const url = createUrlState(mem)
    await url.setAll(filters.schema, { view: 'board', page: 4 }, { history: 'push' })
    expect(mem.entries).toEqual(['/', '/?view=board&page=4'])
  })
})
