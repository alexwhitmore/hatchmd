import katex from 'katex'
import { esc } from '@hatch/text'

/** TeX as MathML, which every current browser draws without fonts or CSS. Bad TeX comes back as code */
export function mathToMathml(tex: string, display: boolean): string {
  try {
    return katex.renderToString(tex, { displayMode: display, output: 'mathml', throwOnError: false, strict: 'ignore', trust: false })
  } catch {
    return `<code>${esc(tex)}</code>`
  }
}
