// Pictures, videos and web embeds in the editor: their nodes, views and the lightbox

import { formatImageLabel, type ImageAlign, type ImageLabel, isImage, isImageRow, isVideo, parseImageLabel, rowPart } from '@hatch/markdown'
import { type Chapter, parseChapters, type VideoPlayer, videoHtml, type WebEmbed, webEmbed, webEmbedSize } from '@hatch/blocks'
import type { Node } from 'prosemirror-model'
import { type Command, type EditorState, NodeSelection, Plugin } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'
import { defineExtension, type EditorOptions } from './extension.ts'
import { iconButton } from '@hatch/ui-dom'

/**
 * The view for both kinds of image (Markdown and ![[embed]]): loads the file,
 * shows it at its stored width, and lets you resize it by dragging the corner
 * (or with arrow keys once selected). Double-click opens it full size.
 */
/**
 * A video, map or design from the web. Nothing loads until it's clicked, so
 * opening a note never tells YouTube (or anyone) you're reading it.
 */
function webEmbedView(web: WebEmbed, url: string, title: string) {
  const box = document.createElement('span')
  box.className = 'hb-web h-web-embed'
  box.contentEditable = 'false'
  box.setAttribute('style', webEmbedSize(web))
  const play = document.createElement('button')
  play.type = 'button'
  play.className = 'h-web-play'
  play.innerHTML = '<span class="h-web-icon" aria-hidden="true">▶</span>'
  const label = document.createElement('span')
  label.className = 'h-web-label'
  label.textContent = title || web.label
  const from = document.createElement('span')
  from.className = 'h-web-from'
  from.textContent = `${web.provider} · loads when you click`
  play.append(label, from)
  play.setAttribute('aria-label', `Load ${title || web.label} from ${web.provider}`)
  const load = () => {
    const f = document.createElement('iframe')
    f.src = web.src
    f.title = title || web.label
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation allow-forms')
    f.allow = 'fullscreen; picture-in-picture; encrypted-media; clipboard-write'
    f.referrerPolicy = 'strict-origin-when-cross-origin'
    // The card stays on top until the player has drawn, so there's no blank frame in between
    f.className = 'h-web-loading'
    const focused = document.activeElement === play
    play.disabled = true
    f.addEventListener(
      'load',
      () => {
        f.classList.remove('h-web-loading')
        play.remove()
        if (focused) f.focus()
      },
      { once: true },
    )
    box.prepend(f)
  }
  play.addEventListener('mousedown', (e) => e.stopPropagation())
  play.addEventListener('click', (e) => {
    e.preventDefault()
    load()
  })
  box.append(play)
  box.dataset.url = url
  // Mouse and keys on the play button belong to it (Enter plays), not the editor
  return {
    dom: box,
    ignoreMutation: () => true,
    stopEvent: (e: Event) =>
      e.type.startsWith('mouse') || e.type === 'click' || e.type.startsWith('pointer') || (e.type.startsWith('key') && box.contains(e.target as globalThis.Node) && e.target !== box),
  }
}

let playerModule: Promise<typeof import('@hatch/blocks/video')> | null = null
const loadPlayer = () => (playerModule ??= import('@hatch/blocks/video'))

/** Each editor's videos, so their chapters follow the text under them */
const videoViews = new WeakMap<EditorView, Set<() => void>>()

/**
 * The chapters written right under a video: the next paragraph or list, when
 * every line of it starts with a time (see parseChapters).
 */
function chaptersAfter(view: EditorView, pos: number): Chapter[] {
  const $pos = view.state.doc.resolve(Math.min(pos, view.state.doc.content.size))
  for (let d = $pos.depth; d > 0; d--) {
    const index = $pos.index(d - 1)
    const parent = $pos.node(d - 1)
    if (!$pos.node(d).isTextblock) continue
    const next = index + 1 < parent.childCount ? parent.child(index + 1) : null
    return next ? parseChapters(next.textBetween(0, next.content.size, '\n', '\n')) : []
  }
  return []
}

/** A video in the vault: Hatch's player, which keeps its own keys and clicks */
function videoView(src: string, title: string, width: number | null, view: EditorView, getPos: () => number | undefined, kind: 'path' | 'wikilink', options: EditorOptions) {
  const holder = document.createElement('span')
  holder.innerHTML = videoHtml('', { title: title || src.split('/').pop()!, width })
  const box = holder.firstElementChild as HTMLElement
  box.classList.add('h-video')
  box.contentEditable = 'false'
  const video = box.querySelector('video')!
  let player: VideoPlayer | null = null
  let gone = false
  let chapters = ''
  const refresh = () => {
    const pos = getPos()
    if (pos === undefined || !player) return
    const next = chaptersAfter(view, pos)
    const sig = JSON.stringify(next)
    if (sig === chapters) return
    chapters = sig
    player.setChapters(next)
  }
  const start = (url: string | null) => {
    if (!url) {
      box.classList.add('missing')
      box.dataset.missing = src
      return
    }
    video.src = url
    // The player loads with the first video, so notes without one never pay for it.
    // Until then the video plays with the browser's own controls
    void loadPlayer().then(({ wireVideo }) => {
      if (gone) return
      player = wireVideo(box, { resumeKey: options.videoKey?.(src, kind) ?? null })
      // While the view is being made it has no position yet
      queueMicrotask(refresh)
    })
  }
  const isUrl = /^(https?|blob|data):/.test(src)
  if (isUrl) start(src)
  else {
    let got: Promise<string | null> | string | null = null
    try {
      got = options.resolveAsset?.(src, kind) ?? null
    } catch {}
    if (typeof got === 'string' || got === null) start(got)
    else got.then(start, () => start(null))
  }
  let set = videoViews.get(view)
  if (!set) videoViews.set(view, (set = new Set()))
  set.add(refresh)
  return {
    dom: box,
    ignoreMutation: () => true,
    // The player's keys and clicks are its own. Dragging the video still moves it
    stopEvent: (e: Event) => e.type !== 'dragstart' && e.type !== 'drop' && e.type !== 'dragover',
    destroy: () => {
      gone = true
      videoViews.get(view)?.delete(refresh)
      player?.destroy()
      video.removeAttribute('src')
      video.load()
    },
  }
}

/** Paragraphs that are only pictures: marked so the pictures sit side by side */
function imageRows(doc: Node) {
  const decos: Decoration[] = []
  doc.descendants((n, pos) => {
    if (n.type.name !== 'paragraph') return true
    if (n.childCount > 1) {
      const parts: ReturnType<typeof rowPart>[] = []
      n.forEach((c) => parts.push(rowPart({ type: c.type.name, src: c.attrs.src as string, target: c.attrs.target as string, embed: c.attrs.embed as boolean, text: c.text })))
      if (isImageRow(parts)) decos.push(Decoration.node(pos, pos + n.nodeSize, { class: 'h-image-row' }))
    }
    return false
  })
  return DecorationSet.create(doc, decos)
}

/** Two or more pictures on one line (or on lines with no blank line between) sit side by side */
function imageRowPlugin() {
  return new Plugin<DecorationSet>({
    state: {
      init: (_c, state) => imageRows(state.doc),
      apply: (tr, set) => (tr.docChanged ? imageRows(tr.doc) : set),
    },
    props: {
      decorations: function (state) {
        return this.getState(state)
      },
    },
  })
}

/** Chapters follow the text under each video as it's edited */
function videoChaptersPlugin() {
  return new Plugin({
    view: () => ({
      update(view, prev) {
        if (view.state.doc.eq(prev.doc)) return
        videoViews.get(view)?.forEach((f) => f())
      },
    }),
  })
}

/** The resize grip's mark: two short diagonal lines, pointing into the corner being dragged */
const RESIZE_GRIP =
  '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M8.5 2.5l-6 6M8.5 6.5l-2 2"/></svg>'

const ALIGNS: { align: ImageAlign; label: string; icon: 'alignLeft' | 'alignCenter' | 'alignRight' }[] = [
  { align: 'left', label: 'Align left', icon: 'alignLeft' },
  { align: 'center', label: 'Align center', icon: 'alignCenter' },
  { align: 'right', label: 'Align right', icon: 'alignRight' },
]

/** The smallest a picture can be dragged or stepped to, in pixels */
const MIN_IMAGE_WIDTH = 64
/** The space between the picture's edge and its toolbar or grip */
const TOOLS_GAP = 6

/**
 * Where the picture's toolbar goes. Inside its top-right corner when it fits there
 * with room left for the grip under it; on a small picture that would cover it, so
 * it moves just outside: beside it where the line has room, else above it.
 */
function toolsPlace(wrap: HTMLElement): 'end' | 'start' | 'above' | null | undefined {
  const tools = wrap.querySelector<HTMLElement>(':scope > .h-image-tools')
  const w = wrap.clientWidth
  const h = wrap.clientHeight
  if (!tools || !w || !h) return undefined
  const grip = wrap.querySelector<HTMLElement>(':scope > .h-image-handle')?.offsetHeight ?? 0
  if (tools.offsetWidth + 2 * TOOLS_GAP <= w && tools.offsetHeight + grip + 3 * TOOLS_GAP <= h) return null
  const line = wrap.parentElement?.getBoundingClientRect()
  const r = wrap.getBoundingClientRect()
  const need = tools.offsetWidth + TOOLS_GAP
  // A picture beside it in the same row takes that side's room
  const next = wrap.nextElementSibling?.classList.contains('h-image') ? wrap.nextElementSibling.getBoundingClientRect().left : line?.right
  const prev = wrap.previousElementSibling?.classList.contains('h-image') ? wrap.previousElementSibling.getBoundingClientRect().right : line?.left
  if (next !== undefined && next - r.right >= need) return 'end'
  if (prev !== undefined && r.left - prev >= need) return 'start'
  return 'above'
}
function setToolsPlace(wrap: HTMLElement, at: 'end' | 'start' | 'above' | null | undefined) {
  if (at === undefined) return
  if (at) wrap.dataset.tools = at
  else delete wrap.dataset.tools
}

let toolsObserver: ResizeObserver | null = null
/** Places the toolbar now and again whenever the picture changes size (a drag, a narrower window, the picture arriving) */
function watchToolsPlace(wrap: HTMLElement) {
  toolsObserver ??= new ResizeObserver((entries) => {
    // Every picture measured first, then every change made, so the page lays out once, not once per picture
    const places = entries.map((e) => [e.target as HTMLElement, toolsPlace(e.target as HTMLElement)] as const)
    for (const [wrap, at] of places) setToolsPlace(wrap, at)
  })
  toolsObserver.observe(wrap)
}

/** The picture's own toolbar, in its top-right corner: left, center and right. Shown on hover or when selected */
function alignTools(current: ImageAlign, pick: (align: ImageAlign, focused: boolean) => void) {
  const bar = document.createElement('span')
  bar.className = 'h-image-tools'
  bar.setAttribute('role', 'group')
  bar.setAttribute('aria-label', 'Image alignment')
  for (const a of ALIGNS) {
    const b = iconButton({ label: a.label, icon: a.icon, size: 'xs', pressed: a.align === current })
    b.dataset.alignTo = a.align
    // Keep the editor's selection: the press shouldn't move the caret first
    b.addEventListener('mousedown', (e) => e.preventDefault())
    b.addEventListener('click', (e) => {
      e.preventDefault()
      if (a.align !== current) pick(a.align, document.activeElement === b)
    })
    bar.append(b)
  }
  // A quick second press on a button isn't a double-click on the picture
  bar.addEventListener('dblclick', (e) => e.stopPropagation())
  return bar
}

/** The node view for a picture, video or web embed, from a Markdown image (`path`) or an embedded wikilink (`wikilink`) */
export function imageView(node: Node, view: EditorView, getPos: () => number | undefined, kind: 'path' | 'wikilink', options: EditorOptions) {
  const src = (kind === 'path' ? node.attrs.src : node.attrs.target) as string
  const labelText = (kind === 'path' ? node.attrs.alt : node.attrs.alias) as string | null
  const label = parseImageLabel(labelText, kind === 'path' ? 'alt' : 'alias')
  const { text: alt, width } = label
  const web = kind === 'path' ? webEmbed(src) : null
  if (web) return webEmbedView(web, src, alt)
  if (isVideo(src)) return videoView(src, alt, width, view, getPos, kind, options)
  const wrap = document.createElement('span')
  wrap.className = 'h-image'
  // Short hints, one per part: the picture opens, the corner resizes (Shift+Arrow does too, once it's selected)
  wrap.dataset.tip = 'Double-click to view'
  const img = document.createElement('img')
  img.alt = alt || ''
  img.draggable = false
  if (width) wrap.style.width = `${width}px`
  if (label.align && label.align !== 'left') wrap.dataset.align = label.align
  const handle = document.createElement('span')
  handle.className = 'h-image-handle'
  handle.setAttribute('aria-hidden', 'true')
  handle.dataset.tip = 'Drag to resize'
  handle.setAttribute('aria-keyshortcuts', 'Shift+ArrowRight Shift+ArrowLeft')
  handle.innerHTML = RESIZE_GRIP
  const tools = alignTools(label.align ?? 'left', (align, focused) => {
    if (!view.editable) return
    const pos = setLabel({ align }, true)
    // The view is drawn again with the new label: keep keyboard focus on the same button
    if (focused && pos !== undefined) (view.nodeDOM(pos) as HTMLElement | null)?.querySelector<HTMLElement>(`[data-align-to="${align}"]`)?.focus()
  })
  wrap.append(img, tools, handle)
  loadAsset(img, wrap, src, kind, options)
  if (typeof ResizeObserver !== 'undefined') watchToolsPlace(wrap)

  /** Writes a new width or alignment into the label, keeping the rest. Returns the image's position */
  const setLabel = (change: Partial<ImageLabel>, select = false) => {
    const pos = getPos()
    if (pos === undefined) return
    const value = formatImageLabel({ ...label, ...change }, kind === 'path' ? 'alt' : 'alias')
    const attrs = kind === 'path' ? { ...node.attrs, alt: value ?? '' } : { ...node.attrs, alias: value }
    const tr = view.state.tr.setNodeMarkup(pos, undefined, attrs)
    if (select) tr.setSelection(NodeSelection.create(tr.doc, pos))
    view.dispatch(tr)
    return pos
  }
  handle.addEventListener('pointerdown', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (!view.editable) return
    handle.setPointerCapture(e.pointerId)
    handle.classList.add('dragging')
    const startX = e.clientX
    const startW = wrap.getBoundingClientRect().width
    const max = view.dom.clientWidth
    let w = startW
    const move = (ev: PointerEvent) => {
      w = Math.round(Math.max(MIN_IMAGE_WIDTH, Math.min(max, startW + ev.clientX - startX)))
      wrap.style.width = `${w}px`
    }
    const up = () => {
      handle.classList.remove('dragging')
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      // Dragged to the column's edge: a picture at least that wide fills it with no width
      // written. A smaller one keeps its number, or it would fall back to its own size
      const next = w >= max - 2 && img.naturalWidth >= max ? null : w
      // When nothing changes in the text the view isn't drawn again, so match what's stored now
      wrap.style.width = next ? `${next}px` : width ? `${width}px` : ''
      if (next !== width) setLabel({ width: next, height: null })
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  })
  wrap.addEventListener('dblclick', () => img.src && openLightbox(img.src, alt, img))
  return {
    dom: wrap,
    ignoreMutation: () => true,
    stopEvent: (e: Event) => handle.contains(e.target as globalThis.Node) || tools.contains(e.target as globalThis.Node),
    destroy: () => toolsObserver?.unobserve(wrap),
  }
}

let lightbox: HTMLDialogElement | null = null
let shown: HTMLImageElement[] = []
let at = -1
let opener: HTMLImageElement | null = null
let returnFocus: HTMLElement | null = null
const MORPH = 'h-lightbox-picture'
const motion = () => typeof document.startViewTransition === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches
const onScreen = (im: HTMLImageElement) => im.isConnected && !!im.src && im.getClientRects().length > 0

/** One picture carries the shared name at a time, so the browser morphs it into the other */
function morph(from: HTMLElement | null, update: () => void, to: () => HTMLElement | null) {
  if (!motion() || !from || !onScreen(from as HTMLImageElement)) {
    update()
    return
  }
  from.style.viewTransitionName = MORPH
  const t = document.startViewTransition(() => {
    from.style.viewTransitionName = ''
    update()
    const el = to()
    if (el) el.style.viewTransitionName = MORPH
  })
  void t.finished.finally(() => {
    const el = to()
    if (el) el.style.viewTransitionName = ''
  })
}

function lightboxParts(d: HTMLDialogElement) {
  return {
    img: d.querySelector<HTMLImageElement>(':scope > img')!,
    prev: d.querySelector<HTMLButtonElement>('.h-lightbox-prev')!,
    next: d.querySelector<HTMLButtonElement>('.h-lightbox-next')!,
    count: d.querySelector<HTMLElement>('.h-lightbox-count')!,
    steps: d.querySelector<HTMLElement>('.h-lightbox-steps')!,
  }
}

function showPicture(i: number) {
  const { img, prev, next, count, steps } = lightboxParts(lightbox!)
  at = i
  const im = shown[i]!
  img.src = im.currentSrc || im.src
  img.alt = im.alt
  lightbox!.setAttribute('aria-label', im.alt || 'Image')
  const many = shown.length > 1
  // On the wrapper: the app's button styles would show a hidden icon button
  steps.hidden = !many
  prev.disabled = i === 0
  next.disabled = i === shown.length - 1
  count.textContent = many ? `${i + 1} of ${shown.length}` : ''
  for (const j of [i - 1, i + 1]) if (shown[j]) new globalThis.Image().src = shown[j].currentSrc || shown[j].src
}

function stepPicture(d: number) {
  const i = Math.max(0, Math.min(shown.length - 1, at + d))
  if (i === at) return
  const pre = new globalThis.Image()
  pre.src = shown[i]!.currentSrc || shown[i]!.src
  const go = () => {
    showPicture(i)
    const { prev, next } = lightboxParts(lightbox!)
    // The button you pressed can turn off at either end: keep focus in the viewer
    if ((d < 0 ? prev : next).disabled) (d < 0 ? next : prev).focus()
  }
  pre.decode().then(go, go)
}

function closeLightbox() {
  if (!lightbox?.open) return
  const im = shown[at]
  // Land on the picture you ended on, scrolled into view the way a photos app does
  if (im && im !== opener && im.isConnected) im.scrollIntoView({ block: 'nearest' })
  morph(
    lightboxParts(lightbox).img,
    () => {
      lightbox!.close()
      // Back to where you were, usually the note, without jumping
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
    },
    () => im ?? null,
  )
}

function buildLightbox(): HTMLDialogElement {
  const d = document.createElement('dialog')
  d.className = 'h-lightbox'
  d.setAttribute('aria-label', 'Image')
  d.innerHTML = '<img alt="">'
  // The shared icon buttons, in their on-image colors. The bar pins close to the corner
  const bar = document.createElement('div')
  bar.className = 'h-lightbox-bar'
  bar.append(iconButton({ label: 'Close', icon: 'x', variant: 'on-image', className: 'h-lightbox-close' }))
  const prev = iconButton({ label: 'Previous picture', icon: 'back', variant: 'on-image', className: 'h-lightbox-step h-lightbox-prev' })
  const next = iconButton({ label: 'Next picture', icon: 'forward', variant: 'on-image', className: 'h-lightbox-step h-lightbox-next' })
  const count = document.createElement('p')
  count.className = 'h-lightbox-count'
  count.setAttribute('aria-live', 'polite')
  const steps = document.createElement('div')
  steps.className = 'h-lightbox-steps'
  steps.append(prev, next, count)
  d.append(bar, steps)
  let swiped = false
  let sx = 0
  let sy = 0
  let touch = false
  d.addEventListener('click', (e) => {
    if (swiped) {
      swiped = false
      return
    }
    const b = (e.target as Element).closest?.('.h-lightbox-step')
    if (b) stepPicture(b === prev ? -1 : 1)
    else closeLightbox()
  })
  d.addEventListener('cancel', (e) => {
    e.preventDefault()
    closeLightbox()
  })
  d.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || shown.length < 2) return
    const rtl = getComputedStyle(d).direction === 'rtl' ? -1 : 1
    const step = { ArrowRight: rtl, ArrowLeft: -rtl, Home: -at, End: shown.length - 1 - at }[e.key]
    if (!step) return
    e.preventDefault()
    stepPicture(step)
  })
  d.addEventListener('pointerdown', (e) => {
    touch = e.pointerType !== 'mouse'
    sx = e.clientX
    sy = e.clientY
  })
  d.addEventListener('pointerup', (e) => {
    if (!touch || shown.length < 2) return
    const dx = e.clientX - sx
    const dy = e.clientY - sy
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      swiped = true
      stepPicture(dx < 0 ? 1 : -1)
      setTimeout(() => (swiped = false), 400)
    }
  })
  document.body.append(d)
  return d
}

/**
 * Full-size view of a picture. Pass the picture it opens from (`from`) and it grows out of it,
 * and the arrows, arrow keys or a swipe step through the other pictures in the same note.
 * Esc, a click outside the arrows or the close button shrinks it back.
 */
export function openLightbox(url: string, alt: string, from?: HTMLImageElement | null) {
  lightbox ??= buildLightbox()
  if (lightbox.open) return
  const root = from?.closest('.ProseMirror')
  const pictures = root ? [...root.querySelectorAll<HTMLImageElement>('.h-image:not(.missing):not(.loading) img')].filter(onScreen) : []
  if (from && !pictures.includes(from)) pictures.unshift(from)
  if (!pictures.length) {
    // A picture with nothing on the page to grow from, such as an attachment's file
    const im = document.createElement('img')
    im.src = url
    im.alt = alt
    pictures.push(im)
  }
  shown = pictures
  opener = from ?? null
  const i = Math.max(0, from ? shown.indexOf(from) : 0)
  returnFocus = document.activeElement as HTMLElement | null
  morph(
    from ?? null,
    () => {
      showPicture(i)
      lightbox!.showModal()
      lightbox!.querySelector<HTMLButtonElement>('.h-lightbox-close')!.focus()
    },
    () => lightboxParts(lightbox!).img,
  )
}

/** Images and embedded files, with width handling and a full-size view. */
export const Image = defineExtension({
  name: 'image',
  nodes: {
    image: {
      inline: true,
      group: 'inline',
      draggable: true,
      attrs: { src: {}, alt: { default: '' }, title: { default: null } },
      parseDOM: [{ tag: 'img[src]', getAttrs: (d) => ({ src: d.getAttribute('src'), alt: d.getAttribute('alt') ?? '' }) }],
      toDOM: (node) => ['img', { src: node.attrs.src as string, alt: node.attrs.alt as string | null }],
    },
  },
  keymap: () => {
    // With an image selected: Enter opens it, arrows resize it
    const selectedImage = (state: EditorState) => {
      const sel = state.selection as NodeSelection
      const n = sel.node
      return n && (n.type.name === 'image' || (n.type.name === 'wikilink' && n.attrs.embed && isImage(String(n.attrs.target)))) ? { n, pos: sel.from } : null
    }
    const resize =
      (delta: number): Command =>
      (state, dispatch, view) => {
        const hit = selectedImage(state)
        if (!hit || !view) return false
        const dom = view.nodeDOM(hit.pos) as HTMLElement | null
        const kind = hit.n.type.name === 'image' ? 'alt' : 'alias'
        const label = parseImageLabel(hit.n.attrs[kind] as string | null, kind)
        const cur = label.width ?? Math.round(dom?.getBoundingClientRect().width ?? 400)
        const w = Math.max(MIN_IMAGE_WIDTH, cur + delta)
        if (dispatch) {
          const value = formatImageLabel({ ...label, width: w, height: null }, kind)
          const tr = state.tr.setNodeMarkup(hit.pos, undefined, { ...hit.n.attrs, [kind]: kind === 'alt' ? (value ?? '') : value })
          dispatch(tr.setSelection(NodeSelection.create(tr.doc, hit.pos)))
        }
        return true
      }
    return {
      'Shift-ArrowRight': resize(40),
      'Shift-ArrowLeft': resize(-40),
      Enter: (state, _d, view) => {
        const hit = selectedImage(state)
        const img = hit && view ? (view.nodeDOM(hit.pos) as HTMLElement | null)?.querySelector('img') : null
        if (!img?.src) return false
        openLightbox(img.src, img.alt, img)
        return true
      },
    }
  },
  plugins: () => [videoChaptersPlugin(), imageRowPlugin()],
  nodeViews: ({ options }) => ({
    image: (node, view, getPos) => imageView(node, view, getPos, 'path', options),
  }),
})

function loadAsset(img: HTMLImageElement, wrap: HTMLElement, src: string, kind: 'path' | 'wikilink', options: EditorOptions) {
  const { resolveAsset: resolve, imageSizes: sizes } = options
  // Seen before: the image takes its own size now and appears in place, with no placeholder and no fade
  const known = sizes?.get(src, kind)
  if (known) {
    img.width = known.width
    img.height = known.height
    wrap.classList.add('sized')
  } else wrap.classList.add('loading')
  img.decoding = 'async'
  const done = (url: string | null) => {
    // Reading the file told the app its size (from the header): take the final box now, before the picture decodes
    const now = known ?? (url ? sizes?.get(src, kind) : null)
    if (now && !known) {
      img.width = now.width
      img.height = now.height
    }
    wrap.classList.remove('loading')
    if (url) {
      img.src = url
      const ready = () => {
        wrap.classList.add('ready')
        const size = { width: img.naturalWidth, height: img.naturalHeight }
        if (sizes && size.width && size.height && (size.width !== known?.width || size.height !== known?.height)) sizes.set(src, kind, size)
      }
      // A picture the page already holds is there now: show it in this frame
      if (img.complete && img.naturalWidth) ready()
      else void img.decode?.().then(ready, ready)
    } else {
      wrap.classList.add('missing')
      wrap.dataset.missing = src
    }
  }
  if (/^https?:/.test(src) && !/\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)(\?|#|$)/i.test(src)) {
    // A web page that isn't a picture: show it as a link card instead of a broken image.
    // Addresses that end like pictures stay pictures, so a flaky network never turns them into cards.
    img.addEventListener(
      'error',
      () => {
        let host = src
        try {
          host = new URL(src).hostname.replace(/^www\./, '')
        } catch {}
        wrap.classList.remove('loading', 'ready')
        wrap.classList.add('h-link-card')
        const a = document.createElement('a')
        a.href = src
        a.target = '_blank'
        a.rel = 'noopener noreferrer'
        a.className = 'h-link-card-a'
        const t = document.createElement('span')
        t.className = 'h-link-card-title'
        t.textContent = img.alt || src.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
        const h = document.createElement('span')
        h.className = 'h-link-card-host'
        h.textContent = host
        a.append(t, h)
        a.addEventListener('mousedown', (e) => e.stopPropagation())
        wrap.replaceChildren(a)
      },
      { once: true },
    )
  }
  if (/^(https?|data|blob):/.test(src)) return done(src)
  if (!resolve) return done(null)
  let got: Promise<string | null> | string | null
  try {
    got = resolve(src, kind)
  } catch {
    return done(null)
  }
  // An address the host already has is used at once, so an image shown before never blinks
  if (typeof got === 'string' || got === null) return done(got)
  const pending = got
  void (async () => done(await pending.catch(() => null)))()
}
