# @hatch/ai-sdk

A vault as tools for Vercel's AI SDK. People's guide: `docs/ai-sdk.md`.

## Rules

- The tools come from `@hatch/mcp`'s server over an in-memory MCP link. Add or change a tool there, never here, so Claude Code, Cursor and AI SDK agents always get the same tools.
- Nothing here may need Node: the package runs in Cloudflare Workers and Vercel's edge. Object stores go through `objectStoreFileSystem`; a store's own SDK belongs in the app or template, not in this package (R2 is typed by shape for that reason).
- A refused call (no such note, a path outside the vault) is thrown, so the AI SDK hands it to the model as a tool error it can recover from.

## Check it

- `npx vitest run packages/ai-sdk`: tools listed, an agent searching and filing a note with a scripted model, read-only and `only`, errors, and the object-store file system.
- The Worker template was run in workerd (miniflare) against a local R2 bucket with a scripted model. Repeat that after changes that touch what the MCP server imports.
