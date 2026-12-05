import { describe, expect, it } from 'vitest'
import { describeDevice } from './Security.tsx'

describe('signed-in devices', () => {
  it('name the app and system in plain words', () => {
    expect(describeDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36')).toBe('Chrome on Mac')
    expect(describeDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1')).toBe('Safari on iPhone or iPad')
    expect(describeDevice('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Hatch/1.0 Chrome/130 Electron/33.0 Safari/537.36')).toBe('Hatch for desktop on Windows')
    expect(describeDevice('')).toBe('A browser')
  })
})
