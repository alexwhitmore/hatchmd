---
order: 3
---
# hatch-editor element

```ts
import '@hatchmd/editor/element'
```

Defines `<hatch-editor>`, a form field holding Markdown. See [[The HTML tag]] for a guide.

## Attributes

| Attribute | What it does |
| --- | --- |
| `name` | The name the form posts the Markdown under |
| `value` | The starting Markdown. It wins over a `<script type="text/markdown">` inside and the tag's own text |
| `placeholder` | Shown while empty. Can change at any time |
| `readonly` | Reading only. Can change at any time, keeping the caret and undo |
| `core` | The core set only, without `hatchKit()` |
| `unstyled` | Doesn't put the editor's styles in the page |

## Properties

| Property | What it is |
| --- | --- |
| `value` | The Markdown. Setting it replaces the note |
| `editor` | The running [[Editor]], or null before it starts |
| `name` | The `name` attribute |
| `form` | The form it belongs to |

## Events

| Event | When |
| --- | --- |
| `input` | After every change |
| `change` | When it loses focus after a change |

Both bubble, like a `<textarea>`'s.
