import mermaid from 'mermaid'

/** Everything Hatch asks of Mermaid. rendered.ts imports this file (and Mermaid with it) for the first diagram, so other notes pay nothing. */

/** The look Mermaid is set to: its theme and font */
let look = ''
let seq = 0
/** Diagram ids differ from one load to the next: the last frame shown over a reload (in the app) holds the last load's diagrams, ids and all, and a diagram must never pick up another's styles */
const load = Math.random().toString(36).slice(2, 8)

/** $$math$$ in labels: a plugin from Mermaid 13 on (older ones draw it themselves), loaded for the first diagram that has any */
let math: Promise<void> | null = null
async function mathInLabels(src: string) {
  if (!src.includes('$$') || typeof mermaid.registerPlugins !== 'function') return
  math ??= import('@mermaid-js/plugin-math').then((plugin) => mermaid.registerPlugins([plugin.math]))
  try {
    await math
  } catch {
    // Offline before it was ever loaded: the label shows its TeX, and the next diagram tries again
    math = null
  }
}

/** `fa:fa-car Car` is an icon and a word. Hatch has no icon font, and Mermaid 13 writes the icon's name out instead, so only the word is drawn */
const FONT_ICON = /\bfa[a-z]?:fa-[\w-]+[ \t]+(?=[^\s\])}|"`])/g

/** A diagram's SVG. `fontFamily` is a plain list of names: Mermaid measures labels with it, and ignores a var() */
export async function diagramSvg(src: string, theme: 'dark' | 'neutral', fontFamily: string, id = `h-mermaid-${load}`): Promise<string> {
  await mathInLabels(src)
  const wanted = `${theme} ${fontFamily}`
  if (look !== wanted) {
    // strict: no scripts, no clicks, labels escaped
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme, fontFamily })
    look = wanted
  }
  return (await mermaid.render(`${id}-${++seq}`, src.replace(FONT_ICON, ''))).svg
}
