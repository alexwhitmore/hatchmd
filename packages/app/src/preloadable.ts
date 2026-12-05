import { type ComponentType, createElement, use } from 'react'

/**
 * A component whose code loads on demand, like React.lazy, but with a
 * `preload()` to call early (on hover, focus, idle). Once the code is in, the
 * component draws straight away. React.lazy still suspends once on its first
 * render even when the module is already downloaded, and React can hold that
 * fallback for up to 300 ms. This only suspends when the code really isn't
 * here yet.
 */
export type Preloadable<P extends object> = ComponentType<P> & {
  /** Start loading the code. Safe to call often: it loads once. */
  preload: () => Promise<ComponentType<P>>
  /** Whether the code is in, so drawing won't suspend */
  loaded: () => boolean
}

export function preloadable<P extends object>(load: () => Promise<ComponentType<P>>): Preloadable<P> {
  let Loaded: ComponentType<P> | undefined
  let pending: Promise<ComponentType<P>> | undefined
  let failed = false
  // The promise says how it ended (as React's own thenables do), so use() reads a loaded one
  // straight away instead of suspending
  type Tracked = Promise<ComponentType<P>> & { status?: 'fulfilled' | 'rejected'; value?: ComponentType<P>; reason?: unknown }
  const start = () => {
    const p: Tracked = load().then(
      (C) => {
        p.status = 'fulfilled'
        p.value = C
        return (Loaded = C)
      },
      (error: unknown) => {
        failed = true
        p.status = 'rejected'
        p.reason = error
        throw error
      },
    )
    return (pending = p)
  }
  // Drawing keeps a failed load, so the error reaches the nearest error boundary once instead of loading in a loop
  const current = () => pending ?? start()
  // A later preload (the next hover, a retry) tries a failed chunk again: offline, or a deploy in between
  const preload = () => {
    if (!failed) return current()
    failed = false
    return start()
  }
  function Component(props: P) {
    // Always use(), never only sometimes: React complains when a render that suspended
    // finishes without the use() call it suspended on
    const C = use(current())
    return createElement(C, props)
  }
  return Object.assign(Component, { preload, loaded: () => Loaded !== undefined })
}

/** A view's code with the styles that load alongside it (styles/views/): ready once both are, so it never draws unstyled */
export const withStyles = <T>(code: Promise<T>, styles: Promise<unknown>): Promise<T> => Promise.all([code, styles]).then(([m]) => m)
