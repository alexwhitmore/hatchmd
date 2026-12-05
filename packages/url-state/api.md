# @hatchmd/url-state public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/url-state

```ts
interface AddressAdapter
  readonly kind: "path" | "hash" | "memory"
  read: () => string
  state: () => unknown
  write: (address: string, mode: url-state/parsers:HistoryMode, state?: unknown) => void
  go: (delta: number) => void
  listen: (fn: () => void) => () => void
  href: (address: string) => string
  open: (address: string) => void
interface AddressParts
  path: string
  query: string
  fragment: string
type AnyParser = url-state/parsers:AnyParser<T>
function createParser: <T>(spec: { parse: (raw: string) => T | null; serialize: (value: T) => string; eq?: (a: T, b: T) => boolean; }) => url-state/parsers:ParserBuilder<T>
function createUrlState: (adapter: url-state/address:AddressAdapter, opts?: url-state/state:UrlStateOptions) => url-state/state:UrlState
function deepLinkAddress: (url: string, opts?: { origins?: readonly string[]; schemes?: readonly string[]; }) => string | null
function defaultAddress: (kind: "path" | "hash", opts?: { base?: string; }) => url-state/address:AddressAdapter
function defineUrlState: <S extends url-state/state:Schema>(schema: S) => { schema: S; keys: (keyof S & string)[]; read(query: URLSearchParams | string): url-state/state:Values<S>; write(query: URLSearchParams | string, patch: url-state/state:Patch<S>, options?: url-state/parsers:WriteOptions): string; }
const encodeQueryValue: (value: string) => string
function formatQuery: (pairs: Iterable<readonly [string, string]>) => string
function fromRaw: <P extends url-state/parsers:AnyParser>(raw: string | null, parser: P) => url-state/parsers:ValueOf<P>
function hashAddress: () => url-state/address:AddressAdapter
type HistoryMode = url-state/parsers:HistoryMode
function joinAddress: ({ path, query, fragment }: url-state/address:AddressParts) => string
function memoryAddress: (initial?: string, opts?: { origin?: string; }) => url-state/address:AddressAdapter & { readonly entries: readonly string[]; readonly index: number; }
function parseAsArrayOf: <T>(item: url-state/parsers:Parser<T>, separator?: string) => url-state/parsers:ParserBuilder<T[]>
const parseAsBoolean: url-state/parsers:ParserBuilder<boolean>
const parseAsFloat: url-state/parsers:ParserBuilder<number>
const parseAsInteger: url-state/parsers:ParserBuilder<number>
const parseAsIsoDate: url-state/parsers:ParserBuilder<Date>
function parseAsJson: <T>(validate: (value: unknown) => T | null) => url-state/parsers:ParserBuilder<T>
function parseAsPattern: (pattern: RegExp) => url-state/parsers:ParserBuilder<string>
const parseAsString: url-state/parsers:ParserBuilder<string>
function parseAsStringLiteral: <const V extends string>(values: readonly V[]) => url-state/parsers:ParserBuilder<V>
interface Parser
  parse: (raw: string) => T | null
  serialize: (value: T) => string
  eq: (a: T, b: T) => boolean
interface ParserBuilder
  readonly options: url-state/parsers:WriteOptions
  withDefault: (value: NoInfer<T>) => url-state/parsers:ParserWithDefault<T>
  withOptions: (options: url-state/parsers:WriteOptions) => url-state/parsers:ParserBuilder<T>
  parse: (raw: string) => T | null
  serialize: (value: T) => string
  eq: (a: T, b: T) => boolean
interface ParserWithDefault
  readonly options: url-state/parsers:WriteOptions
  readonly defaultValue: T
  withOptions: (options: url-state/parsers:WriteOptions) => url-state/parsers:ParserWithDefault<T>
  parse: (raw: string) => T | null
  serialize: (value: T) => string
  eq: (a: T, b: T) => boolean
type Patch = url-state/state:Patch<S>
function pathAddress: (opts?: { base?: string; }) => url-state/address:AddressAdapter
function readValue: <P extends url-state/parsers:AnyParser>(query: URLSearchParams, key: string, parser: P) => url-state/parsers:ValueOf<P>
type Schema = url-state/state:Schema
function splitAddress: (address: string) => url-state/address:AddressParts
interface UrlState
  readonly adapter: url-state/address:AddressAdapter
  address: () => string
  raw: (key: string) => string | null
  get: <P extends url-state/parsers:AnyParser>(key: string, parser: P) => url-state/parsers:ValueOf<P>
  set: <T>(key: string, parser: url-state/parsers:AnyParser<T>, value: T | null | ((prev: T | null) => T | null), options?: url-state/parsers:WriteOptions) => Promise<void>
  setAll: <S extends url-state/state:Schema>(schema: S, patch: url-state/state:Patch<S>, options?: url-state/parsers:WriteOptions) => Promise<void>
  subscribe: (fn: () => void) => () => void
  flush: () => void
interface UrlStateOptions
  throttleMs?: number | undefined
type ValueOf = url-state/parsers:ValueOf<P>
type Values = url-state/state:Values<S>
interface WriteOptions
  history?: url-state/parsers:HistoryMode | undefined
  clearOnDefault?: boolean | undefined
function writeValue: <T>(parser: url-state/parsers:AnyParser<T>, value: T | null, options?: url-state/parsers:WriteOptions) => string | null
```

## ./react

```ts
function UrlStateProvider: ({ value, children }: { value: UrlState; children?: ReactNode; }) => react:FunctionComponentElement<react:ProviderProps<UrlState | null>>
function useQueryState: <P extends AnyParser>(key: string, parser: P) => readonly [ValueOf<P>, (next: ValueOf<P> | null | ((prev: ValueOf<P>) => ValueOf<P> | null), options?: WriteOptions) => Promise<void>]
function useQueryStates: <S extends Schema>(schema: S) => readonly [Values<S>, (patch: Patch<S>, options?: WriteOptions) => Promise<void>]
```
