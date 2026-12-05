/** What `isImeKey` reads: a DOM keydown, or a React one (which keeps `isComposing` on `nativeEvent`) */
interface KeyLike {
  isComposing?: boolean
  keyCode?: number
  nativeEvent?: { isComposing?: boolean; keyCode?: number }
}

/**
 * True for a key press that belongs to an input method (Japanese, Chinese,
 * Korean and others): the Enter that confirms a candidate, the arrows that
 * move through them, the Escape that closes them. A handler in a plain field
 * returns early on these, or confirming a word sends the message, renames
 * the file or picks the row.
 *
 * `isComposing` alone misses it in Safari, which ends the composition before
 * the Enter keydown arrives. That keydown still carries the legacy key code
 * 229, so both are checked.
 */
export function isImeKey(e: KeyLike): boolean {
  const native = e.nativeEvent ?? e
  return native.isComposing === true || native.keyCode === 229
}
