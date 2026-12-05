/**
 * Installs Hatch's shadcn registry into a new app, the way someone outside
 * this repo would, and checks the result:
 *
 *   npx tsx scripts/registry-install.ts          # builds apps/web/public/r first
 *   npx tsx scripts/registry-install.ts --keep   # leave the app folder behind
 *   npx tsx scripts/registry-install.ts --offline-shadcn   # where ui.shadcn.com is blocked
 *
 * 1. Serves apps/web/public/r on localhost, as a Hatch web build serves /r.
 * 2. Writes a plain Vite + React + Tailwind app with a `components.json` that
 *    points `@hatchmd` at that server, and installs it from npm.
 * 3. Runs the documented command, `npx shadcn@<pinned> add @hatchmd/...`, for
 *    every item whose packages are on npm. Items that need a package
 *    scripts/publish.json leaves out (the grid needs @hatchmd/app) are listed
 *    as skipped, with the reason.
 * 4. Checks every installed file is byte for byte what /r serves, that adding
 *    everything again changes nothing, and that an app using every item
 *    type-checks and builds against the @hatchmd packages on npm.
 *
 * It needs the network (npm, and ui.shadcn.com for the base colour the CLI
 * reads on every add). `--offline-shadcn` points the CLI's own registry at the
 * local server instead, which serves an empty base colour, so only npm is
 * needed; an item that needs one of shadcn's own components then fails, which
 * is fine, since none should. Any failure keeps the folder
 * and prints its path. Run it after changing an item, and after each npm
 * release, since the items run against the published packages, not this repo.
 */
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = new URL('../', import.meta.url).pathname
const out = join(root, 'apps/web/public/r')
const keep = process.argv.includes('--keep')
const offline = process.argv.includes('--offline-shadcn')
const json = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'))
const shadcn = (json(join(root, 'apps/registry/package.json')) as { devDependencies: { shadcn: string } }).devDependencies.shadcn
const { scope, skip } = json(join(root, 'scripts/publish.json')) as { scope: string; skip: Record<string, string> }

interface Item {
  name: string
  dependencies?: string[]
  registryDependencies?: string[]
  files: { path: string; target: string; content: string }[]
}

execFileSync('pnpm', ['--filter', '@hatch/registry', 'build'], { cwd: root, stdio: 'inherit' })
const item = (name: string) => json(join(out, `${name}.json`)) as Item
const names = (json(join(out, 'registry.json')) as { items: { name: string }[] }).items.map((i) => i.name)

/** What an item and everything it needs depend on that npm doesn't have */
const missing = (name: string): string[] => {
  const it = item(name)
  const own = (it.dependencies ?? []).filter((d) => d.startsWith(`${scope}/`) && d.slice(scope.length + 1) in skip)
  return [...own, ...(it.registryDependencies ?? []).flatMap((d) => missing(d.replace(`${scope}/`, '')))]
}
const install = names.filter((n) => missing(n).length === 0)
const skipped = names.filter((n) => missing(n).length > 0)

const server = createServer((req, res) => {
  if (offline && /^\/r\/colors\/[a-z]+\.json$/.test(req.url ?? '')) {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ inlineColors: { light: {}, dark: {} }, cssVars: { light: {}, dark: {} }, cssVarsV4: { light: {}, dark: {} }, inlineColorsTemplate: '', cssVarsTemplate: '' }))
    return
  }
  const file = /^\/r\/([a-z0-9-]+\.json)$/.exec(req.url ?? '')?.[1]
  if (!file || !existsSync(join(out, file))) {
    res.statusCode = 404
    res.end()
    return
  }
  res.setHeader('content-type', 'application/json')
  res.end(readFileSync(join(out, file)))
})
await new Promise<void>((resolve) => {
  server.listen(0, '127.0.0.1', resolve)
})
const address = server.address()
const port = typeof address === 'object' && address ? address.port : 0

const run = (cwd: string, command: string, args: string[]) =>
  new Promise<void>((resolve, reject) => {
    console.log(`$ ${command} ${args.join(' ')}`)
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, CI: '1', ...(offline ? { REGISTRY_URL: `http://localhost:${port}/r` } : {}) } })
    child.on('error', reject)
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${command} ${args.join(' ')} exited with ${code}`))))
  })

const folder = mkdtempSync(join(tmpdir(), 'hatch-registry-'))
const app = join(folder, 'my-app')
const failures: string[] = []
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures.push(what)
}
const write = (path: string, text: string) => {
  mkdirSync(join(app, path, '..'), { recursive: true })
  writeFileSync(join(app, path), text)
}

/** Every file under the app, less what installs and builds make, with its bytes */
const snapshot = () => {
  const files = new Map<string, string>()
  const walk = (dir: string) => {
    for (const name of readdirSync(join(app, dir))) {
      if (['node_modules', 'dist', '.git'].includes(name) || name.endsWith('.tsbuildinfo')) continue
      const path = dir ? `${dir}/${name}` : name
      if (statSync(join(app, path)).isDirectory()) walk(path)
      else files.set(path, readFileSync(join(app, path), 'utf8'))
    }
  }
  walk('')
  return files
}

try {
  // A plain Vite + React + Tailwind app, as shadcn's Vite guide sets one up
  write(
    'package.json',
    JSON.stringify(
      {
        name: 'my-app',
        private: true,
        type: 'module',
        scripts: { build: 'tsc -b && vite build' },
        dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' },
        devDependencies: {
          '@tailwindcss/vite': '^4.0.0',
          '@types/react': '^19.0.0',
          '@types/react-dom': '^19.0.0',
          '@vitejs/plugin-react': '^5.0.0',
          tailwindcss: '^4.0.0',
          typescript: '~5.9.0',
          vite: '^7.0.0',
        },
      },
      null,
      2,
    ),
  )
  write(
    'tsconfig.json',
    JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2022',
          lib: ['ES2022', 'DOM', 'DOM.Iterable'],
          module: 'ESNext',
          moduleResolution: 'bundler',
          jsx: 'react-jsx',
          strict: true,
          noEmit: true,
          skipLibCheck: false,
          isolatedModules: true,
          baseUrl: '.',
          paths: { '@/*': ['./src/*'] },
        },
        include: ['src'],
      },
      null,
      2,
    ),
  )
  write(
    'vite.config.ts',
    `import path from 'node:path'\nimport tailwindcss from '@tailwindcss/vite'\nimport react from '@vitejs/plugin-react'\nimport { defineConfig } from 'vite'\n\nexport default defineConfig({\n  plugins: [react(), tailwindcss()],\n  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },\n})\n`,
  )
  write('index.html', '<!doctype html>\n<html lang="en">\n  <body>\n    <div id="root"></div>\n    <script type="module" src="/src/main.tsx"></script>\n  </body>\n</html>\n')
  write('src/index.css', '@import "tailwindcss";\n')
  write('src/vite-env.d.ts', '/// <reference types="vite/client" />\n')
  write(
    'components.json',
    JSON.stringify(
      {
        $schema: 'https://ui.shadcn.com/schema.json',
        style: 'new-york',
        rsc: false,
        tsx: true,
        tailwind: { config: '', css: 'src/index.css', baseColor: 'neutral', cssVariables: true },
        aliases: { components: '@/components', utils: '@/lib/utils', ui: '@/components/ui', lib: '@/lib', hooks: '@/hooks' },
        registries: { [scope]: `http://localhost:${port}/r/{name}.json` },
      },
      null,
      2,
    ),
  )
  await run(app, 'npm', ['install', '--no-audit', '--no-fund'])

  // The documented command, as a person pastes it
  const add = ['--yes', `shadcn@${shadcn}`, 'add', ...install.map((n) => `${scope}/${n}`)]
  await run(app, 'npx', add)

  for (const name of install)
    for (const f of item(name).files) {
      const path = join(app, 'src', f.target)
      // With `rsc: false` the CLI may drop a leading 'use client' (it does for some files and not others); nothing else may change
      const got = existsSync(path) ? readFileSync(path, 'utf8') : undefined
      check(got === f.content || got === f.content.replace(/^'use client'\n\n?/, ''), `${name}: src/${f.target} is what /r serves`)
    }
  const pkg = json(join(app, 'package.json')) as { dependencies?: Record<string, string> }
  for (const name of install) for (const dep of item(name).dependencies ?? []) check(dep in (pkg.dependencies ?? {}), `${name}: ${dep} is installed`)

  // An app that uses every item, so the type check sees each one against the published packages
  const has = (n: string) => install.includes(n)
  write(
    'src/main.tsx',
    [
      `import { StrictMode, useState } from 'react'`,
      `import { createRoot } from 'react-dom/client'`,
      `import './index.css'`,
      has('hatch-vault') && `import { HatchVault } from '@/components/hatch/hatch-vault'`,
      has('board') && `import { Board } from '@/components/hatch/board'`,
      has('chat') && `import { Chat } from '@/components/hatch/chat'`,
      has('search') && `import { VaultSearch } from '@/components/hatch/search'`,
      has('editor') && `import { Editor } from '@/components/hatch/editor'`,
      ``,
      `function App() {`,
      `  const [md, setMd] = useState('# Hello')`,
      `  const [picked, setPicked] = useState('')`,
      `  return (`,
      has('hatch-vault') ? `    <HatchVault me="Alex">` : `    <>`,
      has('board') && `      <Board project="Website" />`,
      has('chat') && `      <Chat channel="general" />`,
      has('search') && `      <VaultSearch onPick={setPicked} />`,
      `      <p>{picked}</p>`,
      has('editor') && `      <Editor value={md} onChange={setMd} />`,
      has('hatch-vault') ? `    </HatchVault>` : `    </>`,
      `  )`,
      `}`,
      ``,
      `createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)`,
      ``,
    ]
      .filter((l) => l !== false)
      .join('\n'),
  )

  // Adding everything again must change nothing
  const before = snapshot()
  await run(app, 'npx', [...add, '--overwrite'])
  const after = snapshot()
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter((f) => before.get(f) !== after.get(f))
  check(changed.length === 0, `adding everything again changes nothing${changed.length ? ` (changed: ${changed.join(', ')})` : ''}`)

  try {
    await run(app, 'npx', ['tsc', '-p', '.'])
    check(true, 'the app type-checks against the published packages')
  } catch {
    check(false, 'the app type-checks against the published packages')
  }
  try {
    await run(app, 'npx', ['vite', 'build'])
    check(true, 'the app builds')
  } catch {
    check(false, 'the app builds')
  }
} catch (error) {
  failures.push(String(error))
} finally {
  server.close()
}

for (const name of skipped) console.log(`skip ${name}: needs ${missing(name).join(', ')}, which isn't on npm`)
if (failures.length) {
  console.error(`\nregistry-install: ${failures.length} failed. The app is in ${app}`)
  process.exit(1)
}
if (keep) console.log(`\nThe app is in ${app}`)
else rmSync(folder, { recursive: true })
console.log(`\nregistry-install: ${install.length} items installed and checked, ${skipped.length} skipped`)
