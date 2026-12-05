import { toggleMark } from 'prosemirror-commands'
import type { MarkType } from 'prosemirror-model'
import { type EditorState, NodeSelection, Plugin, PluginKey, TextSelection } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { aiPanel, aiTransaction } from './askAi.ts'
import { commentSelection } from './comments.ts'
import type { EditorOptions } from './extension.ts'
import { type IconName, iconButton, input as field, linkButton, toolbarSeparator, visibleViewport } from '@hatch/ui-dom'

/**
 * The toolbar over selected text: bold, italic, strikethrough, code,
 * highlight and link. Cmd+K with text selected opens it straight on the link
 * field. With the caret inside a link, it shows where the link goes, with
 * Edit, Open and Remove.
 *
 * A link can be a web address or a note: anything that isn't a web address
 * becomes a [[note|text]] link, so it keeps working when the note moves.
 *
 * With `options.ai`, Ask AI opens a field where the person says what to
 * change, and the new text waits under it for Replace (see askAi.ts).
 */

/** `link`: the link field is open. `ai`: the Ask AI panel is open. `dismissed`: Escape hid the toolbar for this selection */
export interface BubbleState {
  link: boolean
  ai?: boolean
  dismissed?: boolean
}

export const bubbleKey = new PluginKey<BubbleState>('h-bubble')

/** What the text typed into the link field turns out to be */
export type LinkTarget = { kind: 'none' } | { kind: 'url'; href: string } | { kind: 'note'; target: string } | { kind: 'blocked' }

/** The only kinds of address a link may have */
const ALLOWED_SCHEMES = new Set(['http', 'https', 'mailto', 'tel'])
const SCHEME = /^([a-z][a-z0-9+.-]*):(?=\S)/i
/** A bare domain: its last part is letters, two or more, so "v1.2" is not one */
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i
const EMAIL = /^[^\s@/:]+@(?:[a-z0-9-]+\.)+[a-z]{2,}$/i

/** A note name that is safe inside [[ ]]: no brackets, bars or line breaks, and no alias */
const noteTarget = (value: string) =>
  value
    .replace(/^\[\[|\]\]$/g, '')
    .split('|')[0]!
    .replace(/[[\]]/g, '')
    .replace(/[\r\n]+/g, ' ')
    .trim()

/**
 * Decide what a typed link is. Anything with a `scheme:` is an address, and
 * only http, https, mailto and tel are let through. A bare domain becomes
 * https, unless a note has that very name (`noteExists`). Everything else is
 * the name of a note.
 */
export function classifyLink(raw: string, noteExists?: (target: string) => boolean): LinkTarget {
  const value = raw.trim()
  if (!value) return { kind: 'none' }
  const note = (): LinkTarget => {
    const target = noteTarget(value)
    return target ? { kind: 'note', target } : { kind: 'blocked' }
  }
  if (/^\[\[[\s\S]*\]\]$/.test(value)) return note()
  // "example.com:8080" is a domain with a port, not a scheme
  const scheme = DOMAIN.test(value) ? null : SCHEME.exec(value)?.[1]!.toLowerCase()
  if (scheme && ALLOWED_SCHEMES.has(scheme)) return { kind: 'url', href: value }
  if (noteExists?.(value)) return note()
  if (scheme) return { kind: 'blocked' }
  if (EMAIL.test(value)) return { kind: 'url', href: `mailto:${value}` }
  if (DOMAIN.test(value)) return { kind: 'url', href: `https://${value}` }
  return note()
}

/** Links the toolbar will show as a link and open: web pages and mail */
export const canOpenLink = (href: string) => /^(https?:\/\/|mailto:)\S/i.test(href)

/** The range of the link mark around `pos`, if any */
function linkAt(state: EditorState, pos: number): { from: number; to: number; href: string } | null {
  const type = state.schema.marks.link
  if (!type) return null
  const $pos = state.doc.resolve(pos)
  const parent = $pos.parent
  // Runs of text with the same link, then the one around pos
  const runs: { from: number; to: number; href: string }[] = []
  let at = $pos.start()
  for (let i = 0; i < parent.childCount; i++) {
    const child = parent.child(i)
    const mark = type.isInSet(child.marks)
    const from = at
    at += child.nodeSize
    if (!mark) continue
    const last = runs[runs.length - 1]
    if (last && last.to === from && last.href === mark.attrs.href) last.to = at
    else runs.push({ from, to: at, href: mark.attrs.href as string })
  }
  return runs.find((r) => pos > r.from && pos < r.to) ?? null
}

/** A [[note]] link that is selected (clicked, or reached with the arrow keys) */
function noteLinkAt(state: EditorState): { pos: number; target: string; text: string } | null {
  const sel = state.selection
  if (!(sel instanceof NodeSelection) || sel.node.type.name !== 'wikilink' || sel.node.attrs.embed) return null
  const target = sel.node.attrs.target as string
  const alias = sel.node.attrs.alias as string | null
  return { pos: sel.from, target, text: alias ?? target.replace(/\.md$/, '').split('/').pop()! }
}

/** What a typed link will do, said plainly under the field */
function linkHint(link: LinkTarget, noteExists?: (target: string) => boolean): string {
  if (link.kind === 'url')
    return link.href.startsWith('mailto:') ? `Emails ${link.href.slice(7)}` : link.href.startsWith('tel:') ? `Calls ${link.href.slice(4)}` : `Opens ${link.href.replace(/^https?:\/\//, '')}`
  if (link.kind === 'note') return noteExists?.(link.target) ? `Links to the note “${link.target}”` : `Links to a new note “${link.target}”`
  if (link.kind === 'blocked') return "That kind of link isn't allowed"
  return ''
}

const hasMark = (state: EditorState, type: MarkType | undefined) => {
  if (!type) return false
  const { from, to, empty, $from } = state.selection
  return empty ? !!type.isInSet(state.storedMarks ?? $from.marks()) : state.doc.rangeHasMark(from, to, type)
}

/** Where the toolbar may show: text selected in ordinary text, not code */
/** Text is selected, outside code: in one block, or running across several (a few lines of notes) */
const textSelected = (state: EditorState) => {
  const sel = state.selection
  const prose = (p: typeof sel.$from.parent) => p.isTextblock && !p.type.spec.code
  return sel instanceof TextSelection && !sel.empty && prose(sel.$from.parent) && prose(sel.$to.parent)
}

/** The selection stays inside one block. Ask AI rewrites only that much */
const oneBlock = (state: EditorState) => state.selection.$from.sameParent(state.selection.$to)

const OFF: BubbleState = { link: false, dismissed: false }

export function bubblePlugin(options: EditorOptions = {}) {
  // Set by the view, so the key handlers can reach the toolbar
  let barShown: () => boolean = () => false
  let focusBar: () => void = () => {}
  return new Plugin<BubbleState>({
    key: bubbleKey,
    state: {
      init: () => OFF,
      apply: (tr, prev, oldState, newState) => {
        const meta = tr.getMeta(bubbleKey) as BubbleState | undefined
        if (meta) return { ...OFF, ...meta }
        if (!prev.link && !prev.ai && !prev.dismissed) return prev
        // An edit elsewhere (someone typing in a shared note, a save rewriting
        // a link) only shifts the selection. The field stays open through it.
        // It closes when the person moves the selection, or its text is gone.
        const same = newState.selection.eq(oldState.selection.map(tr.doc, tr.mapping))
        if (!same) return OFF
        if ((prev.link || prev.ai) && newState.selection.empty) return OFF
        return prev
      },
    },
    props: {
      // The text Ask AI is about stays marked while the field has the focus
      decorations(state) {
        if (!bubbleKey.getState(state)?.ai || state.selection.empty) return null
        const { from, to } = state.selection
        return DecorationSet.create(state.doc, [Decoration.inline(from, to, { class: 'h-ai-picked' })])
      },
      handleKeyDown(view, e) {
        if (e.isComposing) return false
        const { state } = view
        const here = () => textSelected(state) || (state.selection.empty && !!linkAt(state, state.selection.from)) || !!noteLinkAt(state)
        if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
          const inLink = state.selection.empty ? linkAt(state, state.selection.from) : null
          if (!textSelected(state) && !inLink && !noteLinkAt(state)) return false
          e.preventDefault()
          if (inLink) view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, inLink.from, inLink.to)))
          view.dispatch(view.state.tr.setMeta(bubbleKey, { link: true }))
          return true
        }
        // Escape puts the toolbar away and leaves the selection as it is
        if (e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
          if (!barShown() || !here()) return false
          view.dispatch(state.tr.setMeta(bubbleKey, { link: false, dismissed: true }))
          return true
        }
        // Alt+F10 moves into the toolbar, as in most editors
        if (e.key === 'F10' && e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
          if (!view.editable || !here()) return false
          if (bubbleKey.getState(state)!.dismissed) view.dispatch(state.tr.setMeta(bubbleKey, { link: false }))
          focusBar()
          return true
        }
        return false
      },
    },
    view(view) {
      const bar = document.createElement('div')
      // The shared toolbar and its small icon buttons. h-bubble places it and holds the link field
      bar.className = 'h-toolbar sm h-bubble'
      bar.setAttribute('role', 'toolbar')
      bar.setAttribute('aria-label', 'Format text')
      bar.setAttribute('aria-keyshortcuts', 'Alt+F10')
      bar.hidden = true
      document.body.append(bar)
      let dragging = false
      let shownFor = ''
      let focusNext: HTMLElement | null = null
      /** Stops an Ask AI answer still on its way, when the panel goes */
      let stopAi = () => {}

      /** What the arrow keys move between */
      const stops = () => [...bar.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]')]
      /** One Tab stop for the whole toolbar. The link form keeps its own Tab order */
      const rove = (current?: HTMLElement) => {
        if (bar.querySelector('form')) return
        const all = stops()
        const on = current && all.includes(current) ? current : all[0]
        for (const el of all) el.tabIndex = el === on ? 0 : -1
      }
      const hide = () => {
        bar.hidden = true
        shownFor = ''
        stopAi()
      }

      const button = (name: IconName, label: string, run: (byKeyboard: boolean) => void, o: { active?: boolean; keys?: string } = {}) => {
        const b = iconButton({
          label,
          icon: name,
          size: 'sm',
          iconSize: 16,
          keepFocus: true,
          ...(o.active ? { pressed: true } : {}),
          ...(o.keys ? { hotkey: o.keys } : {}),
        })
        b.addEventListener('click', () => {
          // A pointer never takes focus from the text (mousedown is cancelled),
          // so focus in the toolbar means it's being used from the keyboard
          const byKeyboard = bar.contains(document.activeElement)
          run(byKeyboard)
          // The buttons were redrawn: stay on the one that was pressed
          if (byKeyboard && !bar.hidden && !view.hasFocus() && !bar.contains(document.activeElement)) {
            const again = stops().find((x) => x.getAttribute('aria-label') === label) ?? stops()[0]
            rove(again)
            again?.focus()
          }
        })
        return b
      }
      const mark = (name: string) => (byKeyboard: boolean) => {
        const type = view.state.schema.marks[name]
        if (type) toggleMark(type)(view.state, view.dispatch)
        if (!byKeyboard) view.focus()
      }
      const closeLink = () => {
        view.dispatch(view.state.tr.setMeta(bubbleKey, { link: false }))
        view.focus()
      }

      /** Apply what was typed. False when it isn't a link we allow */
      const applyLink = (raw: string): boolean => {
        const { state } = view
        const { from, to } = state.selection
        const linkType = state.schema.marks.link!
        const link = classifyLink(raw, options.linkExists)
        if (link.kind === 'blocked') return false
        // A selected [[note]] link: its words come back as text, then get the new link
        const noteLink = noteLinkAt(state)
        if (noteLink) {
          const words = state.schema.text(noteLink.text)
          let tr = state.tr.replaceWith(
            from,
            to,
            link.kind === 'url'
              ? words.mark([linkType.create({ href: link.href })])
              : link.kind === 'note' && state.schema.nodes.wikilink
                ? state.schema.nodes.wikilink.create({ target: link.target, alias: noteLink.text !== link.target ? noteLink.text : null })
                : words,
          )
          tr = tr.setMeta(bubbleKey, { link: false })
          view.dispatch(tr)
          view.focus()
          return true
        }
        let tr = state.tr.removeMark(from, to, linkType)
        if (link.kind === 'url') tr = tr.addMark(from, to, linkType.create({ href: link.href }))
        else if (link.kind === 'note') {
          const wikilink = state.schema.nodes.wikilink
          // Without note links in this editor, the words are taken as an address
          if (!wikilink) tr = tr.addMark(from, to, linkType.create({ href: `https://${link.target}` }))
          else {
            // A note: [[Note|selected text]]
            const text = state.doc.textBetween(from, to)
            tr = tr.replaceWith(from, to, wikilink.create({ target: link.target, alias: text && text !== link.target ? text : null }))
          }
        }
        view.dispatch(tr.setMeta(bubbleKey, { link: false }))
        view.focus()
        return true
      }

      const linkForm = (current: string) => {
        const form = document.createElement('form')
        form.className = 'h-bubble-link'
        const input = field({ size: 'sm', className: 'h-bubble-input', placeholder: 'Paste a link, or type a note name', ariaLabel: 'Link to', value: current })
        const note = document.createElement('span')
        note.className = 'h-bubble-note'
        note.id = `h-bubble-note-${++noteSeq}`
        note.setAttribute('role', 'status')
        note.hidden = true
        form.append(
          input,
          button('check', 'Apply link', () => form.requestSubmit()),
        )
        if (current) form.append(button('unlink', 'Remove link', () => applyLink('')))
        form.append(note)
        form.addEventListener('submit', (e) => {
          e.preventDefault()
          if (applyLink(input.value)) return
          note.textContent = "That kind of link isn't allowed"
          note.classList.remove('is-hint')
          note.hidden = false
          input.setAttribute('aria-invalid', 'true')
          input.setAttribute('aria-describedby', note.id)
          input.focus()
          draw()
        })
        // Says what the link will do as you type: a web page, or a note (new or not)
        const hint = () => {
          const text = linkHint(classifyLink(input.value, options.linkExists), options.linkExists)
          const blocked = text === "That kind of link isn't allowed"
          note.textContent = text
          note.hidden = !text
          note.classList.toggle('is-hint', !blocked)
          if (!blocked) {
            input.removeAttribute('aria-invalid')
            input.removeAttribute('aria-describedby')
          }
          draw()
        }
        input.addEventListener('input', hint)
        if (current) queueMicrotask(hint)
        form.addEventListener('keydown', (e) => {
          if (e.key !== 'Escape') return
          e.preventDefault()
          e.stopPropagation()
          closeLink()
        })
        return { form, input }
      }

      const draw = () => {
        const { state } = view
        const plugin = bubbleKey.getState(state)!
        const caretLink = state.selection.empty ? linkAt(state, state.selection.from) : null
        const noteLink = noteLinkAt(state)
        const show = view.hasFocus() || bar.contains(document.activeElement)
        if (!view.editable || dragging || !show || plugin.dismissed || (!textSelected(state) && !caretLink && !noteLink)) return hide()
        // The link field is drawn once and kept while it's open: an edit
        // elsewhere moves the selection, and must not wipe what was typed
        const ai = options.ai && (options.ai.enabled?.() ?? true) && oneBlock(state) ? options.ai : null
        const key =
          plugin.ai && ai
            ? 'ai'
            : plugin.link
              ? 'link'
              : `${state.selection.from}:${state.selection.to}:${caretLink?.href ?? ''}:${noteLink?.target ?? ''}:${!!ai}:${['strong', 'em', 'strike', 'code', 'highlight', 'link'].map((m) => hasMark(state, state.schema.marks[m])).join()}`
        if (key !== shownFor) {
          shownFor = key
          stopAi()
          bar.classList.toggle('is-ai', key === 'ai')
          if (key === 'ai' && ai) {
            const { from, to } = state.selection
            const original = state.doc.textBetween(from, to, '\n')
            const panel = aiPanel({
              ai,
              state: () => view.state,
              apply: (text, mode) => {
                const s = view.state
                if (s.selection.empty || s.doc.textBetween(s.selection.from, s.selection.to, '\n') !== original) return false
                const tr = aiTransaction(s, text, mode)
                if (!tr) return false
                view.dispatch(tr.setMeta(bubbleKey, { ai: false }).scrollIntoView())
                view.focus()
                return true
              },
              close: () => {
                view.dispatch(view.state.tr.setMeta(bubbleKey, { ai: false }))
                view.focus()
              },
              moved: () => {
                if (!bar.hidden) place()
              },
            })
            stopAi = panel.stop
            bar.replaceChildren(panel.el)
            focusNext = panel.first
          } else if (plugin.link) {
            const { form, input } = linkForm(noteLink?.target ?? linkAt(state, state.selection.from)?.href ?? '')
            bar.replaceChildren(form)
            focusNext = input
          } else if (noteLink) {
            // A [[note]] link: where it goes, then Edit, Open and Remove
            const where = linkButton({
              label: noteLink.target.replace(/\.md$/, ''),
              title: 'Open note',
              className: 'h-bubble-href',
              keepFocus: true,
              onClick: (e) => options.onOpenLink?.(noteLink.target, { newPane: e.metaKey || e.ctrlKey }),
            })
            bar.replaceChildren(
              where,
              button('link2', 'Edit link', () => view.dispatch(view.state.tr.setMeta(bubbleKey, { link: true })), { keys: 'Mod-k' }),
              button('external', 'Open note', () => options.onOpenLink?.(noteLink.target, { newPane: false })),
              button('panel', 'Open in peek', () => options.onOpenLink?.(noteLink.target, { newPane: false, peek: true })),
              button('unlink', 'Remove link', () => {
                const { state: s } = view
                view.dispatch(s.tr.replaceWith(s.selection.from, s.selection.to, s.schema.text(noteLink.text)))
                view.focus()
              }),
            )
          } else if (caretLink) {
            // Only web and mail links are live here. Anything else is shown as text
            const live = canOpenLink(caretLink.href)
            const where = document.createElement(live ? 'a' : 'span')
            where.className = live ? 'h-linkbtn h-bubble-href' : 'h-bubble-href is-plain'
            where.textContent = caretLink.href.replace(/^https?:\/\//, '')
            if (where instanceof HTMLAnchorElement) {
              where.href = caretLink.href
              where.target = '_blank'
              where.rel = 'noopener noreferrer'
            }
            where.addEventListener('mousedown', (e) => e.preventDefault())
            // A link to a heading in this note goes there
            const heading = !live && /^#./.test(caretLink.href) && options.onOpenHeading ? caretLink.href.slice(1) : null
            const open = button('external', heading ? 'Go to heading' : 'Open link', () => {
              if (live) window.open(caretLink.href, '_blank', 'noopener')
              else if (heading) {
                let id = heading
                try {
                  id = decodeURIComponent(heading)
                } catch {}
                options.onOpenHeading?.(id)
              }
            })
            if (!live && !heading) {
              open.disabled = true
              open.dataset.tip = "This link can't be opened from here"
            }
            bar.replaceChildren(
              where,
              button(
                'link',
                'Edit link',
                () => {
                  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, caretLink.from, caretLink.to)).setMeta(bubbleKey, { link: true }))
                },
                { keys: 'Mod-k' },
              ),
              open,
              button('unlink', 'Remove link', () => {
                view.dispatch(view.state.tr.removeMark(caretLink.from, caretLink.to, view.state.schema.marks.link))
                view.focus()
              }),
            )
          } else {
            const m = state.schema.marks
            const sep = toolbarSeparator
            bar.replaceChildren(
              button('bold', 'Bold', mark('strong'), { active: hasMark(state, m.strong), keys: 'Mod-b' }),
              button('italic', 'Italic', mark('em'), { active: hasMark(state, m.em), keys: 'Mod-i' }),
              button('strike', 'Strikethrough', mark('strike'), { active: hasMark(state, m.strike), keys: 'Mod-Shift-x' }),
              button('code', 'Code', mark('code'), { active: hasMark(state, m.code), keys: 'Mod-e' }),
              button('highlight', 'Highlight', mark('highlight'), { active: hasMark(state, m.highlight), keys: 'Mod-Shift-h' }),
              sep(),
              button('link2', 'Link', () => view.dispatch(view.state.tr.setMeta(bubbleKey, { link: true })), { active: hasMark(state, m.link), keys: 'Mod-k' }),
            )
            if (ai) {
              bar.prepend(
                button('sparkles', 'Ask AI', () => view.dispatch(view.state.tr.setMeta(bubbleKey, { ai: true }))),
                sep(),
              )
            }
            const send = options.sendTo && (options.sendTo.enabled?.() ?? true) ? options.sendTo : null
            if (send) {
              // After Ask AI (or first): Ask AI changes the text here, Send to AI takes it to another app
              const b = button('send', 'Send to AI', () => {
                const r = b.getBoundingClientRect()
                send.open({ x: r.left, y: r.bottom + 4 })
              })
              if (ai) bar.children[0]!.after(b)
              else bar.prepend(b, sep())
            }
            if (options.onComment) {
              // The host keeps comments. The toolbar only says which text was picked
              bar.append(
                sep(),
                button('comment', 'Comment', () => {
                  const sel = commentSelection(view)
                  if (sel) options.onComment!(sel)
                }),
              )
            }
          }
          rove()
        }
        bar.hidden = false
        place()
        // Focus once the bar is showing, so typing goes straight into the link field
        focusNext?.focus()
        focusNext = null
      }

      /**
       * Centered above the selection, or below it when there's no room. Ask AI
       * goes below first, so it grows away from the text as the answer arrives.
       * Always inside the window: on a short screen (a phone on its side) neither
       * may fit, and a selection can run past the window's edge
       */
      const place = () => {
        const { state } = view
        const from = view.coordsAtPos(state.selection.from)
        const to = view.coordsAtPos(state.selection.to, -1)
        const w = bar.offsetWidth
        const h = bar.offsetHeight
        const v = visibleViewport()
        const mid = (Math.min(from.left, to.left) + Math.max(from.right, to.right)) / 2
        const above = Math.min(from.top, to.top) - h - 8
        const below = Math.max(from.bottom, to.bottom) + 8
        const fitsAbove = above > v.top + 8
        const fitsBelow = below + h < v.bottom - 8
        const top = bar.classList.contains('is-ai') ? (fitsBelow || !fitsAbove ? below : above) : fitsAbove ? above : below
        bar.style.left = `${Math.max(v.left + 8, Math.min(v.right - w - 8, mid - w / 2))}px`
        bar.style.top = `${Math.max(v.top + 8, Math.min(top, v.bottom - h - 8))}px`
      }

      barShown = () => !bar.hidden
      focusBar = () => {
        draw()
        if (bar.hidden) return
        const all = stops()
        ;(bar.querySelector<HTMLElement>('input') ?? all.find((x) => x.tabIndex === 0) ?? all[0])?.focus()
      }
      // Arrow keys walk the buttons, Escape goes back to the text
      const barKey = (e: KeyboardEvent) => {
        if (e.target instanceof HTMLInputElement || e.defaultPrevented) return
        const all = stops()
        const at = all.indexOf(document.activeElement as HTMLElement)
        let to = -1
        if (e.key === 'ArrowRight') to = (at + 1) % all.length
        else if (e.key === 'ArrowLeft') to = (at - 1 + all.length) % all.length
        else if (e.key === 'Home') to = 0
        else if (e.key === 'End') to = all.length - 1
        else if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          view.focus()
          return
        } else return
        e.preventDefault()
        e.stopPropagation()
        const next = all[to]
        if (!next) return
        rove(next)
        next.focus()
      }

      const down = (e: MouseEvent) => {
        if (e.button === 0) {
          dragging = true
          bar.hidden = true
        }
      }
      const up = () => {
        if (!dragging) return
        dragging = false
        requestAnimationFrame(draw)
      }
      // A press can end without a mouseup: dragging selected text somewhere, letting go outside the window,
      // or switching apps mid-press. The toolbar must not stay hidden after that, so these end the press too
      const stuck = () => {
        if (dragging) up()
      }
      const blur = () =>
        setTimeout(() => {
          if (!view.hasFocus() && !bar.contains(document.activeElement)) hide()
        })
      const reposition = () => !bar.hidden && draw()
      view.dom.addEventListener('mousedown', down)
      document.addEventListener('mouseup', up)
      document.addEventListener('dragend', stuck)
      view.dom.addEventListener('keydown', stuck)
      window.addEventListener('blur', stuck)
      view.dom.addEventListener('blur', blur)
      // Coming back to the text by keyboard, with a selection still there
      view.dom.addEventListener('focus', draw)
      bar.addEventListener('focusout', blur)
      bar.addEventListener('keydown', barKey)
      document.addEventListener('scroll', reposition, true)
      return {
        update: draw,
        destroy() {
          stopAi()
          bar.remove()
          barShown = () => false
          focusBar = () => {}
          view.dom.removeEventListener('mousedown', down)
          document.removeEventListener('mouseup', up)
          document.removeEventListener('dragend', stuck)
          view.dom.removeEventListener('keydown', stuck)
          window.removeEventListener('blur', stuck)
          view.dom.removeEventListener('blur', blur)
          view.dom.removeEventListener('focus', draw)
          document.removeEventListener('scroll', reposition, true)
        },
      }
    },
  })
}

let noteSeq = 0
