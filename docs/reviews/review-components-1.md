# Review: templates and components (1)

An outside review of the templates and components work. No HTML or script injection was found. Block output is escaped, tab Markdown is sanitized, and the contents placeholder can't be forged.

## Resolution

Fixed:
1. Links in components no longer move the app. Clicks are cancelled and handled by Hatch, and right or middle clicks do nothing.
2. The form preview no longer hangs on long runs of spaces. Fields are read without a regex.
3. Suggestions need two typed letters (or Ctrl+Space). Typing ```` ``` ```` then Enter is a plain new line again, and so is a short line in tabs. Shift+Enter and Mod+Enter never pick a suggestion.
4. The open tab stays open while you edit its source.
5. Inserting a template in a table cell or list item adds it after the table or list. The caret ends after the inserted text.
6. Inserting a template checks the same note is still open, and explains itself when no note is open.
7. Template properties are copied as written, so nested values, dates and list styles survive. Tags, aliases and cssclasses are combined.
8. Moment's week, ISO week, quarter, day of year, weekday, offset and long formats work in `{{date:…}}`.
9. Chart blocks with other chart types, and Buttons plugin blocks, stay plain code.
10. The templates folder setting only writes when it changed.
11. A broken block shows an error instead of breaking the note or the site build.
12. Block names are case-insensitive everywhere.
13. Published tabs show every panel until the script runs, so nothing is lost without JavaScript.
14. Suggestions are announced to screen readers. The picker scrolls to the active template and no longer flashes "No template matches". Progress bars read "7 of 12".
15. Undo, redo, paste and remote edits don't open suggestions.
16. Only tables of contents redraw on every change.
17. New notes are made one at a time, and collection seeds look inside `&&` and negative numbers. Notes made while viewing a template go to the vault root.

Left for later (in `docs/backlog.md`):
- Mermaid inside published tabs.
- A second shortcut for suggestions on macOS, where Ctrl+Space can switch input source.
- Reaching tab buttons by keyboard inside the editor.
- Diagnostics that only re-check changed blocks.
- One undo step for a template's properties and text.
- Quoting titles that would break a template's YAML.
- Moving the old Templates plugin's folder setting into `.obsidian/templates.json`.
