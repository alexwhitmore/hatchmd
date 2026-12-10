# @hatchmd/comments public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/comments

```ts
const addReply: (file: comments/store:CommentFile, id: string, author: string, text: string, now?: Date) => comments/store:CommentFile
function addThread: (file: comments/store:CommentFile, anchor: comments/store:TextAnchor, author: string, text: string, now?: Date) => { file: comments/store:CommentFile; id: string; }
class CommentBook
  new(fs: vault/fs:FileSystem) => comments/book:CommentBook
  readonly fs: vault/fs:FileSystem
  load: (note: string) => Promise<{ file: comments/store:CommentFile; broken: boolean; }>
  edit: (note: string, fn: (file: comments/store:CommentFile) => comments/store:CommentFile) => Promise<comments/store:CommentFile>
  onChange: (fn: () => void) => () => void
  changed: () => void
  all: () => Promise<comments/book:FoundThread[]>
interface CommentFile
  version: 1
  threads: comments/store:CommentThread[]
interface CommentMessage
  id: string
  author: string
  at: string
  text: string
const commentsPath: (notePath: string) => string
interface CommentThread
  id: string
  anchor: comments/store:TextAnchor
  resolved: boolean
  messages: comments/store:CommentMessage[]
const DELETED_COMMENTS_DIR: ".hatch/comments/.deleted"
const deletedCommentsPath: (notePath: string) => string
const deleteThread: (file: comments/store:CommentFile, id: string) => comments/store:CommentFile
const emptyComments: () => comments/store:CommentFile
interface FoundThread
  note: string
  thread: comments/store:CommentThread
const isPageThread: (t: comments/store:CommentThread) => boolean
function loadComments: (fs: vault/fs:FileSystem, notePath: string) => Promise<{ file: comments/store:CommentFile; broken: boolean; }>
function mentions: (text: string, name: string) => boolean
function mergeComments: (base: comments/store:CommentFile, local: comments/store:CommentFile, disk: comments/store:CommentFile) => comments/store:CommentFile
function moveComments: (fs: vault/fs:FileSystem, from: string, to: string) => Promise<boolean>
function moveCommentsMany: (fs: vault/fs:FileSystem, moves: readonly (readonly [string, string])[], root?: { from: string; to: string; }) => Promise<boolean>
function parseComments: (text: string) => comments/store:CommentFile
function pruneDeletedComments: (fs: vault/fs:FileSystem, now?: number, maxAge?: number) => Promise<number>
function purgeComments: (fs: vault/fs:FileSystem, notePath: string) => Promise<string[]>
function relativeTime: (iso: string, now?: number) => string
function removeComments: (fs: vault/fs:FileSystem, notePath: string) => Promise<boolean>
function removeCommentsMany: (fs: vault/fs:FileSystem, notes: readonly string[], root: string) => Promise<number>
function restoreComments: (fs: vault/fs:FileSystem, notePath: string) => Promise<boolean>
const sameComments: (a: comments/store:CommentFile, b: comments/store:CommentFile) => boolean
function saveComments: (fs: vault/fs:FileSystem, notePath: string, file: comments/store:CommentFile) => Promise<void>
const serializeComments: (file: comments/store:CommentFile) => string
const setResolved: (file: comments/store:CommentFile, id: string, resolved: boolean) => comments/store:CommentFile
interface TextAnchor
  quote: string
  prefix: string
  suffix: string
```
