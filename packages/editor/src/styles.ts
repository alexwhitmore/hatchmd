/**
 * The package build (scripts/build-editor-package.ts) puts the whole
 * stylesheet here, so a page that installs @hatch/editor needs no CSS import.
 * Inside the Hatch app it is undefined: the app brings its own styles.
 */
declare const __HATCH_EDITOR_CSS__: string | undefined

/**
 * Put the editor's styles (tokens, controls, the note) in the page once.
 * `createEditor` calls it unless `styles: false` (`unstyled` on the tag).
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
