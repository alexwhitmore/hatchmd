import { readFileSync } from 'node:fs'
import { registryItemSchema, registrySchema } from 'shadcn/schema'
import { describe, expect, it } from 'vitest'
import { toScope } from './scope.ts'

const here = (p: string) => new URL(`../${p}`, import.meta.url)
const read = (p: string) => readFileSync(here(p), 'utf8')
const registry = JSON.parse(read('registry.json')) as {
  items: { name: string; dependencies?: string[]; registryDependencies?: string[]; files: { path: string; target: string }[] }[]
}
const built = (name: string) => JSON.parse(read(`../web/public/r/${name}.json`)) as { files: { path: string; content: string }[] }

/** The shadcn CLI version this repo builds with. Every documented `shadcn add` names it, so a new shadcn release can't change what people get. */
const shadcn = (JSON.parse(read('package.json')) as { devDependencies: { shadcn: string } }).devDependencies.shadcn
/** Packages every shadcn project already has */
const given = new Set(['react', 'react-dom'])
/** `@scope/name/sub` is `@scope/name`, `name/sub` is `name` */
const packageOf = (spec: string) =>
  spec
    .split('/')
    .slice(0, spec.startsWith('@') ? 2 : 1)
    .join('/')
const importsOf = (code: string) => [...code.matchAll(/^\s*(?:import|export)\b[^'"]*?from\s+'([^']+)'|^\s*import\s+'([^']+)'/gm)].map((m) => (m[1] ?? m[2])!)

describe('the shadcn registry', () => {
  it('is built: what the web app serves at /r matches the components here', () => {
    for (const item of registry.items)
      for (const f of item.files) expect(built(item.name).files.find((b) => b.path === f.path)?.content, `${item.name}: ${f.path}. Run pnpm --filter @hatch/registry build`).toBe(toScope(read(f.path)))
  })

  it('serves items the shadcn CLI accepts', () => {
    expect(registrySchema.safeParse(JSON.parse(read('../web/public/r/registry.json'))).error).toBeUndefined()
    for (const item of registry.items) expect(registryItemSchema.safeParse(built(item.name)).error, item.name).toBeUndefined()
  })

  it('lists every package an item imports, ships every file it imports, and names items it needs by their @hatch name', () => {
    const names = new Set(registry.items.map((i) => i.name))
    for (const item of registry.items) {
      const shipped = new Set(item.files.map((f) => f.path.replace(/\.tsx?$/, '')))
      for (const f of item.files) {
        const specs = importsOf(read(f.path))
        const local = specs.filter((spec) => spec.startsWith('./')).map((spec) => `src/hatch/${spec.slice(2).replace(/\.tsx?$/, '')}`)
        const packages = specs.filter((spec) => !spec.startsWith('./') && !given.has(packageOf(spec))).map(packageOf)
        expect(
          local.filter((p) => !shipped.has(p)),
          `${item.name}: ${f.path} imports files the item doesn't ship`,
        ).toEqual([])
        expect(
          packages.filter((p) => !(item.dependencies ?? []).includes(p)),
          `${item.name}: ${f.path} imports packages missing from its dependencies`,
        ).toEqual([])
        expect(f.target).toMatch(/^components\/hatch\/[\w-]+\.tsx?$/)
      }
      for (const dep of item.registryDependencies ?? []) expect(names.has(dep.replace('@hatch/', '')), `${item.name} needs ${dep}`).toBe(true)
    }
  })

  it('documents every install with the pinned CLI and the @hatchmd namespace', () => {
    // A bare name (`shadcn add board`) installs from shadcn's own registry, and an unpinned CLI can change what lands
    const docs = ['../../README.md', '../../docs/README.md', '../../docs/shadcn.md', '../../docs/npm.md', 'AGENTS.md']
    let commands = 0
    for (const doc of docs)
      for (const m of read(doc).matchAll(/shadcn(@[\w.-]+)? add ([^`\n]+)/g)) {
        commands++
        expect(m[1], `${doc}: \`${m[0]}\` should run shadcn@${shadcn}`).toBe(`@${shadcn}`)
        for (const name of m[2]!.trim().split(/\s+/)) expect(name, `${doc}: \`${m[0]}\``).toMatch(/^@hatchmd\/([\w-]+|<item>)$/)
      }
    expect(commands).toBeGreaterThan(0)
  })
})
