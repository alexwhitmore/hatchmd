/**
 * KaTeX's stylesheet as text, for the app to put in a layer. The npm build
 * swaps this file (scripts/build-editor-package.ts): there the app's bundler
 * imports `katex/dist/katex.min.css` itself, so its fonts are ordinary files
 * and an app that already has KaTeX's CSS loads it once.
 */
export async function katexStyle(): Promise<string> {
  return (await import('katex/dist/katex.min.css?inline')).default
}
