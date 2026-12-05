/**
 * Hatch's shared controls, for other apps built on Hatch (`apps/team`). The
 * same components the notes app uses, without the app itself: pair them with
 * `@hatch/app/controls.css` for their styles.
 */
export {
  Button,
  Confirm,
  Dialog,
  Disclosure,
  IconButton,
  Keys,
  Menu,
  MenuButton,
  Popover,
  Segmented,
  Spinner,
  Switch,
  SwitchRow,
  type ButtonProps,
  type MenuEntry,
  type MenuItem,
} from './components/ui.tsx'
export { Select, type SelectOption } from './components/Select.tsx'
export { Icon } from './components/Icon.tsx'
export { DatePicker } from './components/DatePicker.tsx'
export { TitleField } from './components/TitleField.tsx'
export { LivePeerList } from './components/LivePeers.tsx'
export { CommentBox, CommentThreadItem, commentSnippet, type CommentThreadProps } from './components/CommentThreads.tsx'
// Version history kept on this device, and how two versions differ: for other apps' History panels (the Wiki's)
export { DiffView, diffIsEmpty, type FoldedDiff, noteDiff } from './components/DiffView.tsx'
export { changeSummary, relativeTime as versionTime, sizeChange, type Version, VersionHistory } from './history.ts'
export { DeviceVersionStore } from './historyDb.ts'
// Joining a shared vault with an invite link, for accounts whose address isn't confirmed
export { InviteLinkField } from './components/InviteLinkField.tsx'
export { readInviteLink } from './inviteLink.ts'
