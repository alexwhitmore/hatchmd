import { describe, expect, it } from 'vitest'
import { packageCommands } from './install.ts'

describe('install commands', () => {
  it('writes npm commands for each package manager, and leaves other scripts alone', () => {
    const in4 = (t: string) => Object.fromEntries((packageCommands(t) ?? []).map((x) => [x.manager, x.code]))
    expect(in4('npm run dev')).toEqual({ pnpm: 'pnpm run dev', npm: 'npm run dev', yarn: 'yarn dev', bun: 'bun run dev' })
    expect(in4('npm create vite@latest app')).toMatchObject({ pnpm: 'pnpm create vite@latest app', bun: 'bun create vite@latest app' })
    expect(in4('npm i -g serve')).toMatchObject({ pnpm: 'pnpm add -g serve', yarn: 'yarn global add serve' })
    expect(in4('$ npm install')).toMatchObject({ yarn: 'yarn install', npm: 'npm install' })
    expect(in4('npm uninstall x')).toMatchObject({ pnpm: 'pnpm remove x', npm: 'npm uninstall x' })
    expect(packageCommands('npm publish')).toBeNull()
    expect(in4('npm create prisma@latest -- --template next\ncd my-app\nnpm run dev')).toMatchObject({
      pnpm: 'pnpm create prisma@latest -- --template next\ncd my-app\npnpm run dev',
      bun: 'bun create prisma@latest -- --template next\ncd my-app\nbun run dev',
    })
    expect(packageCommands('cd my-app')).toBeNull()
    expect(packageCommands('npm install\nnode index.js')).toBeNull()
    expect(packageCommands('npx')).toBeNull()
    // Chains, comments and flags that don't carry over stay as written
    expect(packageCommands('npm install && npm run dev')).toBeNull()
    expect(packageCommands('npm i # deps')).toBeNull()
    expect(packageCommands('npm init -y')).toBeNull()
    expect(packageCommands('npx -y create-x')).toBeNull()
    expect(packageCommands('')).toBeNull()
  })
})
