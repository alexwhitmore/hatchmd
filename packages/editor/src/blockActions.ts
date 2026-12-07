import type { CustomPart } from '@hatch/blocks'
import type { EditorOptions } from './extension.ts'

/*
 * Component buttons that run a plugin's action (`data-hb-action`, see
 * docs/plans/data-sources.md). The block draws the button; the app decides
 * whether to ask first, and runs it.
 */

const withActions = new WeakMap<CustomPart['template'], boolean>()
/** Whether a component's template has an action button, so it redraws when plugins turn on or off */
export function hasActions(nodes: CustomPart['template']): boolean {
  let got = withActions.get(nodes)
  if (got === undefined) {
    const walk = (list: CustomPart['template']): boolean =>
      list.some((n) => (n.t === 'el' ? n.attrs.some((a) => a.name === 'data-hb-action') || walk(n.kids) : n.t === 'each' ? walk(n.kids) : n.t === 'if' ? walk(n.yes) || walk(n.no) : false))
    withActions.set(nodes, (got = walk(nodes)))
  }
  return got
}

/** Each action button's tooltip is the plugin's own words for it. One whose plugin is off says so and is turned off */
export function tipActions(out: HTMLElement, options: EditorOptions) {
  for (const b of out.querySelectorAll<HTMLElement>('button[data-hb-action]')) {
    const info = options.actionTitle?.(b.dataset.hbAction!) ?? { title: '', ready: true }
    if (info.title) b.dataset.tip = info.title
    else delete b.dataset.tip
    if (info.ready) b.removeAttribute('aria-disabled')
    else b.setAttribute('aria-disabled', 'true')
  }
}

/** Redraw, keeping keyboard focus on the action button it was on */
export function keepActionFocus(out: HTMLElement, redraw: () => void) {
  const focused = (document.activeElement as HTMLElement | null)?.closest?.('[data-hb-action]')
  const at = focused && out.contains(focused) ? [...out.querySelectorAll('[data-hb-action]')].indexOf(focused) : -1
  redraw()
  if (at >= 0) out.querySelectorAll<HTMLElement>('[data-hb-action]')[at]?.focus({ preventScroll: true })
}

/** A click runs the action through the app. Works in reading mode too, like a link */
export function wireActions(out: HTMLElement, options: EditorOptions, owner: () => string | undefined) {
  out.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-hb-custom] button[data-hb-action]')
    if (!b || b.getAttribute('aria-disabled') === 'true') return
    options.onAction?.(b.dataset.hbAction!, { owner: owner() })
  })
}
