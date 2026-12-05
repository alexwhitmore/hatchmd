# @hatchmd/yaml public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/yaml

```ts
function parseYaml: (src: string) => YamlValue
function stringifyYaml: (v: YamlValue) => string
class YamlError
  new(message: string, line: number) => YamlError
  static captureStackTrace: (targetObject: object, constructorOpt?: Function) => void
  static prepareStackTrace: (err: Error, stackTraces: NodeJS.CallSite[]) => any
  static stackTraceLimit: number
  readonly line: number
  name: string
  message: string
  stack?: string | undefined
  cause?: unknown
type YamlMap = (itself)
type YamlValue = (itself)
```
