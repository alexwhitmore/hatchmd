# @hatchmd/live public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/live

```ts
interface ChannelPeer
  id: string
  name: string
  self: boolean
class LiveClient
  new(o: live/client:LiveClientOptions) => live/client:LiveClient
  status: live/client:LiveStatus
  start: () => void
  stop: () => void
  join: (vault: string, room: string, on: (m: live/client:LiveMessage) => void, kind?: "channel", path?: string, shape?: string) => () => void
  send: (msg: { t: string; room: string; vault: string; [k: string]: unknown; }) => void
interface LiveClientOptions
  url: string
  ticket: () => Promise<string>
  WebSocket?: { new (url: string | URL, protocols?: string | string[]): WebSocket; prototype: WebSocket; readonly CONNECTING: 0; readonly OPEN: 1; readonly CLOSING: 2; readonly CLOSED: 3; } | undefined
  onStatus?: ((s: live/client:LiveStatus) => void) | undefined
type LiveMessage = live/client:LiveMessage
class LiveNote
  new(o: live/note:LiveNoteOptions) => live/note:LiveNote
  live: boolean
  isLeader: boolean
  saved: live/note:Saved | null
  covered: (s?: live/note:Saved | null) => boolean
  start: () => Promise<void>
  stop: (opts?: { waitForSave?: boolean; }) => Promise<live/note:Saved | null>
  announceSaved: (hash: string, version: number) => void
  changed: () => void
  selectionChanged: () => void
interface LiveNoteOptions
  client: live/client:LiveClient
  vault: string
  path: string
  cipher: sync/crypto:LiveCipher
  editor: editor/editor:Editor<unknown>
  shape?: string | undefined
  onPeers?: ((peers: live/note:Peer[], leader: boolean) => void) | undefined
  onState?: ((state: "joining" | "live" | "offline") => void) | undefined
  onSaved?: ((s: live/note:Saved) => void) | undefined
  onDiverged?: ((local: string) => void | Promise<void>) | undefined
  onGone?: (() => void) | undefined
interface LiveSessionOptions
  client: live/client:LiveClient
  sync: live/session:LiveSync
  path: string
  editor: editor/editor:Editor<unknown>
  shape?: string | undefined
  fileText?: (() => Promise<string>) | undefined
  onView?: ((view: live/session:LiveView | null) => void) | undefined
  onDiverged?: ((local: string) => void | Promise<void>) | undefined
type LiveStatus = live/client:LiveStatus
interface LiveSync
  liveTarget: () => { vault: string; cipher: sync/crypto:LiveCipher; } | null
  setLiveHeld: (path: string, held: boolean, follow?: { local: string; server: string; }) => void
  adoptServer: (path: string, server: string) => void
  onPushed: (fn: (path: string, hash: string) => void) => () => void
  hashText: (text: string) => Promise<string | null>
interface LiveView
  peers: live/note:Peer[]
  state: "joining" | "live" | "offline"
  saving: boolean
interface Peer
  id: string
  name: string
  color: string
  you: boolean
const peerColor: (id: string) => string
function serverChannel: (o: live/channel:ServerChannelOptions) => { send(data: string): void; onMessage(fn: (data: string, from: live/channel:ChannelPeer) => void): () => undefined; peers: () => live/channel:ChannelPeer[]; onPeers(fn: (peers: live/channel:ChannelPeer[]) => void): () => undefined; close(): void; }
interface ServerChannelOptions
  client: live/client:LiveClient
  vault: string
  cipher: sync/crypto:LiveCipher
  key: string
function startLiveSession: (o: live/session:LiveSessionOptions) => live/note:LiveNote | null
```
