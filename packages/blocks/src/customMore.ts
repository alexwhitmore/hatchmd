import type { YamlValue } from '@hatch/yaml'
import type { TNode } from './custom.ts'
import { LIMITS, TemplateError } from './customCss.ts'
import type { KeySpec } from './defs.ts'
import type { DataKey } from './liveData.ts'

/**
 * Long lists in components, drawn a part at a time behind Show more. The file
 * names the list (`more: rows`); drawCustom marks the items past the first part
 * and adds moreRow under the component; interact.ts lets them in on a click.
 */

/**
 * `more: rows`, or `more: { key: rows, step: 25 }`: the items key whose list is
 * drawn a part at a time. Its {{#each}} is written once, outside any other, and
 * each item is one or more elements, so Hatch can hold back whole items.
 */
export function readMore(raw: YamlValue, keys: KeySpec[], dataKeys: DataKey[], template: TNode[]): { key: string; step: number } {
  const shape = '"more" names a list to show a part at a time, like "more: rows" or "more: { key: rows, step: 25 }"'
  const m = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : { key: raw }
  const key = typeof m.key === 'string' ? m.key.trim() : ''
  if (!key) throw new TemplateError(shape)
  const step = m.step === undefined ? LIMITS.moreStep : m.step
  if (typeof step !== 'number' || !Number.isInteger(step) || step < 1 || step > LIMITS.items) throw new TemplateError(`"more.step" is a whole number from 1 to ${LIMITS.items}`)
  const data = dataKeys.find((k) => k.name === key)
  const spec = data ?? keys.find((k) => k.name === key)
  if (!spec || (spec.type !== 'items' && spec.type !== 'list'))
    throw new TemplateError(`"more: ${key}": ${spec ? `"${key}" isn't` : 'there is no key'} of type items or list${spec ? '' : ` named "${key}"`}`)
  const found: TNode[][] = []
  const look = (nodes: TNode[], inEach: boolean) => {
    for (const n of nodes) {
      if (n.t === 'each') {
        if (n.key === key) {
          if (inEach) throw new TemplateError(`"more: ${key}": its {{#each ${key}}} can't be inside another {{#each}}`)
          found.push(n.kids)
        }
        look(n.kids, true)
      } else if (n.t === 'el') look(n.kids, inEach)
      else if (n.t === 'if') {
        look(n.yes, inEach)
        look(n.no, inEach)
      }
    }
  }
  look(template, false)
  if (found.length !== 1) throw new TemplateError(`"more: ${key}": the template should have one {{#each ${key}}}, and has ${found.length}`)
  const whole = (nodes: TNode[]): boolean => nodes.every((n) => (n.t === 'text' ? n.parts.every((p) => 'lit' in p && !p.lit.trim()) : n.t === 'if' ? whole(n.yes) && whole(n.no) : n.t === 'el'))
  if (!whole(found[0]!) || !found[0]!.some((n) => n.t === 'el'))
    throw new TemplateError(`"more: ${key}": put each item in an element, like <li>...</li>, with no bare text beside it and at least one element outside {{#if}}`)
  // A list from data may take more than the usual 100 items
  if (data) data.max = LIMITS.moreItems
  return { key, step }
}

/**
 * The row under a long list: Hatch's own button and how many show. interact.ts
 * (wireMore, MORE_JS) reveals the next `step` items and keeps these words true
 */
export const moreRow = (step: number, total: number): string =>
  `<div class="hb-more" data-hb-step="${step}" data-hb-total="${total}" data-hb-shown="${step}"><button type="button" class="hb-button secondary" data-hb-more>Show ${Math.min(step, total - step)} more</button><span class="hb-more-count" aria-live="polite">Showing ${step} of ${total}</span></div>`
