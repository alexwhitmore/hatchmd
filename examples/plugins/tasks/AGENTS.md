# Task notes

The Tasks plugin shows a folder (`Tasks/` unless the person made another board) as a board. Each task is a note in that folder:

```
Tasks/CAB-3 Fix the porch.md
---
id: CAB-3
status: doing
assignee: Alex
---
What needs doing.
```

- `id` is the board's key, a dash and a number. A new task takes one more than the highest number in the folder.
- `status` is one of the board's columns. They're `todo`, `doing` and `done` unless the folder's own note (`Tasks/Tasks.md`) lists `statuses`. That note's `key` is the id prefix. Without it the key is the folder name's first three letters, in capitals.
- The note's name is the id, a space and the title.
- To move a task, change only its `status` line. Leave other properties and the text alone.
