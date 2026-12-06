# @hatchmd/openapi public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/openapi

```ts
interface AuthWay
  name: string
  kind: "bearer" | "basic" | "apiKey"
  param?: string | undefined
  in?: "header" | "query" | "cookie" | undefined
  description: string
  scopes: string[]
function authWays: (spec: openapi/spec:Spec, op: openapi/spec:Operation) => openapi/spec:AuthWay[]
const DEFAULT_LANGUAGES: ("ruby" | "javascript" | "curl" | "python" | "go" | "php" | "java")[]
function deref: <T>(spec: openapi/spec:Spec, x: T & { $ref?: string; }, seen?: Set<string>) => T
function exampleOf: (spec: openapi/spec:Spec, m: openapi/spec:Media, skip?: "readOnly" | "writeOnly") => unknown
const isHidden: (op: openapi/spec:Operation) => boolean
type Language = "ruby" | "javascript" | "curl" | "python" | "go" | "php" | "java"
const LANGUAGES: { readonly curl: "cURL"; readonly javascript: "JavaScript"; readonly python: "Python"; readonly go: "Go"; readonly ruby: "Ruby"; readonly php: "PHP"; readonly java: "Java"; }
const MAX_SPEC_BYTES: 20000000
function mediaOf: (content: Record<string, openapi/spec:Media> | undefined) => { type: string; media: openapi/spec:Media; } | undefined
type Method = "get" | "post" | "put" | "patch" | "delete" | "options" | "head"
const METHODS: readonly ["get", "post", "put", "patch", "delete", "head", "options"]
interface Operation
  operationId?: string | undefined
  summary?: string | undefined
  description?: string | undefined
  tags?: string[] | undefined
  deprecated?: boolean | undefined
  parameters?: openapi/spec:Param[] | undefined
  security?: Record<string, string[]>[] | undefined
  requestBody?: { description?: string; required?: boolean; content?: Record<string, openapi/spec:Media>; $ref?: string; } | undefined
  responses?: Record<string, { description?: string; content?: Record<string, openapi/spec:Media>; headers?: Record<string, openapi/spec:ResponseHeader>; $ref?: string; }> | undefined
  x-hidden?: boolean | undefined
  x-excluded?: boolean | undefined
  x-internal?: boolean | undefined
  consumes?: string[] | undefined
function operationMarkdown: (spec: openapi/spec:Spec, method: string, path: string, o?: openapi/markdown:OperationOptions) => string | null
interface OperationOptions
  heading?: number | undefined
  shown?: string | undefined
  languages?: ("ruby" | "javascript" | "curl" | "python" | "go" | "php" | "java")[] | undefined
  server?: string | undefined
interface OperationRef
  method: "get" | "post" | "put" | "patch" | "delete" | "options" | "head"
  path: string
  op: openapi/spec:Operation
  tag: string | null
  title: string
function operations: (spec: openapi/spec:Spec) => openapi/markdown:OperationRef[]
function overviewMarkdown: (spec: openapi/spec:Spec, o?: { servers?: string[]; }) => string
function paramsOf: (spec: openapi/spec:Spec, path: string, op: openapi/spec:Operation) => openapi/spec:Param[]
function parseSpec: (text: string, name?: string) => openapi/spec:Spec
function pickLanguages: (asked: readonly string[] | undefined) => openapi/samples:Language[]
interface ReferenceOptions
  folder: string
  title?: string | undefined
  languages?: ("ruby" | "javascript" | "curl" | "python" | "go" | "php" | "java")[] | undefined
  servers?: string[] | undefined
  skip?: Set<string> | undefined
  skipped?: string[] | undefined
interface ReferencePage
  path: string
  text: string
  operation: string | null
function referencePages: (spec: openapi/spec:Spec, o: openapi/reference:ReferenceOptions) => openapi/reference:ReferencePage[]
interface ResponseHeader
  description?: string | undefined
  required?: boolean | undefined
  deprecated?: boolean | undefined
  schema?: openapi/spec:Schema | undefined
  example?: unknown
  $ref?: string | undefined
function sample: (spec: openapi/spec:Spec, s: openapi/spec:Schema, depth?: number, skip?: "readOnly" | "writeOnly", seen?: ReadonlySet<string>) => unknown
const sampleCode: (lang: openapi/samples:Language, r: openapi/samples:SampleRequest) => string
interface SampleRequest
  method: string
  url: string
  headers: [string, string][]
  json?: unknown
function serverUrl: (s: openapi/spec:Server) => string
interface Spec
  openapi?: string | undefined
  swagger?: string | undefined
  info?: { title?: string; version?: string; description?: string; } | undefined
  servers?: openapi/spec:Server[] | undefined
  tags?: { name?: string; description?: string; 'x-displayName'?: string; }[] | undefined
  paths?: Record<string, (Partial<Record<"get" | "post" | "put" | "patch" | "delete" | "options" | "head", openapi/spec:Operation>> & { parameters?: openapi/spec:Param[]; }) | undefined> | undefined
  components?: { schemas?: Record<string, openapi/spec:Schema>; securitySchemes?: Record<string, SecurityScheme>; } | undefined
  security?: Record<string, string[]>[] | undefined
  host?: string | undefined
  basePath?: string | undefined
  schemes?: string[] | undefined
  consumes?: string[] | undefined
  definitions?: Record<string, openapi/spec:Schema> | undefined
  securityDefinitions?: Record<string, SecurityScheme> | undefined
```
