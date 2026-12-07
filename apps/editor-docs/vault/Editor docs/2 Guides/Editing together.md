---
order: 6
---
# Editing together

The editor speaks ProseMirror's collab protocol. Your server puts steps in order and sends them to everyone, and you bring the transport: a WebSocket, a live channel, anything that delivers messages in order.

```ts
// Send your steps whenever the note changes
const editor = createEditor({
  mount,
  content,
  onChange: (ed) => {
    const out = ed.sendable()
    if (out) socket.send(JSON.stringify(out))
  },
})

// Everyone starts from the same document and version
editor.startCollab({ version, clientID: me })

// Steps from the server, in order. Yours come back as confirmation
socket.onmessage = (e) => editor.receive(JSON.parse(e.data).steps)
```

| Method | What it does |
| --- | --- |
| `startCollab({ version, clientID, doc? })` | Join a session. `doc` is a snapshot from someone already in it |
| `sendable()` | Your steps not yet confirmed, or null |
| `receive(steps)` | Steps from the server, each `{ step, client }` |
| `collabSnapshot()` | The document and version, for someone joining |
| `setRemoteCursors(cursors)` | Show other people's carets and selections |
| `stopCollab()` | Leave the session |

The server's job is small: keep a version number, accept steps sent at the current version, and refuse the rest so that client catches up first. [ProseMirror's collab guide](https://prosemirror.net/docs/guide/#collab) describes it in full.
