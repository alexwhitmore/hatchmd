import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { transformSync } from 'esbuild'
import type { Plugin } from 'vite'

/**
 * Serves and emits the sandbox page community plugins run in:
 *   plugin-frame.html      (no network)
 *   plugin-frame-net.html  (plugins with the network permission)
 *   plugin-frame.js        (the runtime)
 *   site-preview.html      (the site preview's host page, SitePreview.tsx)
 * They must be real files next to index.html so the frame gets its own
 * Content-Security-Policy instead of inheriting the app's.
 */
export function hatchPluginFrame(): Plugin {
  const dir = join(import.meta.dirname, 'src/frame')
  const html = (net: boolean) => readFileSync(join(dir, 'frame.html'), 'utf8').replace('%CONNECT%', net ? 'https:' : "'none'")
  const js = () => transformSync(readFileSync(join(dir, 'runtime.ts'), 'utf8'), { loader: 'ts', format: 'iife', target: 'es2022', minify: true }).code
  const files: Record<string, [string, () => string]> = {
    'plugin-frame.html': ['text/html', () => html(false)],
    'plugin-frame-net.html': ['text/html', () => html(true)],
    'plugin-frame.js': ['text/javascript', js],
    // Not a plugin page: the site preview's host page, sandboxed the same way with its own policy
    'site-preview.html': ['text/html', () => readFileSync(join(dir, 'site-preview.html'), 'utf8')],
  }
  return {
    name: 'hatch-plugin-frame',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = req.url?.split('?')[0]?.split('/').pop() ?? ''
        const f = files[name]
        if (!f) return next()
        res.setHeader('content-type', f[0])
        if (name.endsWith('.html')) res.setHeader('content-security-policy', "sandbox allow-scripts; frame-ancestors 'self'")
        res.end(f[1]())
      })
    },
    configurePreviewServer(server) {
      // Built files are served by Vite here; still send the sandbox header for the frame pages
      server.middlewares.use((req, res, next) => {
        if (/(plugin-frame(-net)?|site-preview)\.html$/.test(req.url?.split('?')[0] ?? '')) res.setHeader('content-security-policy', "sandbox allow-scripts; frame-ancestors 'self'")
        next()
      })
    },
    generateBundle() {
      for (const [fileName, [, make]] of Object.entries(files)) this.emitFile({ type: 'asset', fileName, source: make() })
    },
  }
}
