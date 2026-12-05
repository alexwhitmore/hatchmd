/**
 * The one checkbox and the one radio button. Every tick box in Hatch reads
 * these rules: tasks in the editor, form previews, settings, collections and
 * published sites. Colors come from theme tokens, so it follows the theme.
 *
 * Opt in with a class, so plugin and third-party content keeps its own:
 *
 *  - `.h-checkbox` on `<input type="checkbox">`, or on any element with
 *    `role="checkbox"` and `aria-checked` (the editor's task box)
 *  - `.h-radio-input` on `<input type="radio">`
 *
 * The rules set the look and the states. Where the box sits (margins) is up
 * to whoever places it.
 */
const CHECK = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 6 9 17l-5-5'/%3E%3C/svg%3E") center / contain no-repeat`

/** The one checkbox and radio look, opt in with .h-checkbox and .h-radio-input. Shared by the app, notes, components and published sites */
export const CONTROLS_CSS = `
.h-checkbox, .h-radio-input { appearance: none; -webkit-appearance: none; box-sizing: border-box; flex: none; display: inline-grid; place-items: center; width: 16px; height: 16px; margin: 0; padding: 0; border: 1.5px solid var(--h-border-control); border-radius: var(--h-radius-xs, 4px); background: var(--h-bg); cursor: pointer; outline: none; transition: background var(--h-dur-1, 100ms) var(--h-ease, ease), border-color var(--h-dur-1, 100ms) var(--h-ease, ease), transform 80ms var(--h-ease, ease); }
.h-radio-input { border-radius: 50%; }
.h-checkbox::after { content: ''; width: 10px; height: 10px; background: var(--h-accent-fg); -webkit-mask: ${CHECK}; mask: ${CHECK}; clip-path: inset(0 100% 0 0); }
.h-radio-input::after { content: ''; width: 6px; height: 6px; border-radius: 50%; background: var(--h-accent-fg); transform: scale(0); transition: transform var(--h-dur-1, 100ms) var(--h-ease, ease); }
@media (hover: hover) and (pointer: fine) { :is(.h-checkbox, .h-radio-input):hover { border-color: var(--h-accent); } }
:is(.h-checkbox, .h-radio-input):active { transform: scale(0.9); }
:is(.h-checkbox, .h-radio-input):is(:checked, [aria-checked='true']) { background: var(--h-accent); border-color: var(--h-accent); }
.h-checkbox:is(:checked, [aria-checked='true'])::after { clip-path: inset(0 0 0 0); }
.h-radio-input:checked::after { transform: scale(1); }
:is(.h-checkbox, .h-radio-input):focus-visible { outline: none; box-shadow: var(--h-focus-ring); }
:is(.h-checkbox, .h-radio-input):is(:disabled, [aria-disabled='true']) { opacity: 0.5; cursor: default; transform: none; }
:is(.h-checkbox, .h-radio-input):is(:disabled, [aria-disabled='true']):not(:checked, [aria-checked='true']) { border-color: var(--h-border-control); }
@media (forced-colors: active) {
  input:is(.h-checkbox, .h-radio-input) { appearance: auto; -webkit-appearance: auto; }
  input:is(.h-checkbox, .h-radio-input)::after { display: none; }
}
`

/**
 * Put the shared control styles on the page, once. The app's layers are named
 * first, so the rules land in the base layer whenever this runs, and the
 * editor's and the app's own placement rules still win over them.
 */
export function installControls(doc: Document | undefined = typeof document === 'undefined' ? undefined : document): void {
  if (!doc?.head || doc.head.querySelector('style[data-hatch="controls"]')) return
  const el = doc.createElement('style')
  el.dataset.hatch = 'controls'
  el.textContent = `@layer hatch.vendor, hatch.base, hatch.editor, hatch.plugins, hatch.app;\n@layer hatch.base {${CONTROLS_CSS}}`
  doc.head.prepend(el)
}
