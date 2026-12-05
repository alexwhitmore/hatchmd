/**
 * Install commands in every package manager. Docs write `npm install x` or `npx x`
 * once, and readers pick pnpm, npm, yarn or bun, the way shadcn/ui and Fumadocs do it.
 */

/** The package managers, in the order their tabs show */
const PACKAGE_MANAGERS = ['pnpm', 'npm', 'yarn', 'bun'] as const
type Manager = (typeof PACKAGE_MANAGERS)[number]

/** Shell code languages a command can be written in */
export const SHELL_LANGS = new Set(['bash', 'sh', 'shell', 'zsh', 'console', 'terminal'])

const ADD: Record<Manager, string> = { pnpm: 'pnpm add', npm: 'npm install', yarn: 'yarn add', bun: 'bun add' }
const RUN: Record<Manager, string> = { pnpm: 'pnpm dlx', npm: 'npx', yarn: 'yarn dlx', bun: 'bunx --bun' }

/** One line in one package manager, or null when it isn't an npm command we know */
function convert(line: string, pm: Manager): string | null {
  // Chained commands, pipes and comments don't translate word for word
  if (/[&|;#<>`$]/.test(line)) return null
  const words = line.trim().split(/\s+/)
  const [tool, verb, ...rest] = words
  // npx's own flags (-y, -p) mean nothing to the others
  if (tool === 'npx') return verb && !verb.startsWith('-') ? `${RUN[pm]} ${words.slice(1).join(' ')}` : null
  if (tool !== 'npm' || !verb) return null
  const args = rest.join(' ')
  const tail = args ? ` ${args}` : ''
  switch (verb) {
    case 'install':
    case 'i':
    case 'add': {
      if (!args) return `${pm} install`
      // Global installs: yarn has its own word for it
      const global = rest.some((w) => w === '-g' || w === '--global')
      if (global && pm === 'yarn') return `yarn global add ${rest.filter((w) => w !== '-g' && w !== '--global').join(' ')}`
      const dev = rest.map((w) => (w === '--save-dev' ? '-D' : w)).join(' ')
      return `${ADD[pm]} ${dev}`
    }
    case 'uninstall':
    case 'remove':
    case 'rm':
      return args ? `${pm === 'npm' ? 'npm uninstall' : `${pm} remove`}${tail}` : null
    case 'run':
      return args ? `${pm === 'yarn' ? 'yarn' : `${pm} run`}${tail}` : null
    case 'create':
    case 'init':
      // `npm init -y` makes a package.json, it doesn't run a starter
      return args && !rest[0]!.startsWith('-') ? `${pm} create${tail}` : null
    default:
      return null
  }
}

/**
 * A shell block in every package manager, or null. Every line has to be an npm or npx
 * command (blank lines and cd are fine), so a script that only mentions npm stays as written
 */
export function packageCommands(text: string): { manager: Manager; code: string }[] | null {
  const lines = text.replace(/\r\n?/g, '\n').trim().split('\n')
  if (!lines[0] || lines.length > 12 || lines.every((l) => !l.trim() || /^\s*(\$\s+)?cd\s/.test(l))) return null
  const out = PACKAGE_MANAGERS.map((manager) => {
    // Moving into the new project (cd my-app) reads the same in every package manager
    const code = lines.map((l) => (!l.trim() ? '' : /^\s*(\$\s+)?cd\s+[\w./~-]+\s*$/.test(l) ? l.replace(/^\s*\$\s+/, '') : convert(l.replace(/^\$\s+/, ''), manager)))
    return code.includes(null) ? null : { manager, code: code.join('\n') }
  })
  return out.every((x) => x !== null) ? out : null
}
