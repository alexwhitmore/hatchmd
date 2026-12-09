import { Keyboard, KeyboardResize } from '@capacitor/keyboard'
import { reportKeyboard } from '@hatch/ui-dom'

function quiet(work: Promise<unknown>): void {
  void work.catch(() => {})
}

/**
 * The webview stays the same size when the keyboard opens. The shell reports the
 * height so the editor can move its toolbar and caret. iOS keeps its own accessory
 * bar and scrolls the webview to the field unless both are turned off.
 */
export function installNativeKeyboard(): void {
  quiet(Keyboard.setResizeMode({ mode: KeyboardResize.None }))
  quiet(Keyboard.setAccessoryBarVisible({ isVisible: false }))
  quiet(Keyboard.setScroll({ isDisabled: true }))
  const show = (info: { keyboardHeight: number }) => reportKeyboard(info.keyboardHeight)
  quiet(Keyboard.addListener('keyboardWillShow', show))
  quiet(Keyboard.addListener('keyboardDidShow', show))
  quiet(Keyboard.addListener('keyboardWillHide', () => reportKeyboard(null)))
  quiet(Keyboard.addListener('keyboardDidHide', () => reportKeyboard(null)))
}
