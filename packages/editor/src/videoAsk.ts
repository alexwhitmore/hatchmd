import { VIDEO_FILE, webEmbed } from '@hatch/blocks'
import { button, input as field, visibleViewport } from '@hatch/ui-dom'
import type { EditorView } from 'prosemirror-view'
import { pickVideos } from './editor.ts'

/** Web addresses that are videos: a YouTube, Vimeo or Loom page, or a video file on the web */
function videoLink(raw: string): string | null {
  const url = raw.trim()
  const web = webEmbed(url)
  if (web) return ['YouTube', 'Vimeo', 'Loom'].includes(web.provider) ? url : null
  try {
    const u = new URL(url)
    return (u.protocol === 'https:' || u.protocol === 'http:') && VIDEO_FILE.test(u.pathname) ? url : null
  } catch {
    return null
  }
}

/** Put a video on a line of its own at the caret: the empty line it's on, or a new one after */
function placeVideo(view: EditorView, src: string) {
  const { schema, selection } = view.state
  const node = schema.nodes.paragraph!.create(null, schema.nodes.image!.create({ src, alt: '' }))
  const { $from } = selection
  const empty = $from.parent.isTextblock && $from.parent.content.size === 0 && $from.depth > 0
  const tr = empty ? view.state.tr.replaceWith($from.before(), $from.after(), node) : view.state.tr.replaceSelectionWith(node)
  view.dispatch(tr.scrollIntoView())
}

let open: (() => void) | null = null

/**
 * The /video box at the caret: paste a YouTube, Vimeo or Loom link, or choose
 * a file from the device. Escape, or clicking away, closes it.
 */
export function askForVideo(view: EditorView): void {
  open?.()
  const box = document.createElement('div')
  box.className = 'h-toolbar sm h-bubble h-video-ask'
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-label', 'Add a video')
  const form = document.createElement('form')
  form.className = 'h-bubble-link'
  const link = field({ size: 'sm', className: 'h-bubble-input', placeholder: 'Paste a YouTube, Vimeo or Loom link', ariaLabel: 'Video link', type: 'url' })
  const note = document.createElement('span')
  note.className = 'h-bubble-note'
  note.id = 'h-video-ask-note'
  note.setAttribute('role', 'status')
  note.hidden = true
  form.append(link, button({ label: 'Add', size: 'sm', type: 'submit' }), button({ label: 'Choose a file', size: 'sm', variant: 'ghost', onClick: () => (close(), pickVideos(view)) }), note)
  box.append(form)
  document.body.append(box)

  const at = view.coordsAtPos(view.state.selection.from)
  const w = box.offsetWidth
  const v = visibleViewport()
  box.style.left = `${Math.max(v.left + 8, Math.min(v.right - w - 8, at.left))}px`
  box.style.top = `${Math.max(v.top + 8, Math.min(v.bottom - box.offsetHeight - 8, at.bottom + 6))}px`
  // After the menu that opened it hands focus back to the note
  queueMicrotask(() => link.focus())

  const close = (refocus = false) => {
    if (open !== closer) return
    open = null
    box.remove()
    document.removeEventListener('pointerdown', away, true)
    if (refocus) view.focus()
  }
  const closer = () => close()
  open = closer
  const away = (e: Event) => !box.contains(e.target as Node) && close()
  document.addEventListener('pointerdown', away, true)

  form.addEventListener('submit', (e) => {
    e.preventDefault()
    const src = videoLink(link.value)
    if (!src) {
      note.textContent = link.value.trim() ? "That link isn't a video Hatch can show" : 'Paste a link, or choose a file'
      note.hidden = false
      link.setAttribute('aria-invalid', 'true')
      link.setAttribute('aria-describedby', note.id)
      link.focus()
      return
    }
    close()
    placeVideo(view, src)
    view.focus()
  })
  link.addEventListener('input', () => {
    note.hidden = true
    link.removeAttribute('aria-invalid')
  })
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    close(true)
  })
}
