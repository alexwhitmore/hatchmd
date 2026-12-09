import type { CapacitorConfig } from '@capacitor/cli'
import { KeyboardResize } from '@capacitor/keyboard'

const config: CapacitorConfig = {
  appId: 'app.hatch.notes',
  appName: 'Hatch',
  webDir: 'dist',
  // The page background shows through the status bar. A fixed webview color would
  // stay white in the dark theme. Insets stay in CSS (viewport-fit=cover and env()).
  ios: { contentInset: 'never' },
  plugins: {
    StatusBar: { overlaysWebView: true },
    SystemBars: {
      insetsHandling: 'css',
      initialViewportFitValueHint: 'cover',
    },
    // resize none keeps the webview still (no layout jump). resizeOnFullScreen would
    // shrink it on Android while the status bar overlays the page, so it stays off.
    Keyboard: { resize: KeyboardResize.None, resizeOnFullScreen: false },
  },
}

export default config
