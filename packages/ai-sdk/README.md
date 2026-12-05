# @hatchmd/ai-sdk

A Hatch vault as memory for agents built on Vercel's AI SDK. The agent searches notes before it answers and files what's worth keeping as Markdown your team edits in Hatch.

```ts
const hatch = await hatchTools({ fs: new NodeFileSystem('./vault') })
streamText({ model, instructions: hatch.instructions, tools: hatch.tools, stopWhen: stepCountIs(8), prompt })
```

Vaults can live in R2 (`@hatchmd/ai-sdk/r2`) or any object store (`objectStoreFileSystem`). The guide is [docs/ai-sdk.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/ai-sdk.md); templates for Vercel and Cloudflare are in [examples/agent-memory](https://github.com/alexwhitmore/hatchmd/tree/main/examples/agent-memory).
