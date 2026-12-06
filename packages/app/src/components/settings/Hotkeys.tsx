import { eventHotkey, hotkeyText, isModifierKey, normalizeHotkey } from '@hatch/ui-dom'
import { type KeyboardEvent, useId, useState } from 'react'
import { appCommands } from '../../commands.ts'
import { hotkeyOf, setHotkey } from '../../hotkeys.ts'
import { type BindableCommand, EDITOR_KEYS, hotkeyOwner, hotkeyProblem, hotkeyWarning } from './hotkeyRules.ts'
import { type Store, useAppState, useExternal, useStore } from '../../store.ts'
import { Icon } from '../Icon.tsx'
import { Button, IconButton, Keys } from '../ui.tsx'
import { QuickCapture } from './QuickCapture.tsx'

// -- Hotkeys ---------------------------------------------------------------------------------

/** Every command the app and its plugins have, with the shortcut it comes with and the one it has now, A to Z */
function bindableCommands(store: Store): BindableCommand[] {
  const overrides = store.state.prefs.hotkeys
  const seen = new Set<string>()
  const out: BindableCommand[] = []
  const add = (id: string, title: string, defaultHotkey: string | undefined) => {
    if (seen.has(id)) return
    seen.add(id)
    const hotkey = hotkeyOf(overrides, id, defaultHotkey)
    out.push({ id, title, ...(defaultHotkey ? { defaultHotkey } : {}), ...(hotkey ? { hotkey } : {}) })
  }
  for (const c of appCommands(store, true)) add(c.id, c.title, c.hotkey)
  for (const c of store.plugins.commands.all()) add(`${c.pluginId}:${c.id}`, c.title, c.hotkey)
  return out.sort((a, b) => a.title.localeCompare(b.title))
}

/** The modifiers down during `e`, as a hotkey with no key yet ("Mod-Shift-"), or "" for none */
function heldMods(e: KeyboardEvent<HTMLElement>, mac: boolean): string {
  return eventHotkey({ key: 'x', code: 'KeyX', metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey }, mac)!.slice(0, -1)
}

/** A shortcut someone pressed that another command already has, waiting for them to choose */
interface Clash {
  id: string
  hotkey: string
  owner: BindableCommand
}

/** Settings, Hotkeys: every command's shortcut, changed by pressing a new one */
export function Hotkeys() {
  const store = useStore()
  const isMac = store.platform.os === 'mac' || store.platform.os === 'ios'
  const overrides = useAppState((s) => s.prefs.hotkeys)
  // Read again when a plugin adds or takes away a command
  useExternal(store.plugins.commands, store.plugins.commands.all)
  const cmds = bindableCommands(store)
  const [query, setQuery] = useState('')
  const [recording, setRecording] = useState<string | null>(null)
  // Modifiers held so far while recording, shown as they're pressed
  const [held, setHeld] = useState('')
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null)
  const [clash, setClash] = useState<Clash | null>(null)
  const searchId = useId()

  const q = query.trim().toLowerCase()
  const shown = q ? cmds.filter((c) => c.title.toLowerCase().includes(q) || (c.hotkey && hotkeyText(c.hotkey, isMac).toLowerCase().includes(q))) : cmds
  const editorShown = q ? EDITOR_KEYS.filter((k) => k.title.toLowerCase().includes(q) || hotkeyText(k.hotkey, isMac).toLowerCase().includes(q)) : EDITOR_KEYS

  /** Give `c` the shortcut `hotkey`, or none (null). The one it comes with is saved as no change */
  const assign = (c: BindableCommand, hotkey: string | null) => {
    const same = hotkey && c.defaultHotkey ? normalizeHotkey(hotkey, isMac) === normalizeHotkey(c.defaultHotkey, isMac) : !hotkey && !c.defaultHotkey
    setHotkey(store, c.id, same ? undefined : hotkey)
  }
  const stop = () => {
    setRecording(null)
    setHeld('')
  }
  const start = (id: string) => {
    setRecording(id)
    setHeld('')
    setProblem(null)
    setClash(null)
  }

  /** Give `c` a shortcut someone picked, saying so when another app may take it first */
  const take = (c: BindableCommand, hotkey: string) => {
    assign(c, hotkey)
    const warning = hotkeyWarning(hotkey, isMac)
    setProblem(warning ? { id: c.id, text: warning } : null)
  }
  const onKey = (c: BindableCommand, e: KeyboardEvent<HTMLElement>) => {
    if (recording !== c.id) return
    const bare = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey
    // Tab still moves on, and stops recording
    if (e.key === 'Tab' && bare) return stop()
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'Escape' && bare) return stop()
    if ((e.key === 'Backspace' || e.key === 'Delete') && bare) {
      assign(c, null)
      setProblem(null)
      return stop()
    }
    if (isModifierKey(e.key)) {
      setHeld(heldMods(e, isMac))
      return
    }
    const hotkey = eventHotkey(e.nativeEvent, isMac)
    if (!hotkey) return
    const bad = hotkeyProblem(hotkey, isMac)
    if (bad) {
      setProblem({ id: c.id, text: bad })
      setHeld('')
      return
    }
    stop()
    const owner = hotkeyOwner(hotkey, c.id, cmds, isMac)
    if (owner) {
      setProblem(null)
      setClash({ id: c.id, hotkey, owner })
    } else take(c, hotkey)
  }

  return (
    <>
      <p className="h-settings-intro">Press a shortcut to change it. Backspace takes it away, Escape leaves it as it was. Shortcuts are saved on this device.</p>
      <div className="h-hotkeys-tools">
        <div className="h-hotkeys-search">
          <Icon name="search" size={14} />
          <input
            id={searchId}
            className="h-input"
            type="search"
            aria-label="Search shortcuts"
            placeholder="Search shortcuts"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <Button size="sm" disabled={!Object.keys(overrides).length} onClick={() => store.setPrefs({ hotkeys: {} })}>
          Reset all
        </Button>
      </div>

      {!q && <QuickCapture />}

      <h4 className="h-settings-section">Commands</h4>
      {shown.length ? (
        <ul className="h-hotkeys" aria-label="Command shortcuts">
          {shown.map((c) => {
            const on = recording === c.id
            const changed = Object.hasOwn(overrides, c.id)
            const keys = on ? held : c.hotkey
            const msgId = `h-hotkey-msg-${c.id.replace(/[^a-z0-9-]/gi, '-')}`
            const message = problem?.id === c.id ? problem.text : null
            const clashHere = clash?.id === c.id ? clash : null
            return (
              <li key={c.id} className="h-hotkey-row">
                <span className="h-hotkey-title">{c.title}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  className={`h-hotkey-keys ${on ? 'recording' : ''} ${c.hotkey ? '' : 'empty'}`}
                  aria-label={on ? `Press the new shortcut for ${c.title}` : c.hotkey ? `${c.title}: ${hotkeyText(c.hotkey, isMac)}. Change shortcut` : `Add a shortcut for ${c.title}`}
                  aria-describedby={message || clashHere ? msgId : undefined}
                  onClick={() => (on ? stop() : start(c.id))}
                  onKeyDown={(e) => onKey(c, e)}
                  onKeyUp={(e) => on && isModifierKey(e.key) && setHeld(heldMods(e, isMac))}
                  onBlur={() => on && stop()}
                >
                  {keys ? <Keys hotkey={keys} isMac={isMac} /> : <span className="h-hotkey-hint">{on ? 'Press keys' : 'Add shortcut'}</span>}
                </Button>
                <span className="h-hotkey-reset">
                  {changed && (
                    <IconButton
                      icon="undo"
                      size="xs"
                      label={c.defaultHotkey ? `Reset to ${hotkeyText(c.defaultHotkey, isMac)}` : 'Remove shortcut'}
                      onClick={() => {
                        setHotkey(store, c.id, undefined)
                        setClash(null)
                        setProblem(null)
                      }}
                    />
                  )}
                </span>
                {(message || clashHere) && (
                  <div className="h-hotkey-msg" id={msgId} role="status">
                    {message}
                    {clashHere && (
                      <>
                        <span>
                          {hotkeyText(clashHere.hotkey, isMac)} is {clashHere.owner.title}'s shortcut.
                        </span>
                        <span className="h-row-actions">
                          <Button size="sm" onClick={() => setClash(null)}>
                            Cancel
                          </Button>
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() => {
                              assign(clashHere.owner, null)
                              setClash(null)
                              take(c, clashHere.hotkey)
                            }}
                          >
                            Use it here
                          </Button>
                        </span>
                      </>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="h-help">No commands match.</p>
      )}

      <h4 className="h-settings-section">In notes</h4>
      <p className="h-help h-hotkeys-note">These come with the editor and stay as they are.</p>
      {editorShown.length > 0 && (
        <ul className="h-hotkeys" aria-label="Editor shortcuts">
          {editorShown.map((k) => (
            <li key={k.title} className="h-hotkey-row fixed">
              <span className="h-hotkey-title">{k.title}</span>
              <span className="h-hotkey-keys">
                <Keys hotkey={k.hotkey} isMac={isMac} />
              </span>
              <span className="h-hotkey-reset" />
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
