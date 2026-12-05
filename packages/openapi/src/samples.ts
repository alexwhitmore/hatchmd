// A request written out in the languages people call APIs from. Hand-written, one function each, so a sample reads
// the way someone fluent would write it and the package stays small (no snippet library and its schema runtime)

export interface SampleRequest {
  method: string
  /** The whole address, query included */
  url: string
  headers: [string, string][]
  /** A JSON body, as a value */
  json?: unknown
}

export const LANGUAGES = {
  curl: 'cURL',
  javascript: 'JavaScript',
  python: 'Python',
  go: 'Go',
  ruby: 'Ruby',
  php: 'PHP',
  java: 'Java',
} as const
export type Language = keyof typeof LANGUAGES
export const DEFAULT_LANGUAGES: Language[] = ['curl', 'javascript', 'python', 'go', 'ruby', 'php', 'java']

/** The code block's language for each, so it highlights */
export const FENCE: Record<Language, string> = { curl: 'bash', javascript: 'js', python: 'python', go: 'go', ruby: 'ruby', php: 'php', java: 'java' }

const q = JSON.stringify
const pretty = (v: unknown) => JSON.stringify(v, null, 2)
/** A string in single quotes for a POSIX shell, where nothing inside is special but the quote itself */
const sh = (s: string) => `'${s.replace(/'/g, "'\\''")}'`
/** A string in single quotes for PHP, where a backslash and the quote are escaped */
const php1 = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`

/** A JSON value as Python: True, False, None, and strings as JSON writes them (valid Python too) */
function py(v: unknown, indent = ''): string {
  if (v === null || v === undefined) return 'None'
  if (v === true) return 'True'
  if (v === false) return 'False'
  if (typeof v === 'number' || typeof v === 'string') return q(v)
  const inner = `${indent}    `
  if (Array.isArray(v)) return v.length ? `[\n${v.map((x) => `${inner}${py(x, inner)}`).join(',\n')},\n${indent}]` : '[]'
  const entries = Object.entries(v as Record<string, unknown>)
  return entries.length ? `{\n${entries.map(([k, x]) => `${inner}${q(k)}: ${py(x, inner)}`).join(',\n')},\n${indent}}` : '{}'
}

/** A JSON value as Ruby: nil, and strings in single quotes, where #{} runs nothing */
function rb(v: unknown, indent = ''): string {
  if (v === null || v === undefined) return 'nil'
  if (typeof v === 'boolean' || typeof v === 'number') return String(v)
  if (typeof v === 'string') return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
  const inner = `${indent}  `
  if (Array.isArray(v)) return v.length ? `[\n${v.map((x) => `${inner}${rb(x, inner)}`).join(',\n')}\n${indent}]` : '[]'
  const entries = Object.entries(v as Record<string, unknown>)
  return entries.length ? `{\n${entries.map(([k, x]) => `${inner}${rb(k)} => ${rb(x, inner)}`).join(',\n')}\n${indent}}` : '{}'
}

function curl(r: SampleRequest): string {
  return [
    `curl ${r.method === 'HEAD' ? '--head' : `-X ${r.method}`} ${sh(r.url)}`,
    ...r.headers.map(([k, v]) => `  -H ${sh(`${k}: ${v}`)}`),
    ...(r.json !== undefined ? [`  -d ${sh(pretty(r.json))}`] : []),
  ].join(' \\\n')
}

function javascript(r: SampleRequest): string {
  return [
    `const res = await fetch(${q(r.url)}, {`,
    `  method: ${q(r.method)},`,
    ...(r.headers.length ? ['  headers: {', ...r.headers.map(([k, v]) => `    ${/^[A-Za-z_$][\w$]*$/.test(k) ? k : q(k)}: ${q(v)},`), '  },'] : []),
    ...(r.json !== undefined ? [`  body: JSON.stringify(${pretty(r.json).replace(/\n/g, '\n  ')}),`] : []),
    '})',
    'const data = await res.json()',
  ].join('\n')
}

function python(r: SampleRequest): string {
  const args = [q(r.method), q(r.url)]
  if (r.headers.length) args.push(`headers={${r.headers.map(([k, v]) => `${q(k)}: ${q(v)}`).join(', ')}}`)
  if (r.json !== undefined) args.push(`json=${py(r.json, '')}`)
  return ['import requests', '', `res = requests.request(${args.join(', ')})`, 'data = res.json()'].join('\n')
}

function go(r: SampleRequest): string {
  const body = r.json !== undefined ? pretty(r.json) : ''
  // A raw string can't hold a backtick, so a body with one is written as a quoted string
  const lit = body.includes('`') ? q(body) : `\`${body}\``
  return [
    'package main',
    '',
    'import (',
    '\t"fmt"',
    '\t"io"',
    '\t"net/http"',
    ...(body ? ['\t"strings"'] : []),
    ')',
    '',
    'func main() {',
    ...(body ? [`\tbody := strings.NewReader(${lit.replace(/\n/g, '\n\t')})`] : []),
    `\treq, err := http.NewRequest(${q(r.method)}, ${q(r.url)}, ${body ? 'body' : 'nil'})`,
    '\tif err != nil {',
    '\t\tpanic(err)',
    '\t}',
    ...r.headers.map(([k, v]) => `\treq.Header.Set(${q(k)}, ${q(v)})`),
    '\tres, err := http.DefaultClient.Do(req)',
    '\tif err != nil {',
    '\t\tpanic(err)',
    '\t}',
    '\tdefer res.Body.Close()',
    '\tdata, _ := io.ReadAll(res.Body)',
    '\tfmt.Println(string(data))',
    '}',
  ].join('\n')
}

function ruby(r: SampleRequest): string {
  const cls = r.method.charAt(0) + r.method.slice(1).toLowerCase()
  return [
    'require "net/http"',
    ...(r.json !== undefined ? ['require "json"'] : []),
    '',
    `uri = URI(${rb(r.url)})`,
    `req = Net::HTTP::${cls}.new(uri)`,
    ...r.headers.map(([k, v]) => `req[${rb(k)}] = ${rb(v)}`),
    ...(r.json !== undefined ? [`req.body = JSON.generate(${rb(r.json)})`] : []),
    '',
    'res = Net::HTTP.start(uri.hostname, uri.port, use_ssl: uri.scheme == "https") do |http|',
    '  http.request(req)',
    'end',
    'puts res.body',
  ].join('\n')
}

function php(r: SampleRequest): string {
  return [
    '<?php',
    '',
    `$ch = curl_init(${php1(r.url)});`,
    'curl_setopt_array($ch, [',
    `    CURLOPT_CUSTOMREQUEST => ${php1(r.method)},`,
    '    CURLOPT_RETURNTRANSFER => true,',
    ...(r.headers.length ? ['    CURLOPT_HTTPHEADER => [', ...r.headers.map(([k, v]) => `        ${php1(`${k}: ${v}`)},`), '    ],'] : []),
    ...(r.json !== undefined ? [`    CURLOPT_POSTFIELDS => ${php1(pretty(r.json)).replace(/\n/g, '\n    ')},`] : []),
    ']);',
    '',
    '$response = curl_exec($ch);',
    'echo $response;',
  ].join('\n')
}

function java(r: SampleRequest): string {
  const body = r.json !== undefined ? `HttpRequest.BodyPublishers.ofString(${q(JSON.stringify(r.json))})` : 'HttpRequest.BodyPublishers.noBody()'
  return [
    'import java.net.URI;',
    'import java.net.http.HttpClient;',
    'import java.net.http.HttpRequest;',
    'import java.net.http.HttpResponse;',
    '',
    'HttpClient client = HttpClient.newHttpClient();',
    'HttpRequest request = HttpRequest.newBuilder()',
    `    .uri(URI.create(${q(r.url)}))`,
    ...r.headers.map(([k, v]) => `    .header(${q(k)}, ${q(v)})`),
    `    .method(${q(r.method)}, ${body})`,
    '    .build();',
    'HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());',
    'System.out.println(response.body());',
  ].join('\n')
}

const WRITERS: Record<Language, (r: SampleRequest) => string> = { curl, javascript, python, go, ruby, php, java }

/** The request in one language */
export const sampleCode = (lang: Language, r: SampleRequest) => WRITERS[lang]({ ...r, method: r.method.toUpperCase() })

/** The languages a site asked for, known ones only, in its order; the default set when it named none */
export function pickLanguages(asked: readonly string[] | undefined): Language[] {
  const ok = (asked ?? []).map((l) => l.toLowerCase()).filter((l): l is Language => l in LANGUAGES)
  return ok.length ? [...new Set(ok)] : DEFAULT_LANGUAGES
}
