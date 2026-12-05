# @hatch/canvas

JSON Canvas (the open .canvas format Obsidian uses): parse, edit and save without losing anything another app wrote.

## Rules

- JSON Canvas: keep every field another app wrote, even ones Hatch doesn't use.
- No DOM. The canvas UI is `packages/app/src/components/CanvasView.tsx`.
