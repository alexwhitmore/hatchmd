/** Reads a key's value from its environment variable or file, fresh each time so a rotated key is picked up. */
import { readFileSync } from 'node:fs'
import type { RunnerConfig } from './config.ts'

export function keyReader(config: RunnerConfig, env: NodeJS.ProcessEnv = process.env) {
  return (name: string): string | null => {
    const spec = Object.hasOwn(config.keys, name) ? config.keys[name] : undefined
    if (!spec) return null
    try {
      const value = spec.env ? env[spec.env] : spec.file ? readFileSync(spec.file, 'utf8') : undefined
      return value?.trim() || null
    } catch {
      return null
    }
  }
}
