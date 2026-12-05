import { describe, expect, it, vi } from 'vitest'
import { clock } from './clock.ts'
import { createQueue } from './queue.ts'
import { testApp } from './testing.ts'

describe('the job queue', () => {
  it('keeps jobs in the database, so a restarted server finishes them', async () => {
    const { db } = await testApp()
    const before = createQueue(db)
    before.push('greet', { name: 'Sam' })
    // The process ends before the job runs. The next one handles it.
    const after = createQueue(db)
    const seen: string[] = []
    after.handle<{ name: string }>('greet', (p) => void seen.push(p.name))
    expect(await after.work()).toBe(1)
    expect(seen).toEqual(['Sam'])
    expect(await after.work()).toBe(0)
  })

  it('retries a failing job later, waiting longer each time, then keeps it as failed', async () => {
    const { db } = await testApp()
    clock.freeze()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const q = createQueue(db)
    let runs = 0
    q.handle(
      'flaky',
      () => {
        runs++
        throw new Error('provider down')
      },
      { tries: 3, backoff: 60_000 },
    )
    q.push('flaky', {})
    await q.work()
    expect(runs).toBe(1)
    // Not due yet
    clock.travel(59_000)
    await q.work()
    expect(runs).toBe(1)
    clock.travel(1000)
    await q.work()
    expect(runs).toBe(2)
    // Twice the wait the second time
    clock.travel(60_000)
    await q.work()
    expect(runs).toBe(2)
    clock.travel(60_000)
    await q.work()
    expect(runs).toBe(3)
    clock.travel(clock.days(1))
    await q.work()
    expect(runs).toBe(3)
    expect(q.failed()).toMatchObject([{ kind: 'flaky', error: 'provider down' }])
  })

  it('waits for a delayed job, and runs jobs pushed while it works', async () => {
    const { db } = await testApp()
    clock.freeze()
    const q = createQueue(db)
    const order: string[] = []
    q.handle<string>('step', (p) => {
      order.push(p)
      if (p === 'first') q.push('step', 'second')
    })
    q.push('step', 'later', { delay: 1000 })
    q.push('step', 'first')
    await q.work()
    expect(order).toEqual(['first', 'second'])
    clock.travel(1000)
    await q.work()
    expect(order).toEqual(['first', 'second', 'later'])
  })
})
