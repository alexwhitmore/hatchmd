import { createEditor, type CreateEditorConfig, type Editor } from './editor.ts'
import type { Extension } from './extension.ts'
import { hatchKit } from './kit.ts'
import { installEditorStyles } from './styles.ts'

/**
 * `<hatch-editor>`: the whole editor as one HTML tag, for any page or
 * framework. Markdown in, Markdown out, and it works inside a `<form>`.
 *
 * @example
 * ```html
 * <script type="module">import '@hatch/editor/element'</script>
 * <form method="post">
 *   <hatch-editor name="body" placeholder="Write something…">
 *     <script type="text/markdown"># Hello
 *
 * Some **bold** text.</script>
 *   </hatch-editor>
 * </form>
 * ```
 *
 * - Starting text: the `value` attribute, else a `<script type="text/markdown">` inside it, else its text.
 * - `el.value` reads and sets the Markdown. `el.editor` is the full `Editor`.
 * - Fires `input` on every change and `change` when it loses focus after one, like a text area.
 * - Attributes: `name` (form field), `placeholder`, `readonly`, `core` (only the core blocks: no components, math, diagrams or `/` menu), `unstyled` (bring your own CSS).
 */
// Importing this on a server (SSR) must not fail: there is no HTMLElement there
const Base = typeof HTMLElement === 'undefined' ? (class {} as unknown as typeof HTMLElement) : HTMLElement

export class HatchEditorElement extends Base {
  static formAssociated = true
  static observedAttributes = ['readonly', 'placeholder']

  #editor: Editor | null = null
  #internals: ElementInternals | null = typeof this.attachInternals === 'function' ? this.attachInternals() : null
  #value: string | null = null
  #changed = false
  #disabled = false
  /** The options the running editor reads from: changing readonly or placeholder updates them in place */
  #config: CreateEditorConfig<readonly Extension[]> | null = null

  /** The note as Markdown */
  get value(): string {
    return this.#editor?.getMarkdown() ?? this.#value ?? this.#startingText()
  }
  set value(md: string) {
    this.#value = md
    if (this.#editor && this.#editor.getMarkdown() !== md) this.#editor.setMarkdown(md)
    this.#internals?.setFormValue(md)
  }

  /** The running editor, once the element is on the page */
  get editor(): Editor | null {
    return this.#editor
  }

  /** The form field's name, for `new FormData(form)` */
  get name(): string {
    return this.getAttribute('name') ?? ''
  }

  get form(): HTMLFormElement | null {
    return this.#internals?.form ?? null
  }

  connectedCallback(): void {
    if (this.#editor) return
    // A framework (or a lazy import) may have set .value before this class was defined: take it over
    if (Object.hasOwn(this, 'value')) {
      const v = (this as { value?: unknown }).value
      delete (this as { value?: unknown }).value
      if (typeof v === 'string') this.value = v
    }
    // Still being parsed: the starting text inside the tag may not have arrived yet
    if (this.ownerDocument.readyState === 'loading') {
      this.ownerDocument.addEventListener('DOMContentLoaded', () => this.isConnected && this.connectedCallback(), { once: true })
      return
    }
    const start = this.#startingText()
    const content = this.#value ?? start
    this.replaceChildren()
    // The tag is the no-build-step way in, so it brings the editor's look unless told not to
    if (!this.hasAttribute('unstyled')) installEditorStyles(this.ownerDocument)
    this.#config = {
      mount: this,
      content,
      extensions: this.hasAttribute('core') ? [] : hatchKit(),
      editable: this.#editable(),
      placeholder: this.getAttribute('placeholder') ?? undefined,
      onChange: (ed) => {
        const md = ed.getMarkdown()
        // Some edits change the document but not its Markdown (the caret entering raw HTML): not an input
        if (md === this.#value) return
        this.#value = md
        this.#changed = true
        this.#internals?.setFormValue(md)
        this.dispatchEvent(new Event('input', { bubbles: true }))
      },
    }
    this.#editor = createEditor(this.#config)
    this.#value = this.#editor.getMarkdown()
    this.#internals?.setFormValue(this.#value)
    // The editable text fires its own input events; only ours (one per change of the Markdown) leave the tag
    this.#editor.view.dom.addEventListener('input', (e) => e.stopPropagation())
    this.addEventListener('focusout', this.#onBlur)
  }

  disconnectedCallback(): void {
    // Moving the element (a framework re-ordering a list) disconnects then reconnects: keep the text
    this.#value = this.#editor?.getMarkdown() ?? this.#value
    this.removeEventListener('focusout', this.#onBlur)
    this.#editor?.destroy()
    this.#editor = null
    this.#config = null
  }

  attributeChangedCallback(): void {
    this.#update()
  }

  /** A form reset puts back the text the page started with */
  formResetCallback(): void {
    this.value = this.#startingText()
  }

  /** The browser restores a form after back and forward */
  formStateRestoreCallback(state: unknown): void {
    if (typeof state === 'string') this.value = state
  }

  /** A disabled fieldset around it makes it read-only */
  formDisabledCallback(disabled: boolean): void {
    this.#disabled = disabled
    this.#update()
  }

  #editable(): boolean {
    return !this.hasAttribute('readonly') && !this.#disabled
  }

  /** Readonly and placeholder change in place, keeping the caret, undo and el.editor */
  #update(): void {
    const ed = this.#editor
    const cfg = this.#config
    if (!ed || !cfg) return
    cfg.editable = this.#editable()
    cfg.placeholder = this.getAttribute('placeholder') ?? undefined
    ed.view.dispatch(ed.view.state.tr.setMeta('addToHistory', false))
  }

  #onBlur = (e: FocusEvent): void => {
    if (!this.#changed || this.contains(e.relatedTarget as Node | null)) return
    this.#changed = false
    this.dispatchEvent(new Event('change', { bubbles: true }))
  }

  #start: string | null = null
  #startingText(): string {
    if (this.#start !== null) return this.#start
    const attr = this.getAttribute('value')
    const script = this.querySelector('script[type="text/markdown"]')
    this.#start = attr ?? dedent(script ? (script.textContent ?? '') : (this.textContent ?? ''))
    return this.#start
  }
}

/**
 * Text written indented inside HTML, with the common indent taken off and
 * blank edges trimmed. A first line written right after the opening tag
 * doesn't count toward the indent.
 */
export function dedent(text: string): string {
  const sameLine = !/^[ \t]*\n/.test(text)
  const lines = text
    .replace(/^[ \t]*\n/, '')
    .replace(/\s+$/, '')
    .split('\n')
  const rest = sameLine ? lines.slice(1) : lines
  const indents = rest.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)![0].length)
  const cut = indents.length ? Math.min(...indents) : 0
  const out = lines.map((l, i) => (sameLine && i === 0 ? l.trimStart() : l.slice(cut))).join('\n')
  return out ? `${out}\n` : ''
}

if (typeof customElements !== 'undefined' && !customElements.get('hatch-editor')) customElements.define('hatch-editor', HatchEditorElement)

declare global {
  interface HTMLElementTagNameMap {
    'hatch-editor': HatchEditorElement
  }
}
