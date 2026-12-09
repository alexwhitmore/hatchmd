import type { CapacitorConfig } from '@capacitor/cli'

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
  },
}

export default config
