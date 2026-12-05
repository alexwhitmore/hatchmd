import { createElement, useEffect, useLayoutEffect, useRef, type CSSProperties, type Ref } from 'react'
import { createEditor, type CreateEditorConfig, type Editor } from './editor.ts'
import type { EditorOptions, Extension } from './extension.ts'
import { hatchKit } from './kit.ts'

/** Props for `<HatchEditor>`. Every `EditorOptions` host callback works too, and always uses the latest one passed */
export interface HatchEditorProps extends EditorOptions {
  /** The Markdown to start with. Later changes to it are ignored: use `value` to drive it from state */
  defaultValue?: string
  /**
   * The Markdown, from your state. When it changes to something other than
   * what the editor holds, the editor takes it (undo still works).
   */
  value?: string
  /** Called with the new Markdown after every change */
  onChange?: (markdown: string, editor: Editor) => void
  /** Called when the caret or selection moves (live editing sends cursors with it) */
  onSelectionChange?: (editor: Editor) => void
  /** Set false for a read-only view. Can change at any time */
  editable?: boolean
  /** Extensions, read once when the editor starts. Defaults to `hatchKit()` (components, math, diagrams and the `/` menu) */
  extensions?: readonly Extension[]
  /** Set false to bring your own CSS (link `@hatch/editor/style.css`) instead of the styles the editor puts in the page */
  styles?: boolean
  /** The running editor, once it starts, for commands like `editor.commands.toggleBold()` */
  editorRef?: Ref<Editor | null>
  className?: string
  style?: CSSProperties
}

const own = new Set(['defaultValue', 'value', 'onChange', 'editable', 'extensions', 'styles', 'editorRef', 'className', 'style'])

/**
 * The Hatch editor as a React component. Markdown in, Markdown out.
 *
 * @example
 * ```tsx
 * import { HatchEditor } from '@hatch/editor/react'
 *
 * const [md, setMd] = useState('# Hello')
 * <HatchEditor value={md} onChange={setMd} placeholder="Write something…" />
 * ```
 *
 * It renders an empty element on the server and starts in the browser, so it
 * is safe in Next.js (add 'use client' to the file that uses it).
 */
export function HatchEditor(props: HatchEditorProps) {
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<Editor | null>(null)
  const latest = useRef(props)
  latest.current = props
  // The one options object the editor keeps. Its fields are refreshed on every render, and the
  // editor reads them when it needs them, so new callbacks, placeholder or editable apply at once
  const config = useRef<Partial<CreateEditorConfig<readonly Extension[]>>>({})
  const emitted = useRef<string | null>(null)
  const { value, editable = true, editorRef, className, style } = props

  useLayoutEffect(() => {
    const cfg = config.current
    const before = [cfg.editable, cfg.placeholder]
    for (const [k, v] of Object.entries(props)) if (!own.has(k)) (cfg as Record<string, unknown>)[k] = v
    cfg.editable = editable
    const ed = editor.current
    // Redraw so editable and the placeholder take their new values; an empty step changes nothing else
    if (ed && (before[0] !== cfg.editable || before[1] !== cfg.placeholder)) ed.view.dispatch(ed.view.state.tr.setMeta('addToHistory', false))
  })

  // Start once per mount
  useEffect(() => {
    if (!host.current) return
    const p = latest.current
    const cfg = Object.assign(config.current, {
      mount: host.current,
      content: p.value ?? p.defaultValue ?? '',
      editable: p.editable ?? true,
      extensions: p.extensions ?? hatchKit(),
      styles: p.styles,
      onChange: (e: Editor) => {
        const md = e.getMarkdown()
        emitted.current = md
        latest.current.onChange?.(md, e)
      },
    }) as CreateEditorConfig<readonly Extension[]>
    const ed = createEditor(cfg)
    editor.current = ed
    setRef(latest.current.editorRef, ed)
    return () => {
      setRef(latest.current.editorRef, null)
      ed.destroy()
      editor.current = null
    }
  }, [])

  useEffect(() => {
    const ed = editor.current
    // The text it just reported coming back as `value` (a controlled editor) needs no second look
    if (!ed || value === undefined || value === emitted.current) return
    if (ed.getMarkdown() !== value) ed.setMarkdown(value, { keepHistory: true })
  }, [value])

  useEffect(() => {
    setRef(editorRef, editor.current)
  }, [editorRef])

  return createElement('div', { ref: host, className, style })
}

function setRef<T>(ref: Ref<T> | undefined, value: T) {
  if (typeof ref === 'function') ref(value)
  else if (ref) (ref as { current: T }).current = value
}

export type { Editor }
