import { describe, expect, it, vi } from 'vitest'
import { createSchedule } from './schedule.ts'
import { testApp } from './testing.ts'
import { createSyncStore } from './sync.ts'

describe('the schedule', () => {
  it('runs a task by name, and a failing one is reported and runs again next time', async () => {
    const capture = vi.fn()
    const s = createSchedule({ capture } as never)
    let runs = 0
    s.every(1000, 'flaky', () => {
      runs++
      if (runs === 1) throw new Error('disk busy')
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await s.run('flaky')
    await s.run('flaky')
    expect(runs).toBe(2)
    expect(capture).toHaveBeenCalledOnce()
    expect(capture.mock.calls[0]![1]).toMatchObject({ mechanism: 'schedule', tags: { task: 'flaky' } })
    await expect(s.run('missing')).rejects.toThrow(/No scheduled task/)
    expect(() => s.every(1000, 'flaky', () => {})).toThrow(/Two scheduled tasks/)
  })

  it('holds every feature sweep, so none starts a timer of its own', async () => {
    const t = await testApp(({ db, blobs }) => ({ sync: createSyncStore(db, blobs) }))
    expect(t.schedule.names()).toEqual(expect.arrayContaining(['invites sweep', 'live idle check']))
  })
})
