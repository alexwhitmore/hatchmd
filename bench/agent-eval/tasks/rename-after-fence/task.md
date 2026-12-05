Bug report: when I rename a note, some links to it don't get updated.

In my note "Setup guide.md" there's a code block that opens with three backticks and closes with four (````). Every `[[Old name]]` link after that code block keeps the old name when I rename "Old name". Links before the code block update fine, and links inside the code block should stay as they are.

Find the cause and fix it, and add a regression test. When you're done, the change should pass typecheck, lint and the unit tests. Don't commit.
