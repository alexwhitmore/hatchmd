# @hatch/webmcp

Registers tools with the browser's agent through WebMCP (`document.modelContext.registerTool`). The app (`packages/app/src/ai/webmcp.ts`), `@hatch/react` (`useWebMcpTools`) and the shadcn registry items use it. The guide is `docs/webmcp.md`.

## Rules

- No dependencies, no DOM beyond `document.modelContext` (or the older `navigator.modelContext`). In a browser without WebMCP every call does nothing.
- A batch registers all at once or not at all: if one tool fails, the ones already added are taken back.
- Every tool goes through `allow` before it runs.
- A refusal or a thrown error answers `Error: <message>`, never throws to the browser: Chrome tells the agent only "Tool execution failed" for a throw, and the message is what says what to do next. Write messages that name the next step ("Use search_notes to find it").
- Annotate honestly: `readOnlyHint` only for tools that change nothing, `untrustedContentHint` on anything that returns text people wrote (notes, messages), `consequentialHint` on anything that can't be undone.
- What a tool returns is text or JSON, cut at `MAX_OUTPUT` characters.

## Check it

- Unit tests: `npx vitest run packages/webmcp`
- In a real browser: `python3 scripts/e2e-webmcp.py` (Chromium with `--enable-features=WebMCP`)
