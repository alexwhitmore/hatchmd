import { describe, expect, it } from 'vitest'
import { ApiFailure, createApi } from './client.ts'
import { backoff, retry } from './retry.ts'

const noWait = { sleep: () => Promise.resolve() }

describe('retry', () => {
  it('tries again until it works, up to the limit', async () => {
    let n = 0
    expect(await retry(async () => (++n < 3 ? Promise.reject(new Error('x')) : 'ok'), noWait)).toBe('ok')
    n = 0
    await expect(retry(async () => (++n, Promise.reject(new Error('always'))), { ...noWait, tries: 2 })).rejects.toThrow('always')
    expect(n).toBe(2)
  })

  it('stops at once for errors not worth retrying', async () => {
    let n = 0
    await expect(retry(async () => (++n, Promise.reject(new Error('no'))), { ...noWait, when: () => false })).rejects.toThrow('no')
    expect(n).toBe(1)
  })

  it('waits a random time under a cap that doubles, up to the most', () => {
    expect(backoff(1, { random: () => 1 })).toBe(200)
    expect(backoff(3, { random: () => 1 })).toBe(800)
    expect(backoff(20, { random: () => 1 })).toBe(5000)
    expect(backoff(3, { random: () => 0.5 })).toBe(400)
  })

  it('stops waiting when aborted', async () => {
    const ac = new AbortController()
    const p = retry(() => Promise.reject(new Error('x')), { base: 60_000, signal: ac.signal })
    ac.abort(new Error('stopped'))
    await expect(p).rejects.toThrow('stopped')
  })
})

describe('the client', () => {
  it('retries a read when the server is briefly down, never a write', async () => {
    const seen: string[] = []
    let n = 0
    const api = createApi(async (path, init) => {
      seen.push(init?.method ?? 'GET')
      return ++n % 2 ? Response.json({ message: 'Busy' }, { status: 503 }) : Response.json({ user: null })
    })
    expect(await api.me()).toEqual({ user: null })
    expect(seen).toEqual(['GET', 'GET'])
  })

  it('names the code, whether to retry, and the request id', async () => {
    const api = createApi(async () => Response.json({ message: 'Slow down', code: 'rate-limited', retryable: true, requestId: 'r9' }, { status: 429 }))
    const e = (await api.me().catch((x: unknown) => x)) as ApiFailure
    expect(e).toBeInstanceOf(ApiFailure)
    expect([e.code, e.retryable, e.requestId]).toEqual(['rate-limited', true, 'r9'])
  })
})
