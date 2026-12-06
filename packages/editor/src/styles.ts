/**
 * The package build (scripts/build-editor-package.ts) puts the whole
 * stylesheet here, for installEditorStyles (pages that can't import style.css).
 * Inside the Hatch app it is undefined: the app brings its own styles.
 */
declare const __HATCH_EDITOR_CSS__: string | undefined

/**
 * Put the editor's styles (tokens, controls, the note) in the page once.
 * Only for pages that can't import `@hatchmd/editor/style.css` (a script tag, no
 * bundler): `<hatch-editor>` calls it unless it has `unstyled`. `createEditor`
 * never does, so a bundle that doesn't call it leaves the stylesheet out.
 * Nothing happens in the Hatch app, which brings its own styles.
 */
export function installEditorStyles(doc: Document = document): void {
  const css = typeof __HATCH_EDITOR_CSS__ === 'string' ? __HATCH_EDITOR_CSS__ : ''
  if (!css || doc.querySelector('style[data-hatch-editor]')) return
  const style = doc.createElement('style')
  style.dataset.hatchEditor = ''
  style.textContent = css
  // First in <head>, so the page's own rules (and any linked copy) win
  doc.head.prepend(style)
}
