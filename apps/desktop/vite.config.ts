import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { hatchBoot, hatchSource } from '../../packages/app/vite.ts'
import { hatchPluginFrame } from '../../packages/plugin-api/vite.ts'

// The dev server marks elements with the line that drew them, for the source overlay (Option+Shift)
export default defineConfig({
  plugins: [hatchSource(), react(), hatchPluginFrame(), hatchBoot()],
  base: './',
  // capture.html is the quick capture box (main/capture.ts), a page of its own
  build: { outDir: 'dist', target: 'chrome130', rolldownOptions: { input: { main: 'index.html', capture: 'capture.html' } } },
})
