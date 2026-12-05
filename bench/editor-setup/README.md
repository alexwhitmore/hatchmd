# Editor setup eval

Does one prompt get a coding agent to a working editor in a fresh app, and how does Hatch's editor compare with Tiptap? `template/` is a bare Vite + React app with a note in `src/note.md`. `task.md` asks for an editor that starts with that note, saves to localStorage as Markdown, survives a reload, has Ctrl+B and shows the task list, table and code block. `grade.py` builds the result and checks it in a browser (9 points). One point is that the saved Markdown is the note, changed only where the test typed.

```sh
python3 bench/editor-setup/run.py                                   # claude:haiku, both libraries, 3 runs each
python3 bench/editor-setup/run.py --model sonnet --repeat 1 --libs hatch
```

Runs happen outside the repo (`../.eval-editor/<time>/`), each with its app, `agent.log` and `grade.log`. `@hatch/editor` isn't on npm, so the run installs the package built from this checkout. Tiptap comes from npm, installed by the agent. In the cloud container tiptap.dev can't be fetched, so the agent works from what it already knows about Tiptap.

## Results

2026-12-02, claude:haiku, 3 runs each:

| Library | Average score | Full marks | Minutes | Cost | Packages the agent installed |
|---|---|---|---|---|---|
| @hatch/editor | 9.0/9 | 3/3 | 0.8 | $0.02 | 1 (already there) |
| Tiptap 3 | 8.0/9 | 0/3 | 0.8 | $0.02 | 7 to 10 (`@tiptap/react`, `pm`, `starter-kit`, `markdown`, table and task list extensions) |

Both are easy to set up with one prompt. Every Tiptap run lost the same point: its saved Markdown splits the task list and the bullet after it into two lists, pads the table's columns and adds blank lines, so a one-word edit rewrites the file.
