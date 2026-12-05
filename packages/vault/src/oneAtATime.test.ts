import { describe, expect, it } from 'vitest'
import { oneAtATime } from './oneAtATime.ts'

describe('oneAtATime', () => {
  it('runs one call at a time, and many asks meanwhile as one more run', async () => {
    let runs = 0
    let open = 0
    let most = 0
    const release: (() => void)[] = []
    const run = oneAtATime(async () => {
      runs++
      most = Math.max(most, ++open)
      await new Promise<void>((r) => {
        release.push(r)
      })
      open--
    })
    const first = run()
    const waiting = [run(), run(), run()]
    expect(runs).toBe(1)
    release.shift()!()
    await first
    await new Promise((r) => {
      setTimeout(r, 0)
    })
    expect(runs).toBe(2)
    release.shift()!()
    await Promise.all(waiting)
    expect([runs, most]).toEqual([2, 1])
  })

  it('keeps going after a run fails', async () => {
    let n = 0
    const run = oneAtATime(async () => {
      if (++n === 1) throw new Error('disk')
    })
    await run()
    await run()
    expect(n).toBe(2)
  })
})
