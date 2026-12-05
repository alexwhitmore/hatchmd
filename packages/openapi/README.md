# @hatchmd/openapi

Read an OpenAPI spec and write API reference pages from it. OpenAPI 3.0, 3.1 and Swagger 2, as JSON or YAML. Each operation becomes Markdown: the endpoint, how to sign in, parameters, the request body's and the response's fields, code samples in cURL, JavaScript, Python, Go, Ruby, PHP and Java, and an example for each status. Hatch docs sites build their API reference with it.

```sh
npm install @hatchmd/openapi
```

```ts
import { parseSpec, referencePages, sampleCode } from '@hatchmd/openapi'

const spec = parseSpec(await readFile('openapi.yaml', 'utf8'), 'openapi.yaml')
for (const page of referencePages(spec, { folder: 'API reference' })) await writeFile(page.path, page.text)
```

## Entry points

- `@hatchmd/openapi`: `parseSpec`, `referencePages`, `operationMarkdown`, `overviewMarkdown`, `operations`, `sampleCode`, `pickLanguages`, `authWays`, `serverUrl`

Part of [Hatch](https://github.com/alexwhitmore/hatchmd), the notes app your agents share. Types are included. MIT license.
