// Benchmarks for large vaults. Run: npx tsx bench/vault.bench.ts
import { notePath, testVault } from '../packages/vault/src/testing.ts'

const N = Number(process.env.N ?? 5000)
const rnd = (n: number) => Math.floor(Math.random() * n)

const time = async <T>(label: string, fn: () => T | Promise<T>, runs = 1) => {
  const t = performance.now()
  let r!: T
  for (let i = 0; i < runs; i++) r = await fn()
  const ms = (performance.now() - t) / runs
  console.log(`${label.padEnd(36)} ${ms.toFixed(2)} ms`)
  return r
}

const { vault } = await time(`open + index ${N} notes`, () => testVault({ notes: N, folders: 40, links: 5, words: 30, tasks: 1, tags: 26 }))
await time('first search (builds the index)', () => vault.search('kilo'))
await time('search "kilo lima" (avg of 50)', () => vault.search('kilo lima'), 50)
await time('search "note 42" (avg of 50)', () => vault.search('note 42'), 50)
await time('backlinks (avg of 50)', () => vault.backlinks(notePath(rnd(N), 40)), 50)
await time('resolveLink by name (avg of 1000)', () => vault.resolveLink(`Note ${rnd(N)}`), 1000)
await time('tree (avg of 20)', () => vault.tree(), 20)
await time('write one note (avg of 50)', () => vault.write('Area 1/Topic 1/Note 1.md', '# changed [[Note 2]]\n'), 50)
await time('tags (avg of 20)', () => vault.tags(), 20)
