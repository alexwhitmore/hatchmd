import { isImage } from '@hatch/markdown'
import { addPicturesToBlock, insertFiles, markdownToFragment, openLightbox, pickPictures } from '@hatch/editor'
import { definePlugin, localVault } from '@hatch/plugin-api'
import { ghostButton } from '@hatch/ui-dom'
import { Slice } from 'prosemirror-model'

/**
 * Attachments live next to their note ("Note.assets/"), never in the file
 * tree. This panel is where you see them: thumbnails, which ones the note
 * still uses, insert one again, open it full size, or clean up the unused.
 */

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', bmp: 'image/bmp' }

const relTo = (note: string, target: string) => {
  const a = note.split('/').slice(0, -1)
  const b = target.split('/')
  let i = 0
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/')
}

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`)

export const attachmentsPlugin = definePlugin({
  id: 'attachments',
  icon: 'image',
  name: 'Attachments',
  description: 'Images and files that belong to the open note, kept out of your file tree.',
  permissions: ['ui', 'vault:write', 'editor'],
  activate(ctx) {
    ctx.ui.addCommand({ id: 'open', title: 'Show attachments', icon: 'image', run: () => ctx.ui.showPanel('attachments') })
    ctx.ui.addPanel({
      id: 'attachments',
      title: 'Attachments',
      icon: 'image',
      render(root) {
        const urls: string[] = []
        let armed: string | null = null

        const draw = async () => {
          for (const u of urls.splice(0)) URL.revokeObjectURL(u)
          const note = ctx.workspace.activeNote()
          if (!note) return root.replaceChildren(empty('Open a note to see its files'))
          const meta = ctx.vault.get(note)
          const files = localVault(ctx.vault).attachments(note)
          if (!files.length) return root.replaceChildren(header(empty('No attachments. Add pictures here, or paste or drop them into the note.'), true))
          // Which files the note still points at
          const used = new Set([...(meta?.embeds ?? []), ...(meta?.links ?? [])].map((t) => localVault(ctx.vault).resolveLink(t, note)).filter(Boolean) as string[])
          const unused = files.filter((f) => !used.has(f))

          const list = document.createElement('ul')
          list.className = 'h-attach-list'
          for (const f of files) {
            const li = document.createElement('li')
            li.className = 'h-attach'
            const thumb = document.createElement('span')
            thumb.className = 'h-attach-thumb'
            let data: Uint8Array | null = null
            try {
              data = await ctx.vault.readBinary(f)
            } catch {}
            const ext = f.split('.').pop()!.toLowerCase()
            if (data && isImage(f)) {
              const url = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type: MIME[ext] ?? 'application/octet-stream' }))
              urls.push(url)
              const img = document.createElement('img')
              img.src = url
              img.alt = ''
              img.loading = 'lazy'
              img.addEventListener('error', () => (thumb.textContent = ext.toUpperCase().slice(0, 4)))
              thumb.append(img)
            } else thumb.textContent = ext.toUpperCase().slice(0, 4)

            const text = document.createElement('span')
            text.className = 'h-attach-text'
            const name = document.createElement('span')
            name.className = 'h-attach-name'
            name.textContent = f.split('/').pop()!
            name.dataset.tip = f
            const meta2 = document.createElement('small')
            meta2.textContent = [data ? size(data.byteLength) : '', used.has(f) ? '' : 'Not used in the note'].filter(Boolean).join(' · ')
            text.append(name, meta2)

            const actions = document.createElement('span')
            actions.className = 'h-attach-actions'
            // The shared quiet text button. h-attach-btn is only a hook for moving focus
            const btn = (label: string, aria: string, fn: () => void, cls = '') => ghostButton({ label, ariaLabel: aria, onClick: fn, className: `h-attach-btn ${cls}`.trim() })
            const short = name.textContent
            const thumbImg = thumb.querySelector('img')
            if (thumbImg) actions.append(btn('View', `View ${short}`, () => openLightbox(thumbImg.src, short)))
            actions.append(
              btn('Insert', `Insert ${short} at the cursor`, () => {
                const ed = ctx.editor.active()
                if (!ed) return
                // With the cursor in a component that shows pictures (a carousel), it joins it
                if (isImage(f) && addPicturesToBlock(ed.view, null, [relTo(note, f)])) {
                  ed.view.focus()
                  return
                }
                const link = relTo(note, f).replace(/ /g, '%20')
                const md = isImage(f) ? `![](${link})` : `[${short}](${link})`
                const frag = markdownToFragment(ed.view.state.schema, md)
                ed.view.dispatch(ed.view.state.tr.replaceSelection(new Slice(frag, 0, 0)).scrollIntoView())
                ed.view.focus()
              }),
            )
            if (!used.has(f)) {
              // Two steps, no timer: the second press deletes, leaving the button cancels
              const press = async () => {
                if (armed !== f) {
                  armed = f
                  await draw()
                  root.querySelector<HTMLButtonElement>('.h-attach-btn.danger')?.focus()
                  return
                }
                armed = null
                await ctx.vaultWrite.removeAttachment(f)
                await draw()
                root.querySelector<HTMLElement>('.h-attach-btn')?.focus()
              }
              const del = btn(
                armed === f ? 'Delete?' : 'Delete',
                armed === f ? `Confirm deleting ${short}` : `Delete ${short}`,
                () => {
                  press().catch((e: unknown) => {
                    ctx.workspace.notify(`${short} could not be deleted. ${e instanceof Error ? e.message : ''}`.trim(), { kind: 'error' })
                    void draw()
                  })
                },
                armed === f ? 'danger' : '',
              )
              if (armed === f) {
                const disarm = async () => {
                  if (armed !== f) return
                  armed = null
                  await draw()
                  root.querySelector<HTMLButtonElement>(`.h-attach-btn[aria-label="Delete ${CSS.escape(short)}"]`)?.focus()
                }
                del.addEventListener('blur', () => void disarm())
                del.addEventListener('keydown', (e) => e.key === 'Escape' && (e.stopPropagation(), void disarm()))
              }
              actions.append(del)
            }
            li.append(thumb, text, actions)
            list.append(li)
          }
          const head = document.createElement('p')
          head.className = 'h-attach-summary'
          head.setAttribute('role', 'status')
          head.textContent = `${files.length} ${files.length === 1 ? 'file' : 'files'}${unused.length ? `, ${unused.length} not used` : ''}`
          root.replaceChildren(header(head), list)
        }
        const empty = (t: string) => Object.assign(document.createElement('p'), { className: 'h-panel-empty', textContent: t })
        // Pictures go in at the cursor, or into the carousel (or other picture component) the cursor is in
        const add = (files: File[]) => {
          const ed = ctx.editor.active()
          if (!ed || !files.length) return
          void insertFiles(ed.view, files).then(() => ed.view.focus())
        }
        // Empty, the sentence takes the panel's width and the button goes under it
        const header = (first: HTMLElement, stacked = false) => {
          const row = document.createElement('div')
          row.className = stacked ? 'h-attach-head stacked' : 'h-attach-head'
          row.append(
            first,
            ghostButton({
              label: 'Add pictures',
              icon: 'plus',
              className: 'h-attach-add',
              onClick: () => {
                const ed = ctx.editor.active()
                if (ed) pickPictures(ed.view)
              },
            }),
          )
          return row
        }
        // Dropping pictures on the panel adds them the same way
        const over = (e: DragEvent) => {
          if (![...(e.dataTransfer?.types ?? [])].includes('Files')) return
          e.preventDefault()
          root.classList.add('h-attach-dropping')
        }
        const leave = (e: DragEvent) => {
          if (!root.contains(e.relatedTarget as Node | null)) root.classList.remove('h-attach-dropping')
        }
        const drop = (e: DragEvent) => {
          root.classList.remove('h-attach-dropping')
          const files = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'))
          if (!files.length) return
          e.preventDefault()
          add(files)
        }
        root.addEventListener('dragover', over)
        root.addEventListener('dragleave', leave)
        root.addEventListener('drop', drop)

        void draw()
        let t: ReturnType<typeof setTimeout> | null = null
        const later = () => {
          if (t) clearTimeout(t)
          t = setTimeout(() => void draw(), 300)
        }
        const a = ctx.workspace.onActiveNoteChange(() => void draw())
        const b = ctx.vault.on(later)
        return () => {
          root.removeEventListener('dragover', over)
          root.removeEventListener('dragleave', leave)
          root.removeEventListener('drop', drop)
          a.dispose()
          b.dispose()
          if (t) clearTimeout(t)
          for (const u of urls) URL.revokeObjectURL(u)
        }
      },
    })
  },
})
