import { type ComponentProps, Suspense } from 'react'
import { preloadable } from './preloadable.ts'

/**
 * The icon and cover pickers. Their code, with the emoji list, loads once the
 * app is on screen (warmDeferred), so the first paint doesn't wait on it.
 */
const Icons = preloadable(() => import('./components/IconPicker.tsx').then((m) => m.IconPicker))
const Covers = preloadable(() => import('./components/CoverPicker.tsx').then((m) => m.CoverPicker))

export const preloadPickers = () => Promise.all([Icons.preload(), Covers.preload()])

export const IconPicker = (props: ComponentProps<typeof Icons>) => (
  <Suspense fallback={null}>
    <Icons {...props} />
  </Suspense>
)
export const CoverPicker = (props: ComponentProps<typeof Covers>) => (
  <Suspense fallback={null}>
    <Covers {...props} />
  </Suspense>
)
