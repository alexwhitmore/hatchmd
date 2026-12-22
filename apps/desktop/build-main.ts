// Builds Electron's main process and preload script. The crash report DSN and
// release are baked in from the same variables the renderer build reads.
import { build, type Plugin } from 'esbuild'

// zod's error messages in every language, which the MCP SDK's `import * as z` keeps. English is imported on its own
const englishZod: Plugin = {
  name: 'english-zod',
  setup(b) {
    b.onLoad({ filter: /[\\/]zod[\\/]v4[\\/]locales[\\/]index\.js$/ }, () => ({ contents: "export { default as en } from './en.js'" }))
  },
}

await build({
  entryPoints: ['main/main.ts', 'main/preload.ts', 'main/capturePreload.ts', 'main/mcp.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outdir: 'out',
  outExtension: { '.js': '.cjs' },
  external: ['electron'],
  plugins: [englishZod],
  define: {
    'process.env.HATCH_ERROR_DSN': JSON.stringify(process.env.VITE_HATCH_ERROR_DSN ?? ''),
    'process.env.HATCH_RELEASE': JSON.stringify(process.env.VITE_HATCH_RELEASE ?? ''),
  },
  // Half the size to read at every launch, and in the MCP server agents start. Names stay, so crash reports still say which function failed
  minify: true,
  keepNames: true,
})
