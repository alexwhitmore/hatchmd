import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'app.hatch.notes',
  appName: 'Hatch',
  webDir: 'dist',
  ios: { contentInset: 'never', backgroundColor: '#ffffff' },
  android: { backgroundColor: '#ffffff' },
}

export default config
