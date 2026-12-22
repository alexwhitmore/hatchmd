/**
 * Syntax highlighting for code blocks. Each language is a short list of rules
 * tried in order at every position. Rules never scan unbounded from the middle of
 * a word or a line, so the cost stays close to linear even on text built to be
 * slow (highlight.test.ts checks every language). Tokens get one of seven kinds, and themes color each kind (--h-syntax-*), so the
 * editor and published sites look the same and users can change the colors.
 */

export type TokenKind = 'comment' | 'keyword' | 'string' | 'number' | 'function' | 'type' | 'property'
export const TOKEN_KINDS: TokenKind[] = ['comment', 'keyword', 'string', 'number', 'function', 'type', 'property']

export interface Token {
  /** null for plain text */
  kind: TokenKind | null
  text: string
}

/** Past this size a block is shown plain: highlighting it would cost more than it helps */
export const MAX_HIGHLIGHT = 100_000

type Classify = (word: string, before: string, after: string) => TokenKind | null
interface Lang {
  rules: [TokenKind | null, RegExp][]
  /** How identifiers matched by the `word` rule are colored */
  word?: RegExp
  classify?: Classify
}

const words = (s: string) => new Set(s.split(' '))
const sticky = (r: RegExp) => new RegExp(r.source, `${r.flags.replace('g', '')}y`)

// Shared pieces
const DQ = /"(?:[^"\\\n]|\\.)*"?/
const SQ = /'(?:[^'\\\n]|\\.)*'?/
const NUM = /\b(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)[a-zA-Z]*\b/
const SLASH_COMMENT = /\/\/[^\n]*/
const BLOCK_COMMENT = /\/\*[\s\S]*?(?:\*\/|$)/
const HASH_COMMENT = /#[^\n]*/

/** Identifiers in C-like languages: keyword, constant, type, function call or property */
const cLike =
  (keywords: Set<string>, constants: Set<string>, types: Set<string>, capsAreTypes = true): Classify =>
  (w, before, after) => {
    if (/\.\s*$/.test(before)) return /^\s*\(/.test(after) ? 'function' : 'property'
    if (keywords.has(w)) return 'keyword'
    if (constants.has(w)) return 'number'
    if (types.has(w) || (capsAreTypes && /^[A-Z][a-z0-9]/.test(w))) return 'type'
    if (/^\s*\(/.test(after)) return 'function'
    if (/\.\s*$/.test(before)) return 'property'
    return null
  }

const JS_KEYWORDS = words(
  'abstract as async await break case catch class const continue debugger declare default delete do else enum export extends finally for from function get if implements import in instanceof interface is keyof let namespace new of private protected public readonly return satisfies set static super switch this throw try type typeof var void while with yield',
)
const JS: Lang = {
  rules: [
    ['comment', SLASH_COMMENT],
    ['comment', BLOCK_COMMENT],
    ['string', /`(?:[^`\\]|\\[\s\S])*`?/],
    ['string', DQ],
    ['string', SQ],
    // A regex literal: a slash where a value can start, so `/"/g` isn't read as the start of a string
    ['string', /(?<=(?:^|[(,=:[!&|?{};+\-*%<>~^]|\breturn)[ \t]{0,40})\/(?![*/])(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.){0,200}\]){1,500}\/[dgimsuyv]*/m],
    ['number', NUM],
    ['property', /(?<![\w$])[A-Za-z_$][\w$]*(?=\s*:(?!:))(?<=[{,]\s*[A-Za-z_$][\w$]*)/],
  ],
  word: /[A-Za-z_$][\w$]*/,
  classify: cLike(JS_KEYWORDS, words('true false null undefined NaN Infinity'), words('string number boolean any unknown never object bigint symbol void')),
}

const PY: Lang = {
  rules: [
    ['comment', HASH_COMMENT],
    ['string', /[rbfuRBFU]{0,2}(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$))/],
    ['string', /[rbfuRBFU]{0,2}(?:"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?)/],
    ['number', NUM],
    ['function', /@[\w.]+/],
  ],
  word: /[A-Za-z_]\w*/,
  classify: cLike(
    words('and as assert async await break class continue def del elif else except finally for from global if import in is lambda match case nonlocal not or pass raise return try while with yield'),
    words('True False None'),
    words('int float str bool list dict set tuple bytes object type self'),
  ),
}

const RUST: Lang = {
  rules: [
    ['comment', SLASH_COMMENT],
    ['comment', BLOCK_COMMENT],
    ['string', /b?r#*"[\s\S]*?(?:"#*|$)/],
    ['string', DQ],
    ['string', /'(?:[^'\\\n]|\\.)'/],
    ['type', /'[a-z_]\w*/],
    ['number', NUM],
    ['function', /(?<!\w)[a-z_]\w*!/],
  ],
  word: /[A-Za-z_]\w*/,
  classify: cLike(
    words(
      'as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while',
    ),
    words('true false None Some Ok Err'),
    words('i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str String Vec Option Result Box'),
  ),
}

const GO: Lang = {
  rules: [
    ['comment', SLASH_COMMENT],
    ['comment', BLOCK_COMMENT],
    ['string', /`[^`]*`?/],
    ['string', DQ],
    ['string', SQ],
    ['number', NUM],
  ],
  word: /[A-Za-z_]\w*/,
  classify: cLike(
    words('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var'),
    words('true false nil iota'),
    words('bool byte complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr any'),
    false,
  ),
}

const JAVA_LIKE: Lang = {
  rules: [
    ['comment', SLASH_COMMENT],
    ['comment', BLOCK_COMMENT],
    ['string', /@?"(?:[^"\\\n]|\\.)*"?/],
    ['string', SQ],
    ['number', NUM],
    ['function', /@\w+/],
  ],
  word: /[A-Za-z_]\w*/,
  classify: cLike(
    words(
      'abstract as async await base break case catch class const continue default delegate do else enum event explicit extends extern final finally fixed for foreach get goto if implements implicit import in instanceof interface internal is lock namespace new operator out override package params private protected public readonly ref return sealed set static struct super switch synchronized this throw throws try typeof using var virtual void volatile when where while yield fun val object companion data',
    ),
    words('true false null'),
    words('int long short byte char float double bool boolean decimal string object String'),
  ),
}

const C: Lang = {
  rules: [
    ['comment', SLASH_COMMENT],
    ['comment', BLOCK_COMMENT],
    ['keyword', /#\s*\w+/],
    ['string', DQ],
    ['string', SQ],
    ['number', NUM],
  ],
  word: /[A-Za-z_]\w*/,
  classify: cLike(
    words(
      'auto break case catch class const constexpr continue default delete do else enum extern for friend goto if inline namespace new noexcept operator private protected public register return sizeof static struct switch template this throw try typedef typename union using virtual volatile while',
    ),
    words('true false NULL nullptr'),
    words('void char short int long float double signed unsigned bool size_t auto'),
  ),
}

const SHELL: Lang = {
  rules: [
    ['comment', /(?<![\w$])#[^\n]*/],
    // Shell strings often span lines (python3 -c "...", jq '...')
    ['string', /"(?:[^"\\]|\\[\s\S])*"?/],
    ['string', /'[^']*'?/],
    ['property', /\$\{[^}\n]*\}?|\$[\w@#?$!*-]/],
    ['property', /\b[A-Za-z_]\w*(?==)/],
    ['number', /(?<![\w-])\d+(?![\w-])/],
    ['type', /(?<=\s)--?[\w-]+/],
  ],
  word: /[A-Za-z_][\w.-]*/,
  classify: (w, before) => {
    if (words('if then else elif fi for while until do done case esac in function return export local readonly set unset source alias select').has(w)) return 'keyword'
    // The first word of a command
    if (/(?:^|[\n;|&(]|&&|\|\||\$\()\s*(?:sudo\s+)?$/.test(before)) return 'function'
    return null
  },
}

const SQL: Lang = {
  rules: [
    ['comment', /--[^\n]*/],
    ['comment', BLOCK_COMMENT],
    ['string', SQ],
    ['property', /"(?:[^"]|"")*"?/],
    ['number', NUM],
  ],
  word: /[A-Za-z_]\w*/,
  classify: (w, _b, after) => {
    const u = w.toUpperCase()
    if (
      words(
        'ADD ALL ALTER AND ANY AS ASC BEGIN BETWEEN BY CASE CHECK COLUMN COMMIT CONSTRAINT CREATE CROSS DEFAULT DELETE DESC DISTINCT DROP ELSE END EXCEPT EXISTS FOREIGN FROM FULL GROUP HAVING IF IN INDEX INNER INSERT INTERSECT INTO IS JOIN KEY LEFT LIKE LIMIT NOT NULL OFFSET ON OR ORDER OUTER PRIMARY REFERENCES RETURNING RIGHT ROLLBACK SELECT SET TABLE THEN TRANSACTION UNION UNIQUE UPDATE USING VALUES VIEW WHEN WHERE WITH',
      ).has(u)
    )
      return 'keyword'
    if (words('TRUE FALSE').has(u)) return 'number'
    if (words('INT INTEGER BIGINT SMALLINT TEXT VARCHAR CHAR BOOLEAN DATE TIMESTAMP REAL FLOAT DOUBLE DECIMAL NUMERIC BLOB JSON JSONB UUID SERIAL').has(u)) return 'type'
    if (/^\s*\(/.test(after)) return 'function'
    return null
  },
}

const CSS: Lang = {
  rules: [
    ['comment', BLOCK_COMMENT],
    ['string', DQ],
    ['string', SQ],
    ['keyword', /@[\w-]+/],
    // Only at the start of a word, so long runs of letters stay linear
    ['property', /--[\w-]+|(?<![\w-])[a-z-]+(?=\s*:[^:{};]{0,300}[;}])/],
    ['number', /#[\da-fA-F]{3,8}\b|(?<![\w-])-?\d*\.?\d+(?:%|[a-z]+)?/],
    ['function', /(?<![\w-])[\w-]+(?=\()/],
    // Classes, ids and pseudo-classes belong to selectors: a { must follow before any ; or }
    ['type', /(?:[.#][\w-]+|::?[\w-]+)(?=[^;{}]{0,300}\{)/],
  ],
}

const MARKUP: Lang = {
  rules: [
    ['comment', /<!--[\s\S]*?(?:-->|$)/],
    ['keyword', /<\/?[\w:-]+|\/?>/],
    // Bounded look back keeps this linear: attributes past 300 characters into a tag stay plain
    ['property', /(?<=<[\w:-]{1,40}(?:\s[^<>]{0,300})?\s)[\w:@.-]+(?==|\s|\/?>)/],
    ['string', /(?<==)\s*(?:"[^"]*"?|'[^']*'?)/],
    ['type', /&#?\w+;/],
  ],
}

const JSON_LANG: Lang = {
  rules: [
    ['comment', SLASH_COMMENT],
    ['comment', BLOCK_COMMENT],
    ['property', /"(?:[^"\\\n]|\\.)*"(?=\s*:)/],
    ['string', DQ],
    ['number', /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b/],
  ],
}

const YAML: Lang = {
  rules: [
    ['comment', /(?<=^|\s)#[^\n]*/],
    ['property', /(?<=^[ \t]*(?:-[ \t]+)?)(?!-\s)[^\s#:"'{}[\],][^:\n#]*?(?=:(?:\s|$))/m],
    // Quotes start a string only where a value starts, so "Don't panic" stays plain
    ['string', /(?<=^|[\s[{,])(?:"(?:[^"\\\n]|\\.)*"?|'(?:[^'\n]|'')*'?)/m],
    ['keyword', /^(?:---|\.\.\.)$|[&*][\w-]+|![\w!]*/m],
    // A whole value only: 2024-01-15, nginx:1.25 and 10:30 stay plain
    ['number', /(?<=(?:^|[:-]\s|\[|,)[ \t]*)(?:-?\d+(?:\.\d+)?|true|false|null|yes|no|~)(?=[ \t]*(?:$|#|,|\]))/im],
  ],
}

const TOML: Lang = {
  rules: [
    ['comment', HASH_COMMENT],
    ['type', /^\s*\[\[?[^\]\n]*\]\]?/m],
    ['property', /^\s*[\w."-]+(?=\s*=)/m],
    ['string', /"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)/],
    ['string', DQ],
    ['string', SQ],
    ['number', /\b(?:true|false)\b|-?\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?|\d{4}-\d\d-\d\d(?:[T ][\d:.]+Z?)?/],
  ],
}

const DIFF: Lang = {
  rules: [
    ['type', /^@@[^\n]*/m],
    ['comment', /^(?:diff|index|---|\+\+\+) [^\n]*/m],
    ['string', /^\+[^\n]*/m],
    ['keyword', /^-[^\n]*/m],
  ],
}

const MARKDOWN: Lang = {
  rules: [
    ['comment', /<!--[\s\S]*?(?:-->|$)|\{\/\*[\s\S]*?(?:\*\/\}|$)/],
    ['keyword', /^#{1,6}[ \t][^\n]*|^(?:---|\*\*\*)$/m],
    ['string', /^(?:`{3,}|~{3,})[^\n]*|`[^`\n]+`/m],
    ['type', /^[ \t]*(?:[-*+]|\d+\.)(?=[ \t])|^[ \t]*>/m],
    ['function', /\[[^\]\n]{0,300}\](?=\()|!?\[\[[^\]\n]{0,300}\]\]/],
    // MDX and Markdoc: tags and {% %} blocks. The block is bounded, so a line of unclosed {% stays linear
    ['keyword', /<\/?[A-Za-z][\w.:-]*|\/?>|\{%[^\n]{0,300}?%\}/],
    ['property', /\*\*[^*\n]+\*\*|__[^_\n]+__/],
  ],
}

const HTTP: Lang = {
  rules: [
    ['keyword', /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|CONNECT|TRACE)\b/m],
    ['type', /HTTP\/[\d.]+/],
    ['number', /(?<=HTTP\/[\d.]+ )\d{3}\b/],
    ['property', /^[\w-]+(?=:)/m],
    ['string', DQ],
  ],
}

const GRAPHQL: Lang = {
  rules: [
    ['comment', HASH_COMMENT],
    ['string', /"""[\s\S]*?(?:"""|$)/],
    ['string', DQ],
    ['property', /\$\w+/],
    ['function', /@\w+/],
    ['number', NUM],
  ],
  word: /[A-Za-z_]\w*/,
  classify: (w, _before, after) => {
    if (words('query mutation subscription fragment on type input enum interface union scalar schema extend directive implements repeatable').has(w)) return 'keyword'
    if (words('true false null').has(w)) return 'number'
    if (/^[A-Z]/.test(w)) return 'type'
    return /^\s*:/.test(after) ? 'property' : null
  },
}

const DOCKERFILE: Lang = {
  rules: [
    ['comment', /^[ \t]*#[^\n]*/m],
    ['keyword', /^[ \t]*(?:FROM|RUN|CMD|LABEL|MAINTAINER|EXPOSE|ENV|ADD|COPY|ENTRYPOINT|VOLUME|USER|WORKDIR|ARG|ONBUILD|STOPSIGNAL|HEALTHCHECK|SHELL)\b|\bAS\b/im],
    ['string', DQ],
    ['string', SQ],
    ['property', /\$\{[^}\n]*\}?|\$\w+/],
    ['type', /(?<=\s)--[\w-]+/],
  ],
}

const NGINX: Lang = {
  rules: [
    ['comment', HASH_COMMENT],
    ['string', DQ],
    ['string', SQ],
    ['property', /\$\w+/],
    ['keyword', /(?<=^|[{;]\s*)[a-z_]+(?=[ \t])/m],
    ['number', /(?<![\w.-])\d+[kmsdh]?(?![\w.-])/],
  ],
}

const RUBY: Lang = {
  rules: [
    ['comment', HASH_COMMENT],
    ['string', DQ],
    ['string', SQ],
    ['number', /:[A-Za-z_]\w*[?!]?/],
    ['number', NUM],
    ['property', /@{1,2}\w+/],
  ],
  word: /[A-Za-z_]\w*[?!]?/,
  classify: cLike(
    words(
      'alias and begin break case class def defined? do else elsif end ensure for if in module next not or redo rescue retry return self super then undef unless until when while yield require require_relative include extend attr_accessor attr_reader attr_writer private protected public lambda proc puts',
    ),
    words('true false nil'),
    words(''),
  ),
}

// Azure Bicep: single-quoted strings with ${} inside, ''' multi-line strings, @decorators, resource types like 'Microsoft.Web/sites@2023-01-01'
const BICEP: Lang = {
  rules: [
    ['comment', SLASH_COMMENT],
    ['comment', BLOCK_COMMENT],
    ['string', /'''[\s\S]*?(?:'''|$)/],
    ['string', SQ],
    ['number', NUM],
    ['function', /@[A-Za-z_][\w.]*/],
    ['property', /(?<![\w$])[A-Za-z_]\w*(?=\s*:(?!:))/],
  ],
  word: /[A-Za-z_]\w*/,
  classify: cLike(
    words('targetScope param var resource module output import func type metadata existing if for in using with extension assert'),
    words('true false null'),
    words('string int bool object array any resourceInput resourceOutput'),
    false,
  ),
}

const LANGS: Record<string, Lang> = {
  js: JS,
  py: PY,
  rust: RUST,
  go: GO,
  java: JAVA_LIKE,
  c: C,
  sh: SHELL,
  sql: SQL,
  css: CSS,
  html: MARKUP,
  json: JSON_LANG,
  yaml: YAML,
  toml: TOML,
  diff: DIFF,
  md: MARKDOWN,
  http: HTTP,
  graphql: GRAPHQL,
  dockerfile: DOCKERFILE,
  nginx: NGINX,
  ruby: RUBY,
  bicep: BICEP,
}
const ALIASES: Record<string, string> = {
  javascript: 'js',
  mjs: 'js',
  cjs: 'js',
  jsx: 'js',
  ts: 'js',
  typescript: 'js',
  tsx: 'js',
  mts: 'js',
  python: 'py',
  py3: 'py',
  rs: 'rust',
  golang: 'go',
  kotlin: 'java',
  kt: 'java',
  csharp: 'java',
  cs: 'java',
  'c#': 'java',
  swift: 'java',
  dart: 'java',
  scala: 'java',
  cpp: 'c',
  'c++': 'c',
  h: 'c',
  hpp: 'c',
  cc: 'c',
  objc: 'c',
  bash: 'sh',
  shell: 'sh',
  zsh: 'sh',
  console: 'sh',
  fish: 'sh',
  powershell: 'sh',
  ps1: 'sh',
  postgres: 'sql',
  postgresql: 'sql',
  mysql: 'sql',
  sqlite: 'sql',
  scss: 'css',
  less: 'css',
  xml: 'html',
  svg: 'html',
  vue: 'html',
  svelte: 'html',
  htm: 'html',
  jsonc: 'json',
  json5: 'json',
  yml: 'yaml',
  ini: 'toml',
  patch: 'diff',
  markdown: 'md',
  mdx: 'md',
  markdoc: 'md',
  'mdx-code-block': 'md',
  astro: 'html',
  'vue-html': 'html',
  dotenv: 'sh',
  env: 'sh',
  gql: 'graphql',
  docker: 'dockerfile',
  conf: 'nginx',
  rb: 'ruby',
  https: 'http',
  bicepparam: 'bicep',
}

/** The language a fence name means, or null when it isn't one we color */
export function resolveLang(name: string | null | undefined): string | null {
  const n = (name ?? '').trim().toLowerCase()
  if (!n) return null
  if (n in LANGS) return n
  return ALIASES[n] ?? null
}

const compiled = new Map<string, { rules: [TokenKind | null, RegExp][]; word: RegExp | null; classify?: Classify }>()
function compile(id: string) {
  let c = compiled.get(id)
  if (!c) {
    const l = LANGS[id]!
    c = { rules: l.rules.map(([k, r]) => [k, sticky(r)]), word: l.word ? sticky(l.word) : null, classify: l.classify }
    compiled.set(id, c)
  }
  return c
}

/** Split code into tokens. Plain stretches are merged, so joining every token's text gives back the code. */
/** A character some rule can start with. Searched from a position, never on a copy of the rest */
const RULE_START = /[\w$"'`#/@<&\-.:[\]{}()+*!~%\n]/g

export function tokenize(code: string, lang: string | null | undefined): Token[] {
  const id = resolveLang(lang)
  if (!id || code.length > MAX_HIGHLIGHT) return code ? [{ kind: null, text: code }] : []
  const { rules, word, classify } = compile(id)
  const out: Token[] = []
  let plain = ''
  const push = (kind: TokenKind | null, text: string) => {
    if (!text) return
    if (kind === null) {
      plain += text
      return
    }
    if (plain) out.push({ kind: null, text: plain })
    plain = ''
    out.push({ kind, text })
  }
  let i = 0
  outer: while (i < code.length) {
    for (const [kind, re] of rules) {
      re.lastIndex = i
      const m = re.exec(code)
      if (m && m[0].length) {
        push(kind, m[0])
        i += m[0].length
        continue outer
      }
    }
    if (word) {
      word.lastIndex = i
      // A word starts here only if the character before isn't part of one
      const m = /[\w$]/.test(code[i - 1] ?? '') ? null : word.exec(code)
      if (m) {
        const w = m[0]
        push(classify?.(w, code.slice(Math.max(0, i - 40), i), code.slice(i + w.length, i + w.length + 8)) ?? null, w)
        i += w.length
        continue
      }
    }
    // Skip a run of characters no rule can start with in one step
    RULE_START.lastIndex = i
    const next = RULE_START.exec(code)?.index ?? -1
    const step = next < 0 ? code.length - i : next === i ? 1 : next - i
    push(null, code.slice(i, i + step))
    i += step
  }
  if (plain) out.push({ kind: null, text: plain })
  return out
}

const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Escaped HTML for the inside of a <code>, with a span per colored token */
export function highlightHtml(code: string, lang: string | null | undefined): string {
  return tokenize(code, lang)
    .map((t) => (t.kind ? `<span class="tok-${t.kind}">${escHtml(t.text)}</span>` : escHtml(t.text)))
    .join('')
}

/** The rules that color tokens, for sites and anything else without the app's style sheet */
export const HIGHLIGHT_CSS = /* @__PURE__ */ TOKEN_KINDS.map((k) => `.tok-${k}{color:var(--h-syntax-${k})}`).join('\n')
