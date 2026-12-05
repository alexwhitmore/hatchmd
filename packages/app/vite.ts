import { join } from 'node:path'
import { buildSync } from 'esbuild'
import MagicString from 'magic-string'
import { type Plugin, parseSync, Visitor } from 'vite'

/**
 * Adds boot.js to the page, right after <div id="root">: it paints the last
 * frame before the app's code loads (see src/boot.ts). A plain script, not a
 * module, so it runs before the first paint. Served in dev, emitted in builds.
 *
 * In dev it also links the app's styles from <head>. Builds do that already,
 * but the dev server adds imported CSS from a script, after the first paint,
 * and the last frame would show unstyled until then.
 */
export function hatchBoot(): Plugin[] {
  const js = () => buildSync({ entryPoints: [join(import.meta.dirname, 'src/boot.ts')], bundle: true, format: 'iife', target: 'es2022', minify: true, write: false }).outputFiles[0]?.text ?? ''
  let base = './'
  const boot: Plugin = {
    name: 'hatch-boot',
    configResolved(config) {
      // From the app's root on the web, where the page's address is a note's path. Next to the page elsewhere
      base = config.base
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0]?.split('/').pop() !== 'boot.js') return next()
        res.setHeader('content-type', 'text/javascript')
        res.end(js())
      })
    },
    transformIndexHtml(html, ctx) {
      // Only the app's own page. A small page beside it (the desktop's capture box) has no frame to wait for
      if (!html.includes('<div id="root"></div>')) return html
      // The browser holds the first paint until the marker after boot.js is parsed, so it never paints the page before the frame is in
      const out = html
        .replace('</head>', '  <link rel="expect" href="#h-booted" blocking="render" />\n  </head>')
        .replace('<div id="root"></div>', `<div id="root"></div>\n    <script src="${base}boot.js"></script>\n    <span id="h-booted" hidden></span>`)
      // The dev server's React refresh preamble is an inline script. Built pages allow none
      if (ctx.server)
        return out
          .replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
          .replace('</head>', `  <link rel="stylesheet" href="/@fs${join(import.meta.dirname, 'src/app.css')}?direct" />\n  </head>`)
      // The interface font (Latin) starts loading with the page. Otherwise the browser asks for it only
      // once the app lays out text, and on a slow connection the text draws in a stand-in font first and
      // reflows when Inter lands (scripts/layout-shift.py)
      const inter = Object.keys(ctx.bundle ?? {}).find((f) => /(^|\/)inter-latin-opsz-normal-[^/]*\.woff2$/.test(f))
      return inter ? out.replace('</head>', `  <link rel="preload" as="font" type="font/woff2" crossorigin href="${base}${inter}" />\n  </head>`) : out
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'boot.js', source: js() })
    },
  }
  // In dev the app's styles come twice: the link above, then the copy the dev server's script adds.
  // Two copies of each @font-face make the browser load every font again when the script's copy
  // lands, and text draws thinner for a frame on each reload. The script's copy leaves them out.
  const appCss = join(import.meta.dirname, 'src/app.css')
  const oneSetOfFonts: Plugin = {
    name: 'hatch-boot-dev-fonts',
    apply: 'serve',
    enforce: 'post',
    transform(code, id) {
      if (id !== appCss || !code.includes('__vite__css')) return null
      return { code: code.replace(/@font-face\s*\{[^}]*\}/g, ''), map: null }
    },
  }
  return [boot, oneSetOfFonts]
}

/**
 * Dev server only: marks every HTML element our JSX draws with where it was
 * written, as data-src="packages/app/src/components/Sidebar.tsx:609". The
 * source overlay (src/devSource.ts) reads it, so pointing at something on
 * screen names the line that drew it. Builds never get it.
 *
 * Runs before the React plugin, on the file as written. Oxc (built into Vite)
 * parses it, so the dev server needs no Babel pass.
 */
export function hatchSource(): Plugin {
  const root = join(import.meta.dirname, '../..') + '/'
  return {
    name: 'hatch-source',
    apply: 'serve',
    enforce: 'pre',
    transform: {
      filter: { id: { include: /\.[jt]sx$/, exclude: /\/node_modules\// } },
      handler(code, id) {
        if (!id.startsWith(root)) return null
        const file = id.slice(root.length)
        const { program } = parseSync(id, code, { lang: id.endsWith('.tsx') ? 'tsx' : 'jsx' })
        const out = new MagicString(code)
        let line = 1
        let seen = 0
        new Visitor({
          JSXOpeningElement(node) {
            const { name, attributes } = node
            if (name.type !== 'JSXIdentifier' || !/^[a-z]/.test(name.name)) return
            if (attributes.some((a) => a.type === 'JSXAttribute' && a.name.type === 'JSXIdentifier' && a.name.name === 'data-src')) return
            // Elements come in source order, so the line count only moves forward
            for (; seen < node.start; seen++) if (code.charCodeAt(seen) === 10) line++
            out.appendLeft(name.end, ` data-src="${file}:${line}"`)
          },
        }).visit(program)
        return out.hasChanged() ? { code: out.toString(), map: out.generateMap({ hires: 'boundary', source: id }) } : null
      },
    },
  }
}
