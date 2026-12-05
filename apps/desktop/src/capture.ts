import { applyTheme, hatchDark, hatchLight } from '@hatch/theme'
import '@hatch/theme/tokens.css'
import './capture.css'

/**
 * The quick capture box (see main/capture.ts). Enter saves what's typed to the
 * vault's Inbox note, Shift+Enter starts a new line, `# Name` alone switches
 * the section captures go to, and Escape closes the box.
 */

interface CaptureBridge {
  save(text: string): Promise<{ ok: boolean; section?: string }>
  hide(): void
  onOpen(fn: (state: { text: string; section: string }) => void): () => void
}
const bridge = (window as unknown as { hatchCapture: CaptureBridge }).hatchCapture

const box = document.getElementById('cap-text') as HTMLTextAreaElement
const where = document.getElementById('cap-where')!
const hint = document.getElementById('cap-hint')!
const tips = [...hint.childNodes].map((n) => n.cloneNode(true))

// macOS rounds the window and draws its edge (roundedCorners in main/capture.ts), so the box draws none of its own there
if (navigator.userAgent.includes('Macintosh')) document.documentElement.dataset.os = 'mac'

const dark = matchMedia('(prefers-color-scheme: dark)')
const theme = () => applyTheme(dark.matches ? hatchDark : hatchLight)
theme()
dark.addEventListener('change', theme)

const showSection = (section: string) => {
  where.textContent = section ? `Inbox, ${section}` : 'Inbox'
}

/** Say something in the hint line until the box opens again */
const say = (text: string, problem = false) => {
  hint.textContent = text
  hint.classList.toggle('problem', problem)
}

bridge.onOpen(({ text, section }) => {
  showSection(section)
  hint.replaceChildren(...tips.map((n) => n.cloneNode(true)))
  hint.classList.remove('problem')
  // What was just copied, selected, so typing replaces it
  box.value = text
  box.focus()
  box.select()
})

let saving = false
async function save() {
  const text = box.value
  if (saving || !text.trim()) return
  saving = true
  try {
    const r = await bridge.save(text)
    if (r.section !== undefined) {
      // Picked a section: the box stays open for the first capture there
      showSection(r.section)
      box.value = ''
      say(r.section ? `New captures go to ${r.section}` : 'New captures go to the top of Inbox')
      return
    }
    box.value = ''
    bridge.hide()
  } catch (e) {
    // Electron keeps only the message, after its own prefix
    say(String(e instanceof Error ? e.message : e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), true)
  } finally {
    saving = false
  }
}

box.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault()
    bridge.hide()
  } else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    void save()
  }
})
