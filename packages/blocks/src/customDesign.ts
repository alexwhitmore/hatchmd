import type { CustomPart, TNode } from './custom.ts'

/** Where a component falls short of Hatch's look or of people using a keyboard or screen reader */
export function designProblems(c: CustomPart): string[] {
  const out = new Set<string>()
  const hasText = (nodes: TNode[]): boolean =>
    nodes.some((n) => (n.t === 'text' ? n.parts.some((p) => 'expr' in p || p.lit.trim()) : n.t === 'el' ? hasText(n.kids) : n.t === 'each' ? hasText(n.kids) : hasText(n.yes) || hasText(n.no)))
  const walk = (nodes: TNode[]) => {
    for (const n of nodes) {
      if (n.t === 'el') {
        const has = (a: string) => n.attrs.some((x) => x.name === a)
        if (n.tag === 'img' && !has('alt')) out.add('Every <img> needs alt="{{key}}" (or alt="" when it is only decoration)')
        if (n.tag === 'button' && !has('aria-label') && !hasText(n.kids)) out.add('A <button> with no text needs an aria-label, like aria-label="Next"')
        walk(n.kids)
      } else if (n.t === 'text' && n.parts.some((p) => 'lit' in p && /[☐☑☒✓✔✗✘]/.test(p.lit)))
        out.add('Draw a checkbox as <button data-hb-check="done" aria-label="..."></button>, not with ☐ ✓ characters: it then looks like Hatch\'s and ticks')
      else if (n.t === 'each') walk(n.kids)
      else if (n.t === 'if') {
        walk(n.yes)
        walk(n.no)
      }
    }
  }
  walk(c.template)
  // Fills that vanish: a --h-bg-subtle or --h-surface-hover box on a --h-surface one
  const fills = [...c.css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter(([, sel]) => !/:hover|:focus|:active/.test(sel!))
    .map(([, , body]) => /background(?:-color)?:\s*var\((--h-[a-z-]+)\)/.exec(body!)?.[1])
  if (fills.includes('--h-surface') && fills.some((f) => f === '--h-bg-subtle' || f === '--h-surface-hover'))
    out.add('A --h-bg-subtle or --h-surface-hover fill inside a --h-surface box is nearly invisible. Use --h-bg with a --h-border-strong border, or --h-surface-active')
  for (const [, v] of c.css.matchAll(/font-weight:\s*([^;}]+)/g))
    if (!/^(400|500|normal|inherit|var\(--h-weight-(regular|medium)\))$/.test(v!.trim())) out.add(`font-weight is ${v!.trim()}: use 400 or 500 only`)
  for (const [, v] of c.css.matchAll(/(?:transition|animation)(?:-duration)?:\s*([^;}]+)/g)) {
    for (const [, n, unit] of v!.matchAll(/(\d*\.?\d+)(ms|s)\b/g)) if (Number(n) * (unit === 's' ? 1000 : 1) > 300) out.add('Transitions are 300ms at most: use var(--h-dur-1)')
  }
  return [...out]
}
