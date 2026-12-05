// Seeded random inputs for the round-trip fuzz tests (here and in @hatch/yaml).
// Not part of the package's API: tests import it by path.

/** mulberry32: small, fast, and spreads inputs well enough */
function rng(seed: number) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (n: number) => Math.floor(next() * n)
  const pick = <T>(list: readonly T[]): T => list[int(list.length)] as T
  return { next, int, pick }
}
export type Rng = ReturnType<typeof rng>

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}

/** HATCH_FUZZ_SEED runs one seed, HATCH_FUZZ_RUNS sets how many (400 by default) */
function seeds(): number[] {
  if (env.HATCH_FUZZ_SEED) return [Number(env.HATCH_FUZZ_SEED)]
  return Array.from({ length: Number(env.HATCH_FUZZ_RUNS ?? 400) }, (_, i) => i + 1)
}

/** Run `test` on an input made from every seed. A failure names the seed and the input */
export function forAll<T>(make: (r: Rng) => T, test: (input: T) => void) {
  for (const seed of seeds()) {
    const input = make(rng(seed))
    try {
      test(input)
    } catch (error) {
      throw new Error(`Seed ${seed} fails (rerun with HATCH_FUZZ_SEED=${seed}). Input:\n${JSON.stringify(input)}\n${(error as Error).message}`, { cause: error })
    }
  }
}
