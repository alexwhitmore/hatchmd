# @hatchmd/about

What Hatch can and can't do, as a small searchable index. Give it a question like "can Hatch publish a blog?" and it returns the few areas that answer it, with what Hatch does, what it doesn't, and the guide to read. The Hatch MCP server and the app's chat use it as their `about_hatch` tool.

```sh
npm install @hatchmd/about
```

```ts
import { aboutHatch } from '@hatchmd/about'

aboutHatch()                          // every area, one line each
aboutHatch('can it export to PDF?')   // the areas that answer it
```

## Entry points

- `@hatchmd/about`: `aboutHatch`, `areas`, `CAPABILITIES_MD`

Part of [Hatch](https://github.com/alexwhitmore/hatchmd), the notes app your agents share. Types are included. MIT license.
