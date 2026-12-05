# @hatch/ai

The chat core: providers (Anthropic, OpenAI-compatible, local agents over ACP), vault tools and proposed edits. No UI.

## Rules

- No UI here. The panel is `packages/app/src/ai`.
- Vault tools only propose changes. The person accepts them in the app.
- Providers use plain `fetch`, no SDKs. See `docs/ai.md`.
