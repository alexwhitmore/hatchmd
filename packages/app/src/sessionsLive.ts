import type { SessionsBridge } from '@hatch/sessions'
import { useEffect, useEffectEvent, useState } from 'react'

/**
 * A value from the desktop shell, read again whenever sessions change.
 * Undefined until the first answer, which is quick enough that nothing shows
 * a loading state.
 */
export function useLive<T>(bridge: SessionsBridge, key: string, load: (b: SessionsBridge) => Promise<T>): T | undefined {
  const [value, setValue] = useState<{ key: string; v: T }>()
  // `key` names everything `load` reads, so a new key is what reads again
  const fetch = useEffectEvent(() => load(bridge))
  useEffect(() => {
    let live = true
    const read = () =>
      void fetch().then(
        (v) => live && setValue({ key, v }),
        () => {},
      )
    read()
    const off = bridge.onChange(read)
    return () => {
      live = false
      off()
    }
  }, [bridge, key])
  return value?.key === key ? value.v : undefined
}
