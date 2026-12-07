import { useSyncExternalStore } from 'react'
import type { Store } from '../store.ts'
import { Confirm } from './ui.tsx'

/*
 * Component buttons that run a plugin's action (`data-hb-action`, see
 * docs/plans/data-sources.md). Hatch asks first when the action has a
 * `confirm`, and always when the button isn't in one of that plugin's own
 * components (a note could label a button anything).
 */

type Ask = { title: string; body: string; action: string; run(): void }
let asking: Ask | null = null
const listeners = new Set<() => void>()
const set = (a: Ask | null) => {
  asking = a
  for (const f of listeners) f()
}

/** Run an action's button: asks first when it should, says what went wrong if it fails */
export function runPluginAction(store: Store, address: string, owner: string | undefined) {
  const a = store.plugins.data.action(address)
  if ('problem' in a) return store.notify(a.problem, 'error')
  const go = () => void a.run().catch((e: unknown) => store.notify(`${a.pluginName}: ${(e instanceof Error ? e.message : String(e)).slice(0, 200)}`, 'error'))
  const foreign = owner !== a.pluginId
  if (!a.confirm && !foreign) return go()
  set({
    title: a.confirm ?? `${a.title}?`,
    body: foreign
      ? `This button is in your notes, not one of ${a.pluginName}'s own components. It asks ${a.pluginName} to: ${a.title.toLowerCase()}.`
      : `${a.pluginName} does this: ${a.title.toLowerCase()}.`,
    action: a.title.length <= 24 ? a.title : 'Go ahead',
    run: go,
  })
}

/** What a button's tooltip says, and whether its plugin is there to run it */
export function pluginActionTitle(store: Store, address: string): { title: string; ready: boolean } {
  const a = store.plugins.data.action(address)
  return 'problem' in a ? { title: a.problem, ready: false } : { title: a.title, ready: true }
}

/** The dialog that asks, mounted once in the app */
export function PluginActionConfirm() {
  const a = useSyncExternalStore(
    (f) => (listeners.add(f), () => listeners.delete(f)),
    () => asking,
  )
  return (
    <Confirm
      open={!!a}
      title={a?.title ?? ''}
      body={a?.body ?? ''}
      action={a?.action ?? ''}
      tone="primary"
      onResult={(ok) => {
        const run = a?.run
        set(null)
        if (ok) run?.()
      }}
    />
  )
}
