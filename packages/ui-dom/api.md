# @hatchmd/ui-dom public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/ui-dom

```ts
function button: (o: ButtonOptions) => HTMLButtonElement
interface ButtonOptions
  label: string
  variant?: "flat" | "default" | "accent" | "danger" | "primary" | "ghost" | "on-image" | undefined
  size?: "sm" | "md" | "lg" | undefined
  icon?: "chat" | "edit" | "folder" | "user" | "sort" | "filter" | "type" | "image" | "link" | "more" | "hash" | "file" | "base" | "code" | "settings" | "table" | "cards" | "list" | "chart" | "x" | "copy" | "search" | "bold" | "strike" | "canvas" | "menu" | "heading" | "highlight" | "send" | "comment" | "plus" | "minus" | "chevron" | "chevronDown" | "folderOpen" | "sidebar" | "panel" | "back" | "forward" | "sun" | "moon" | "command" | "keyboard" | "palette" | "open" | "check" | "calendar" | "shuffle" | "trash" | "smile" | "puzzle" | "info" | "alert" | "octagon" | "checkCircle" | "flame" | "grip" | "sync" | "logout" | "mail" | "graph" | "lock" | "cloud" | "cloudOff" | "board" | "external" | "expand" | "eye" | "history" | "undo" | "redo" | "loader" | "italic" | "link2" | "unlink" | "s-text" | "s-bullet" | "s-ordered" | "s-task" | "s-quote" | "s-callout" | "s-agents" | "s-humans" | "s-code" | "s-math" | "s-diagram" | "s-image" | "s-divider" | "s-form" | "s-chart" | "s-progress" | "s-button" | "s-toc" | "s-tabs" | "s-collection" | "s-template" | "s-table" | "indent" | "outdent" | "keyboardOff" | "attention" | "lightbulb" | "star" | "starFilled" | "s-video" | "presentation" | "alignLeft" | "alignCenter" | "alignRight" | "s-columns" | "sparkles" | undefined
  loading?: boolean | undefined
  ariaLabel?: string | undefined
  type?: "submit" | "button" | undefined
  className?: string | undefined
  title?: string | undefined
  disabled?: boolean | undefined
  onClick?: ((e: MouseEvent) => void) | undefined
  attrs?: Record<string, string> | undefined
  keepFocus?: boolean | undefined
interface ControlOptions
  className?: string | undefined
  title?: string | undefined
  disabled?: boolean | undefined
  onClick?: ((e: MouseEvent) => void) | undefined
  attrs?: Record<string, string> | undefined
  keepFocus?: boolean | undefined
function eventHotkey: (e: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, mac?: boolean) => string | null
function eventKey: (e: Pick<KeyboardEvent, "key" | "code">) => string
function fitTextarea: (el: ui-dom/autosize:FitTarget, borderBox?: boolean) => void
function ghostButton: (o: ControlOptions & { label: string; icon?: IconName; ariaLabel?: string; }) => HTMLButtonElement
function hotkeyAria: (hotkey: string, mac?: boolean) => string
function hotkeyKeys: (hotkey: string, mac?: boolean) => string[]
function hotkeyText: (hotkey: string, mac?: boolean) => string
function icon: (name: IconName, size?: number, className?: string) => Element
function iconButton: (o: IconButtonOptions) => HTMLButtonElement
interface IconButtonOptions
  label: string
  icon: "chat" | "edit" | "folder" | "user" | "sort" | "filter" | "type" | "image" | "link" | "more" | "hash" | "file" | "base" | "code" | "settings" | "table" | "cards" | "list" | "chart" | "x" | "copy" | "search" | "bold" | "strike" | "canvas" | "menu" | "heading" | "highlight" | "send" | "comment" | "plus" | "minus" | "chevron" | "chevronDown" | "folderOpen" | "sidebar" | "panel" | "back" | "forward" | "sun" | "moon" | "command" | "keyboard" | "palette" | "open" | "check" | "calendar" | "shuffle" | "trash" | "smile" | "puzzle" | "info" | "alert" | "octagon" | "checkCircle" | "flame" | "grip" | "sync" | "logout" | "mail" | "graph" | "lock" | "cloud" | "cloudOff" | "board" | "external" | "expand" | "eye" | "history" | "undo" | "redo" | "loader" | "italic" | "link2" | "unlink" | "s-text" | "s-bullet" | "s-ordered" | "s-task" | "s-quote" | "s-callout" | "s-agents" | "s-humans" | "s-code" | "s-math" | "s-diagram" | "s-image" | "s-divider" | "s-form" | "s-chart" | "s-progress" | "s-button" | "s-toc" | "s-tabs" | "s-collection" | "s-template" | "s-table" | "indent" | "outdent" | "keyboardOff" | "attention" | "lightbulb" | "star" | "starFilled" | "s-video" | "presentation" | "alignLeft" | "alignCenter" | "alignRight" | "s-columns" | "sparkles"
  hotkey?: string | undefined
  size?: "sm" | "md" | "xs" | undefined
  iconSize?: number | undefined
  pressed?: boolean | undefined
  variant?: "plain" | "on-image" | "raised" | "nested" | undefined
  popup?: "dialog" | "menu" | undefined
  className?: string | undefined
  title?: string | undefined
  disabled?: boolean | undefined
  onClick?: ((e: MouseEvent) => void) | undefined
  attrs?: Record<string, string> | undefined
  keepFocus?: boolean | undefined
type IconName = "chat" | "edit" | "folder" | "user" | "sort" | "filter" | "type" | "image" | "link" | "more" | "hash" | "file" | "base" | "code" | "settings" | "table" | "cards" | "list" | "chart" | "x" | "copy" | "search" | "bold" | "strike" | "canvas" | "menu" | "heading" | "highlight" | "send" | "comment" | "plus" | "minus" | "chevron" | "chevronDown" | "folderOpen" | "sidebar" | "panel" | "back" | "forward" | "sun" | "moon" | "command" | "keyboard" | "palette" | "open" | "check" | "calendar" | "shuffle" | "trash" | "smile" | "puzzle" | "info" | "alert" | "octagon" | "checkCircle" | "flame" | "grip" | "sync" | "logout" | "mail" | "graph" | "lock" | "cloud" | "cloudOff" | "board" | "external" | "expand" | "eye" | "history" | "undo" | "redo" | "loader" | "italic" | "link2" | "unlink" | "s-text" | "s-bullet" | "s-ordered" | "s-task" | "s-quote" | "s-callout" | "s-agents" | "s-humans" | "s-code" | "s-math" | "s-diagram" | "s-image" | "s-divider" | "s-form" | "s-chart" | "s-progress" | "s-button" | "s-toc" | "s-tabs" | "s-collection" | "s-template" | "s-table" | "indent" | "outdent" | "keyboardOff" | "attention" | "lightbulb" | "star" | "starFilled" | "s-video" | "presentation" | "alignLeft" | "alignCenter" | "alignRight" | "s-columns" | "sparkles"
function iconSvg: (name: IconName, size?: number, className?: string) => string
function input: (o?: { id?: string; value?: string; placeholder?: string; ariaLabel?: string; type?: string; size?: "sm" | "md"; className?: string; }) => HTMLInputElement
function installInputModality: (root?: HTMLElement) => () => void
function installKeyboardWatch: (root?: HTMLElement) => () => void
function installTooltips: (doc?: Document) => () => void
function isImeKey: (e: KeyLike) => boolean
const isMacDevice: boolean
const isModifierKey: (key: string) => boolean
function keyboardState: () => { open: boolean; cover: number; }
function keyLabel: (key: string, mac?: boolean) => string
function keysElement: (doc: Document, keys: string[], mac?: boolean) => HTMLElement
function linkButton: (o: ControlOptions & { label: string; }) => HTMLButtonElement
function matchHotkey: (hotkey: string, e: KeyboardEvent, mac?: boolean) => boolean
function menuItem: (o: MenuItemOptions) => HTMLDivElement
interface MenuItemOptions
  label: string
  icon?: "chat" | "edit" | "folder" | "user" | "sort" | "filter" | "type" | "image" | "link" | "more" | "hash" | "file" | "base" | "code" | "settings" | "table" | "cards" | "list" | "chart" | "x" | "copy" | "search" | "bold" | "strike" | "canvas" | "menu" | "heading" | "highlight" | "send" | "comment" | "plus" | "minus" | "chevron" | "chevronDown" | "folderOpen" | "sidebar" | "panel" | "back" | "forward" | "sun" | "moon" | "command" | "keyboard" | "palette" | "open" | "check" | "calendar" | "shuffle" | "trash" | "smile" | "puzzle" | "info" | "alert" | "octagon" | "checkCircle" | "flame" | "grip" | "sync" | "logout" | "mail" | "graph" | "lock" | "cloud" | "cloudOff" | "board" | "external" | "expand" | "eye" | "history" | "undo" | "redo" | "loader" | "italic" | "link2" | "unlink" | "s-text" | "s-bullet" | "s-ordered" | "s-task" | "s-quote" | "s-callout" | "s-agents" | "s-humans" | "s-code" | "s-math" | "s-diagram" | "s-image" | "s-divider" | "s-form" | "s-chart" | "s-progress" | "s-button" | "s-toc" | "s-tabs" | "s-collection" | "s-template" | "s-table" | "indent" | "outdent" | "keyboardOff" | "attention" | "lightbulb" | "star" | "starFilled" | "s-video" | "presentation" | "alignLeft" | "alignCenter" | "alignRight" | "s-columns" | "sparkles" | undefined
  hint?: string | undefined
  danger?: boolean | undefined
  disabled?: boolean | undefined
  onSelect: () => void
  keepFocus?: boolean | undefined
function menuSeparator: () => HTMLDivElement
function needsAutosize: () => boolean
function normalizeHotkey: (hotkey: string, mac?: boolean) => string
function onViewportChange: (fn: () => void) => () => void
interface ParsedHotkey
  mods: Set<"shift" | "meta" | "alt" | "mod" | "ctrl">
  key: string
function parseHotkey: (hotkey: string) => ui-dom/hotkeys:ParsedHotkey
function pressedControl: () => HTMLElement | null
function reportKeyboard: (cover: number | null) => void
function reportKeyboardBar: (height: number) => void
function row: (o: ControlOptions & { children: (Node | string)[]; ariaLabel?: string; }) => HTMLButtonElement
function segmented: <T extends string>(o: { label: string; options: { value: T; label: string; }[]; value: T; onChange(value: T): void; className?: string; }) => SegmentedControl<T>
interface SegmentedControl
  el: HTMLDivElement
  set: (value: T) => void
function setIcon: (b: HTMLElement, name: IconName) => void
function setLoading: (b: HTMLButtonElement, loading: boolean) => void
function setPressed: (b: HTMLElement, pressed: boolean) => void
function shortcutKeys: (aria: string, mac?: boolean) => string[]
function swatch: (o: ControlOptions & { label: string; color: string; pressed?: boolean; }) => HTMLButtonElement
function tipFor: (el: Element) => { text: string; keys: string[]; } | null
function toolbar: (o: { label: string; children?: (Node | string)[]; size?: "sm" | "md"; role?: "toolbar" | "group"; className?: string; }) => HTMLDivElement
function toolbarSeparator: () => HTMLSpanElement
function touchFirst: () => boolean
interface ViewportBox
  top: number
  bottom: number
  left: number
  right: number
function visibleViewport: () => ui-dom/viewport:ViewportBox
```
