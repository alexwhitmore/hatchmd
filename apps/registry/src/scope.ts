// After `shadcn build`: the items people install name Hatch's npm packages by their
// published scope (scripts/publish.json), so `@hatch/react` in this repo becomes
// `@hatchmd/react` in what /r serves. Items they need use the same namespace.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const { scope } = JSON.parse(readFileSync(new URL('../../../scripts/publish.json', import.meta.url), 'utf8')) as { scope: string }
const out = new URL('../../web/public/r/', import.meta.url)

/** `@hatch/x` as an import, a dependency or an item name becomes `<scope>/x` */
export const toScope = (text: string): string => text.replace(/(^|['"\s(])@hatch\/(?=[a-z])/g, `$1${scope}/`)

interface Item {
  dependencies?: string[]
  registryDependencies?: string[]
  files?: { content?: string }[]
  items?: Item[]
}

function rename(item: Item) {
  if (item.dependencies) item.dependencies = item.dependencies.map((d) => toScope(d))
  if (item.registryDependencies) item.registryDependencies = item.registryDependencies.map((d) => toScope(d))
  for (const file of item.files ?? []) if (typeof file.content === 'string') file.content = toScope(file.content)
  for (const i of item.items ?? []) rename(i)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const f of readdirSync(out).filter((n) => n.endsWith('.json'))) {
    const item = JSON.parse(readFileSync(new URL(f, out), 'utf8')) as Item
    rename(item)
    writeFileSync(new URL(f, out), JSON.stringify(item, null, 2) + '\n')
  }
}
