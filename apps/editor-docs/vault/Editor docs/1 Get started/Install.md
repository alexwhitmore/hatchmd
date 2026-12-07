---
order: 2
---
# Install

```sh
npm install @hatchmd/editor
```

Then pick the setup that fits your app. All three give you the same editor, and content is always a Markdown string.

| Setup | Use it when |
| --- | --- |
| [[React]] | Your app is React (Vite, Next.js, Remix). Starts with every extension |
| [[The HTML tag]] | Any framework, or a plain form. Starts with every extension |
| [[Plain JavaScript]] | You want the editor object and nothing else. Starts with the core set |

## The stylesheet

With React or plain JavaScript, import the stylesheet once:

```ts
import '@hatchmd/editor/style.css'
```

The editor's look is that file, so it loads with your CSS, works under a strict Content Security Policy, and leaving it out gives you a fully unstyled editor. The HTML tag puts it in the page by itself. See [[Styling]].

## What it needs

- Chrome or Edge 111, Firefox 113, Safari 16.4 or newer, on desktop and phones.
- React 18 or newer for the React component. React is optional otherwise.
- KaTeX and Mermaid come as dependencies and load only when a note has math or a diagram.

> [!note]- For coding agents
> Pick one of the three setups, copy it, and you're done. With React or plain JavaScript, keep the `import '@hatchmd/editor/style.css'` line. Content is always a Markdown **string**: there's no JSON or HTML step. The package also ships `llms.txt` and its README for agents.
