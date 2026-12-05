# @hatch/openapi

Reads an OpenAPI spec and writes API reference pages as Markdown that Hatch renders. Docs sites use it to build a reference from a spec in the vault (`packages/publish/src/apiReference.ts`), and the docs import uses it to write out Fumadocs and Mintlify API pages (`packages/import/src/openapi.ts`).

## What's here

- `spec.ts`: the spec's types, `parseSpec` (JSON or YAML, Swagger 2 turned into OpenAPI 3's shape), `$ref`s, type names, field lists, example values, ways to sign in.
- `samples.ts`: one request in seven languages. Hand-written, one function each.
- `markdown.ts`: an operation as Markdown (`operationMarkdown`), the overview, the operations in order.
- `reference.ts`: the whole reference as pages: an overview, a numbered folder per tag, a page per operation.

## Rules

- Pure: no DOM, no network, no file system. It runs in the app, in Node and on the server.
- The Markdown is Hatch's: the endpoint is a ```` ```http ```` block, tabs are ```` ````tabs ```` blocks, fields are lists. Docs sites split the page at the "Example request" heading, so keep that name.
- A spec is someone else's input: nothing in it is run, a `$ref` only points inside the spec, cycles stop, and specs over 20 MB are refused.
- Operations marked `x-internal`, `x-hidden` or `x-excluded` never get a page.

## Check it

- `npx vitest run packages/openapi packages/publish/src/apiReference.test.ts packages/import`
