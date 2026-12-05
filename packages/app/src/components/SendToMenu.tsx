import { useStore, useAppState } from '../store.ts'
import { copyForAi, menuAssistants, sendToAssistant } from '../ai/sendTo.ts'
import { Menu, type MenuEntry } from './ui.tsx'

/**
 * Send to AI: which assistant gets the open note, or the text selected in
 * it. Opened from the note's actions, the selection toolbar, the palette or
 * its shortcut. The assistant used last comes first.
 */
export function SendToMenu() {
  const store = useStore()
  const open = useAppState((s) => s.sendTo)
  const chat = useAppState((s) => s.features.ai)
  if (!open) return null
  const { selection } = open
  const close = () => store.set({ sendTo: null })
  const items: MenuEntry[] = [
    ...menuAssistants(store).map((a) => ({
      label: a.label,
      icon: a.kind === 'agent' ? ('command' as const) : ('chat' as const),
      keywords: `${a.kind === 'agent' ? 'agent code terminal session' : 'chat'} ${a.hint}`,
      onSelect: () => sendToAssistant(store, a, selection),
    })),
    'separator',
    { label: 'Copy for any AI', icon: 'copy', keywords: 'clipboard prompt paste other', onSelect: () => copyForAi(store, selection) },
    ...(chat ? [{ label: 'Ask in Hatch chat', icon: 'sparkles' as const, keywords: 'chat panel built in', onSelect: () => store.ai.show() }] : []),
    { label: 'Choose assistants', icon: 'settings', keywords: 'settings hide custom link', onSelect: () => store.openSettings('ai') },
  ]
  const anchor = open.at ?? document.querySelector<HTMLElement>('.h-topbar [aria-label="Note actions"]') ?? { x: innerWidth / 2, y: innerHeight / 3 }
  return <Menu anchor={anchor} items={items} label={selection ? 'Send selection to AI' : 'Send note to AI'} search="Search assistants" onClose={close} />
}
