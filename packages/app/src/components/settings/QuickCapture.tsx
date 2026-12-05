import type { CaptureChoice } from '@hatch/platform'
import { eventHotkey, hotkeyText, isModifierKey } from '@hatch/ui-dom'
import { type KeyboardEvent, useEffect, useState } from 'react'
import { useStore } from '../../store.ts'
import { Button, IconButton, Keys, SwitchRow } from '../ui.tsx'

/** What older shells come with, before they said */
const OLD_DEFAULT = 'Mod-Shift-Space'
const TAKEN = 'Another app already uses that shortcut. Pick a different one.'

/**
 * Settings, Hotkeys, desktop only: the shortcut that opens the quick capture
 * box from any app. The shell holds it (apps/desktop/main/capture.ts), so a
 * change goes there and comes back saying whether another app has it.
 */
export function QuickCapture() {
  const store = useStore()
  const capture = store.platform.capture
  const isMac = store.platform.os === 'mac'
  const [choice, setChoice] = useState<CaptureChoice | null>(null)
  const [recording, setRecording] = useState(false)
  const [held, setHeld] = useState('')
  const [problem, setProblem] = useState('')

  useEffect(() => {
    void capture?.get().then((c) => {
      setChoice(c)
      if (c.taken) setProblem(TAKEN)
    })
  }, [capture])
  if (!capture || !choice) return null
  const DEFAULT = choice.defaultHotkey ?? OLD_DEFAULT

  const apply = async (patch: { on?: boolean; hotkey?: string | null }) => {
    try {
      const next = await capture.set(patch)
      setChoice(next)
      setProblem(next.taken ? TAKEN : '')
    } catch (e) {
      setProblem(String(e instanceof Error ? e.message : e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    }
  }
  const stop = () => {
    setRecording(false)
    setHeld('')
  }
  const mods = (e: KeyboardEvent<HTMLElement>) => eventHotkey({ key: 'x', code: 'KeyX', metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey }, isMac)!.slice(0, -1)
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (!recording) return
    const bare = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey
    if (e.key === 'Tab' && bare) return stop()
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'Escape' && bare) return stop()
    if (isModifierKey(e.key)) return setHeld(mods(e))
    const hotkey = eventHotkey(e.nativeEvent, isMac)
    if (!hotkey) return
    // Two modifiers, one of them ⌘, Ctrl or ⌥ (a function key needs one): the shortcut works in every app, so ⌘C and the like stay theirs
    const down = hotkey.split('-').slice(0, -1)
    if (!down.some((m) => m !== 'Shift') || down.length < (/^F\d+$/.test(hotkey.split('-').pop() ?? '') ? 1 : 2) || /-(Tab|Enter|Escape|Backspace|Delete)$/.test(hotkey)) {
      setProblem(isMac ? 'Use two of ⌘, ⌃, ⌥ and ⇧ with a key, so other apps keep their shortcuts.' : 'Use two of Ctrl, Alt and Shift with a key, so other apps keep their shortcuts.')
      setHeld('')
      return
    }
    stop()
    void apply({ hotkey })
  }
  const label = `Quick capture: ${hotkeyText(choice.hotkey, isMac)}`

  return (
    <>
      <h4 className="h-settings-section">Anywhere on this computer</h4>
      <SwitchRow
        checked={choice.on}
        onChange={(on) => void apply({ on })}
        label="Quick capture"
        description="Opens a small box over any app. What you type, or just copied, goes to Inbox in this vault. Type # and a name to pick the section it goes to."
      />
      {choice.on && (
        <ul className="h-hotkeys" aria-label="Shortcuts that work in any app">
          <li className="h-hotkey-row">
            <span className="h-hotkey-title">Open quick capture</span>
            <Button
              variant="ghost"
              size="sm"
              className={`h-hotkey-keys ${recording ? 'recording' : ''}`}
              aria-label={recording ? 'Press the new shortcut for quick capture' : `${label}. Change shortcut`}
              aria-describedby={problem ? 'h-capture-msg' : undefined}
              onClick={() => {
                if (recording) return stop()
                setProblem('')
                setRecording(true)
              }}
              onKeyDown={onKey}
              onKeyUp={(e) => recording && isModifierKey(e.key) && setHeld(mods(e))}
              onBlur={() => recording && stop()}
            >
              {recording && !held ? <span className="h-hotkey-hint">Press keys</span> : <Keys hotkey={recording ? held : choice.hotkey} isMac={isMac} />}
            </Button>
            <span className="h-hotkey-reset">
              {choice.hotkey !== DEFAULT && <IconButton icon="undo" size="xs" label={`Reset to ${hotkeyText(DEFAULT, isMac)}`} onClick={() => void apply({ hotkey: null })} />}
            </span>
            {problem && (
              <div className="h-hotkey-msg" id="h-capture-msg" role="status">
                {problem}
              </div>
            )}
          </li>
        </ul>
      )}
      {choice.on && (
        <p className="h-help h-hotkeys-note">Another app may answer the same shortcut first (1Password, Raycast or Alfred, for example). If the box doesn't open, press a different one here.</p>
      )}
    </>
  )
}
