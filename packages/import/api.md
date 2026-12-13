# @hatchmd/import public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/import

```ts
type Cell = import/sheets:Cell
const csvField: (t: string, sep: string) => string
const csvLine: (cells: string[], sep: string) => string
interface CsvRows
  data: Uint8Array<ArrayBufferLike>
  sep: string
  starts: Uint32Array<ArrayBufferLike>
function csvRowStarts: (data: Uint8Array, sep: string, until?: number) => { starts: Uint32Array; end: number; }
function csvSeparator: (data: Uint8Array, tab?: boolean) => string
type CsvShape = import/csvShape:CsvShape
function detect: (files: InputFile[]) => ImportSource
interface DocsSiteSettings
  title?: string | undefined
  logo?: string | undefined
  logoDark?: string | undefined
  accent?: string | undefined
  tabs?: boolean | undefined
  variants?: string[] | undefined
  links?: { label: string; url: string; primary?: boolean; }[] | undefined
  redirects?: { from: string; to: string; }[] | undefined
  favicon?: string | undefined
  footer?: { links: { label: string; url: string; }[]; } | undefined
function editRow: (b: Uint8Array, starts: Uint32Array, r: number, sep: string, cells: Map<number, string>) => string
function expand: (files: InputFile[]) => Promise<InputFile[]>
function fetchGoogleSheet: (link: string, fetcher?: typeof fetch) => Promise<Uint8Array>
function findCsv: ({ data: b, sep: sepText, starts }: import/csvBytes:CsvRows, needle: string, within?: Uint32Array, folded?: string | null) => Uint32Array
function foldedText: (b: Uint8Array) => string | null
function googleSheetDownload: (link: string) => string | null
interface HNode
  tag: string
  attrs: Record<string, string>
  children: import/parseHtml:HNode[]
  text?: string | undefined
function htmlToMarkdown: (html: string | import/parseHtml:HNode, opts?: import/html:ToMarkdownOptions) => string
function importDocsSite: (all: InputFile[]) => { files: Map<string, Uint8Array>; notes: number; attachments: number; warnings: string[]; site: DocsSiteSettings; } | null
function importFiles: (input: InputFile[], source?: ImportSource) => Promise<ImportResult>
interface ImportResult
  source: ImportSource
  files: Map<string, Uint8Array<ArrayBufferLike>>
  notes: number
  attachments: number
  warnings: string[]
  site?: DocsSiteSettings | undefined
  sheets?: { sheets: Sheet[]; name: string; layout: SheetLayout; warnings: string[]; } | undefined
  place?: ((folder: string) => Map<string, Uint8Array> | Promise<Map<string, Uint8Array>>) | undefined
function importSheets: (files: InputFile[], name?: string) => Promise<ImportResult>
type ImportSource = (itself)
function importWorkbook: (data: Uint8Array, name: string) => Promise<ImportResult>
interface InputFile
  path: string
  data: Uint8Array<ArrayBufferLike>
const isSheetImport: (paths: string[]) => boolean
function isZip: (data: Uint8Array) => boolean
const LAYOUT_ROWS: Record<SheetLayout, number>
function matchCsv: ({ data: b, sep: sepText, starts }: import/csvBytes:CsvRows, col: number, value: string, within?: Uint32Array) => Uint32Array
function mdxToMarkdown: (src: string, ctx: MdxContext) => string
function parseCsv: (text: string, sep?: string) => string[][]
function parseHtml: (html: string) => import/parseHtml:HNode
function readCsv: (text: string, name: string, tab?: boolean) => Sheet
function readCsvFile: (data: Uint8Array, name: string, ext: "csv" | "tsv") => Sheet
function readXlsx: (data: Uint8Array) => Promise<Sheet[]>
function readZip: (data: Uint8Array) => import/zip:ZipEntry[]
function replaceRows: (b: Uint8Array, starts: Uint32Array, edits: Map<number, string>) => { data: Uint8Array; starts: Uint32Array; }
function reshapeCsv: ({ data: b, sep: sepText, starts }: import/csvBytes:CsvRows, op: import/csvShape:CsvShape) => { data: Uint8Array; starts: Uint32Array; }
function rowCells: (b: Uint8Array, at: number, sep: number, first: number, last: number, max?: number) => string[]
const rowText: (b: Uint8Array, starts: Uint32Array, r: number) => string
interface Sheet
  name: string
  rows: import/sheets:Cell[][]
  cut?: boolean | undefined
  raw?: { data: Uint8Array; ext: "csv" | "tsv"; rows: number; } | undefined
  at?: number[] | undefined
  merges?: import/sheets:Merge[] | undefined
class SheetError
  new(message?: string) => import/sheets:SheetError
  new(message?: string, options?: ErrorOptions) => import/sheets:SheetError
  static captureStackTrace: (targetObject: object, constructorOpt?: Function) => void
  static prepareStackTrace: (err: Error, stackTraces: NodeJS.CallSite[]) => any
  static stackTraceLimit: number
  name: string
  message: string
  stack?: string | undefined
  cause?: unknown
function sheetFiles: (sheets: Sheet[], layout: SheetLayout, bookName: string) => import/sheets:SheetFiles
function sheetImport: (read: { sheets: Sheet[]; name: string; layout: SheetLayout; warnings?: string[]; }) => ImportResult
type SheetLayout = (itself)
const sheetRows: (sheets: Sheet[]) => number
function sortCsv: ({ data: b, sep: sepText, starts }: import/csvBytes:CsvRows, col: number, desc: boolean, order?: Uint32Array) => Uint32Array
function sortCsvBy: (csv: import/csvBytes:CsvRows, keys: { col: number; desc: boolean; }[], order?: Uint32Array) => Uint32Array
function writeImport: (vault: Vault, folderName: string, result: ImportResult) => Promise<string>
function writeZip: (files: Record<string, Uint8Array | string>) => Uint8Array
```

## ./zip

```ts
function isZip: (data: Uint8Array) => boolean
function readZip: (data: Uint8Array) => ZipEntry[]
function writeZip: (files: Record<string, Uint8Array | string>) => Uint8Array
interface ZipEntry
  name: string
  size: number
  read: (limit?: number) => Promise<Uint8Array>
class ZipLimitError
  new(message?: string) => ZipLimitError
  new(message?: string, options?: ErrorOptions) => ZipLimitError
  static captureStackTrace: (targetObject: object, constructorOpt?: Function) => void
  static prepareStackTrace: (err: Error, stackTraces: NodeJS.CallSite[]) => any
  static stackTraceLimit: number
  name: string
  message: string
  stack?: string | undefined
  cause?: unknown
```
