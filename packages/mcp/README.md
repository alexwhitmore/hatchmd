# @hatchmd/mcp

MCP server that lets agents search, read, and file notes in a Hatch or Obsidian vault.

```sh
npm install @hatchmd/mcp
```

## Entry points

- `@hatchmd/mcp`: `createHatchMcpServer`, `joinPath`, `sanitizeName`
- `@hatchmd/mcp/sessions`: `createSessionsMcpServer`, `fenced`, `included`, `sessionsSettings`
- `hatch-mcp`: command line tool (`npx hatch-mcp`)

Guide: [docs/mcp.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/mcp.md)

Part of [Hatch](https://github.com/alexwhitmore/hatchmd), the notes app your agents share. Types are included. MIT license.
