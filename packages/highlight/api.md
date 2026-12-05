# @hatchmd/highlight public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/highlight

```ts
const HIGHLIGHT_CSS: string
function highlightHtml: (code: string, lang: string | null | undefined) => string
const MAX_HIGHLIGHT: 100000
function resolveLang: (name: string | null | undefined) => string | null
interface Token
  kind: TokenKind | null
  text: string
const TOKEN_KINDS: TokenKind[]
function tokenize: (code: string, lang: string | null | undefined) => Token[]
type TokenKind = (itself)
```
