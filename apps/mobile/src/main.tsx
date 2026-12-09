import { Capacitor } from '@capacitor/core'
import { Filesystem } from '@capacitor/filesystem'
import { HatchApp } from '@hatch/app'
import '@hatch/app/app.css'
import { type CapFilesystem, createMobilePlatform } from '@hatch/platform/mobile'
import { loadStarterVault } from '@hatch/starter'
import { createRoot } from 'react-dom/client'
import { accountFromEnv } from './account.ts'
import { watchPage } from '@hatch/errors/browser'
import { crashReportsOn } from '@hatch/platform'
import { deepLinkAddress } from '@hatch/url-state'

// Crash reports, when the build sets VITE_HATCH_ERROR_DSN (see docs/errors.md) and while the person has them on in Settings, Privacy
watchPage({
  dsn: import.meta.env.VITE_HATCH_ERROR_DSN as string | undefined,
  enabled: crashReportsOn,
  runtime: 'mobile',
  release: import.meta.env.VITE_HATCH_RELEASE as string | undefined,
  environment: import.meta.env.MODE,
})

const native = Capacitor.isNativePlatform()
const platform = createMobilePlatform({
  filesystem: native ? (Filesystem as unknown as CapFilesystem) : null,
  starter: await loadStarterVault(),
})
// With a web app set up to open in the app (see below), "Copy link" gives its https address, which opens anywhere
const webApp = import.meta.env.VITE_HATCH_APP_URL as string | undefined
if (webApp) platform.shareLink = (address) => webApp.replace(/\/$/, '') + address

if (native) {
  const { installNativeKeyboard } = await import('./keyboard.ts')
  installNativeKeyboard()
}

const { installEdgeSwipe, installAndroidBack } = await import('./backGesture.ts')
installEdgeSwipe()
if (native) installAndroidBack()

if (native) {
  const { installHaptics } = await import('./haptics.ts')
  installHaptics()
}

if (native) {
  const { StatusBar, Style } = await import('@capacitor/status-bar')
  const { SystemBars, SystemBarsStyle } = await import('@capacitor/core')
  const { watchStatusBar } = await import('./statusBar.ts')
  watchStatusBar(document, {
    setStyle(style) {
      const dark = style === 'DARK'
      void StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light })
      void SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light })
    },
    setBackgroundColor(color) {
      void StatusBar.setBackgroundColor({ color })
    },
    setOverlay() {
      // Overlay lets the page background show through. The color call is for Android builds where the bar is opaque.
      void StatusBar.setOverlaysWebView({ overlay: true }).catch(() => {})
    },
  })
}

if (native) {
  // Deep links: hatch://open/Reading/Red-Rising, and the web app's own links when the app is set up
  // to take them (VITE_HATCH_APP_URL, plus the iOS associated domain and the Android intent filter).
  // The native projects must list the hatch scheme (see docs/navigation.md). Links never stop the app starting
  try {
    const { App } = await import('@capacitor/app')
    const web = import.meta.env.VITE_HATCH_APP_URL as string | undefined
    const origins = web ? [new URL(web).origin] : []
    const open = (url: string) => {
      const to = deepLinkAddress(url, { origins, schemes: ['hatch'] })
      // A cold start can hand over the same link twice
      if (to && to !== platform.address?.read()) platform.address?.open(to)
    }
    void App.addListener('appUrlOpen', ({ url }) => open(url))
    // Opened by a link while the app wasn't running
    const launch = await App.getLaunchUrl()
    if (launch?.url) open(launch.url)
  } catch (error) {
    console.warn('[hatch] deep links are off:', error)
  }
}

createRoot(document.getElementById('root')!).render(<HatchApp platform={platform} account={accountFromEnv()} />)
