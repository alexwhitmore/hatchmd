import { clip } from './types.ts'

/**
 * The harness check: what's quietly broken in the agents' setup on this
 * computer. A settings file the tool can't parse ignores every setting in it,
 * Hatch's hooks included. A hook whose script was moved or deleted fails on
 * every event it's on. A hook listed twice runs twice. An `@file` import in
 * CLAUDE.md that points nowhere is skipped without a word. None of these show up
 * anywhere unless someone reads the files, so Hatch reads them.
 *
 * Read only. Hatch never changes these files from here: each finding says
 * what to do, and Hatch's own hooks are fixed by turning them off and on.
 */

export interface DoctorFile {
  /** Settings or hooks JSON, or a Claude Code instructions file (CLAUDE.md) */
  kind: 'settings' | 'instructions'
  path: string
  /** As shown: `~/.claude/settings.json` */
  shown: string
  /** null when the file isn't there */
  text: string | null
}

export interface DoctorFinding {
  id: string
  /** Which file, as shown */
  file: string
  severity: 'error' | 'warning'
  problem: string
  fix: string
}

/** Hatch's own hook scripts, by file name: they're fixed by turning the switch off and on */
const HATCH_SCRIPT = /hatch-(?:hook|recall|gate|guard)\.(?:sh|js)\b/

/** "Unexpected token } in JSON at position 120" as "line 7" */
function where(text: string, e: unknown): string {
  const m = /position (\d+)/.exec(e instanceof Error ? e.message : '')
  if (!m) return ''
  const line = text.slice(0, Number(m[1])).split('\n').length
  return ` near line ${line}`
}

/** The words of a shell command, quotes taken off. Rough: enough to find the paths it names */
export function commandWords(command: string): string[] {
  const out: string[] = []
  for (const m of command.matchAll(/'([^']*)'|"((?:[^"\\]|\\.)*)"|(\S+)/g)) out.push(m[1] ?? m[2]?.replace(/\\(.)/g, '$1') ?? m[3]!)
  return out
}

/** Absolute paths a command names, to check they're there. Not ones built from variables or globs */
export function pathsIn(command: string, home: string): string[] {
  const out: string[] = []
  for (const w of commandWords(command)) {
    if (/[$*?`]/.test(w)) continue
    const p = w.startsWith('~/') ? home + w.slice(1) : w
    if (p.startsWith('/') && p.length > 1) out.push(p.replace(/[;&|]+$/, ''))
  }
  return out
}

interface Hook {
  event: string
  matcher: string
  command: string
}

function hooksIn(v: unknown): Hook[] {
  const out: Hook[] = []
  const hooks = (v as { hooks?: unknown } | null)?.hooks
  if (!hooks || typeof hooks !== 'object') return out
  for (const [event, groups] of Object.entries(hooks as Record<string, unknown>)) {
    if (!Array.isArray(groups)) continue
    for (const g of groups as { matcher?: unknown; hooks?: unknown }[]) {
      if (!g || !Array.isArray(g.hooks)) continue
      for (const h of g.hooks as { type?: unknown; command?: unknown }[]) {
        if (h && h.type === 'command' && typeof h.command === 'string') out.push({ event, matcher: typeof g.matcher === 'string' ? g.matcher : '', command: h.command })
      }
    }
  }
  return out
}

/**
 * Checks each settings or hooks file. `exists` says whether a path is there;
 * it's only asked about absolute paths a hook names.
 */
export async function checkHarness(files: DoctorFile[], o: { home: string; exists: (path: string) => Promise<boolean> }): Promise<DoctorFinding[]> {
  const out: DoctorFinding[] = []
  for (const f of files) {
    if (f.text === null || !f.text.trim()) continue
    if (f.kind === 'instructions') {
      out.push(...(await missingImports(f, o)))
      continue
    }
    let v: unknown
    try {
      v = JSON.parse(f.text)
    } catch (e) {
      out.push({
        id: `json:${f.shown}`,
        file: f.shown,
        severity: 'error',
        problem: `It isn’t valid JSON${where(f.text, e)}, so the tool ignores every setting in it, hooks and permissions included.`,
        fix: 'Fix the JSON by hand. A missing or extra comma is the usual cause.',
      })
      continue
    }
    const seen = new Set<string>()
    for (const h of hooksIn(v)) {
      const key = `${h.event}\n${h.matcher}\n${h.command}`
      const label = `${h.event}${h.matcher ? ` (${clip(h.matcher, 40)})` : ''}`
      if (seen.has(key)) {
        out.push({
          id: `twice:${f.shown}:${key}`,
          file: f.shown,
          severity: 'warning',
          problem: `The ${label} hook “${clip(h.command, 120)}” is listed twice, so it runs twice each time.`,
          fix: 'Take out one of them.',
        })
        continue
      }
      seen.add(key)
      for (const p of pathsIn(h.command, o.home)) {
        if (await o.exists(p)) continue
        const ours = HATCH_SCRIPT.test(p)
        out.push({
          id: `missing:${f.shown}:${key}:${p}`,
          file: f.shown,
          severity: 'error',
          problem: `The ${label} hook runs ${clip(p.startsWith(o.home + '/') ? '~' + p.slice(o.home.length) : p, 120)}, which isn’t there, so it fails every time.`,
          fix: ours ? 'It’s one of Hatch’s. Turn its switch off and on again in Hatch to put it back.' : 'Put the script back, or take the hook out.',
        })
        break
      }
    }
  }
  return out
}

/** `@~/notes/style.md` and `@./more.md` lines in CLAUDE.md whose file isn't there */
async function missingImports(f: DoctorFile, o: { home: string; exists: (path: string) => Promise<boolean> }): Promise<DoctorFinding[]> {
  const out: DoctorFinding[] = []
  const dir = f.path.replace(/[\\/][^\\/]*$/, '')
  // Not inside code, where @ is usually something else
  const text = f.text!.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '')
  for (const m of text.matchAll(/(?:^|\s)@((?:~|\.{1,2})?\/[^\s)\]]+)/g)) {
    const ref = m[1]!.replace(/[.,;:]+$/, '')
    const abs = ref.startsWith('~/') ? o.home + ref.slice(1) : ref.startsWith('/') ? ref : `${dir}/${ref.replace(/^\.\//, '')}`
    if (await o.exists(abs)) continue
    out.push({
      id: `import:${f.shown}:${ref}`,
      file: f.shown,
      severity: 'warning',
      problem: `It imports @${clip(ref, 120)}, which isn’t there. Claude Code skips it without saying so.`,
      fix: 'Put the file back, or take the line out.',
    })
    if (out.length >= 5) break
  }
  return out
}
