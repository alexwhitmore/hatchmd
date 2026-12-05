import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { preloadable } from './preloadable.ts'

const Hello = ({ name }: { name: string }) => createElement('p', null, `Hello ${name}`)

describe('preloadable', () => {
  it('loads once however often preload is called', async () => {
    let calls = 0
    const View = preloadable(async () => {
      calls++
      return Hello
    })
    expect(View.loaded()).toBe(false)
    await Promise.all([View.preload(), View.preload(), View.preload()])
    expect(calls).toBe(1)
    expect(View.loaded()).toBe(true)
  })

  it('draws straight away once preloaded, with no suspense', async () => {
    const View = preloadable(async () => Hello)
    await View.preload()
    // renderToStaticMarkup throws on a component that suspends
    expect(renderToStaticMarkup(createElement(View, { name: 'Ada' }))).toBe('<p>Hello Ada</p>')
  })

  it('tries again after a failed load', async () => {
    let fail = true
    const View = preloadable(async () => {
      if (fail) throw new Error('chunk failed')
      return Hello
    })
    await expect(View.preload()).rejects.toThrow('chunk failed')
    fail = false
    await View.preload()
    expect(View.loaded()).toBe(true)
  })
})

describe('preloadable after a failed load', () => {
  it('lets the error reach React once instead of loading again on every render', async () => {
    const { Suspense } = await import('react')
    const { renderToReadableStream } = await import('react-dom/server')
    let calls = 0
    const View = preloadable<{ name: string }>(async () => {
      calls++
      throw new Error('chunk failed')
    })
    await expect(View.preload()).rejects.toThrow('chunk failed')
    const errors: unknown[] = []
    const stream = await renderToReadableStream(createElement(Suspense, { fallback: 'loading' }, createElement(View, { name: 'Ada' })), { onError: (e) => void errors.push(e) })
    await stream.allReady
    expect(calls).toBe(1)
    expect(String(errors[0])).toContain('chunk failed')
  })
})
