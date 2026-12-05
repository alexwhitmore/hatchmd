# @hatchmd/webmcp

Registers tools with the browser's agent through WebMCP (`document.modelContext.registerTool`). The app (`packages/app/src/ai/webmcp.ts`), `@hatch/react` (`useWebMcpTools`) and the shadcn registry items use it. The guide is `docs/webmcp.md`.

```sh
npm install @hatchmd/webmcp
```

## Entry points

- `@hatchmd/webmcp`: `MAX_OUTPUT`, `hasWebMcp`, `modelContext`, `registerTools`, `toOutput`

Guide: [docs/webmcp.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/webmcp.md)

Part of [Hatch](https://github.com/alexwhitmore/hatchmd), the notes app your agents share. Types are included. MIT license.
