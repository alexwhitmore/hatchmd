/**
 * Small schemas for the API contract: each one checks a value, gives its
 * TypeScript type (`Infer`) and writes itself as JSON Schema for OpenAPI.
 * Only what the Hatch API needs, so no dependency.
 *
 * Request bodies are checked with `parse`, which never throws for a missing
 * value (it's `undefined`, and the route says what's required in its own
 * words) and throws an InputError naming the field for a wrong one, like the
 * server's `field` helpers always have. Responses aren't checked at run time:
 * their types are, at compile time, on both sides.
 */

export class InputError extends Error {}

export type JsonSchema = { [key: string]: unknown }

export interface Schema<T> {
  /** Check a value from a request. undefined and null are undefined */
  parse(v: unknown, name: string): T | undefined
  json(): JsonSchema
  /** Only for the type: never set */
  readonly _type?: T
  readonly optional?: boolean
}

export type Infer<S> = S extends Schema<infer T> ? T : never

const wrong = (name: string, what: string): never => {
  throw new InputError(`"${name}" should be ${what}`)
}

const make = <T>(json: JsonSchema, check: (v: unknown, name: string) => T, extra: Partial<Schema<T>> = {}): Schema<T> => ({
  parse: (v, name) => (v === undefined || v === null ? undefined : check(v, name)),
  json: () => json,
  ...extra,
})

type Shape = Record<string, Schema<unknown>>
type Required<S extends Shape> = { [K in keyof S as S[K] extends { optional: true } ? never : K]: Infer<S[K]> }
type Optional<S extends Shape> = { [K in keyof S as S[K] extends { optional: true } ? K : never]?: Infer<S[K]> }
type Flat<T> = { [K in keyof T]: T[K] }
export type ObjectOf<S extends Shape> = Flat<Required<S> & Optional<S>>

export const s = {
  /** Any text, cut to `max` characters */
  text: (max = 100_000, description?: string) =>
    make<string>({ type: 'string', maxLength: max, ...(description ? { description } : {}) }, (v, name) => (typeof v === 'string' ? v.slice(0, max) : wrong(name, 'text'))),
  /** One line of text, trimmed, with line breaks turned into spaces */
  line: (max = 300, description?: string) =>
    make<string>({ type: 'string', maxLength: max, ...(description ? { description } : {}) }, (v, name) =>
      typeof v === 'string'
        ? v
            .replace(/[\r\n]+/g, ' ')
            .trim()
            .slice(0, max)
        : wrong(name, 'text'),
    ),
  /** Text kept exactly as sent (a hash, a path): never trimmed or cut, refused when longer than `max` */
  exact: (max: number, description?: string) =>
    make<string>({ type: 'string', maxLength: max, ...(description ? { description } : {}) }, (v, name) =>
      typeof v === 'string' && v.length <= max ? v : wrong(name, `text of at most ${max} characters`),
    ),
  number: (description?: string) => make<number>({ type: 'number', ...(description ? { description } : {}) }, (v, name) => (typeof v === 'number' && Number.isFinite(v) ? v : wrong(name, 'a number'))),
  integer: (description?: string) => make<number>({ type: 'integer', ...(description ? { description } : {}) }, (v, name) => (Number.isInteger(v) ? (v as number) : wrong(name, 'a whole number'))),
  bool: (description?: string) => make<boolean>({ type: 'boolean', ...(description ? { description } : {}) }, (v, name) => (typeof v === 'boolean' ? v : wrong(name, 'true or false'))),
  /** One of a few strings */
  oneOf: <const T extends string>(values: readonly T[], description?: string) =>
    make<T>({ type: 'string', enum: [...values], ...(description ? { description } : {}) }, (v, name) =>
      typeof v === 'string' && (values as readonly string[]).includes(v) ? (v as T) : wrong(name, `one of ${values.join(', ')}`),
    ),
  literal: <const T extends string | number | boolean>(value: T) => make<T>({ const: value }, (v, name) => (v === value ? value : wrong(name, JSON.stringify(value)))),
  /** A list of short strings, at most `max` of them */
  strings: (max = 500, each = 300) =>
    make<string[]>({ type: 'array', maxItems: max, items: { type: 'string', maxLength: each } }, (v, name) =>
      Array.isArray(v) && v.length <= max && v.every((x) => typeof x === 'string' && x.length <= each) ? (v as string[]) : wrong(name, `a list of up to ${max} strings`),
    ),
  /** An object kept as is, at most `maxBytes` once written as JSON */
  json: (maxBytes = 2048) =>
    make<Record<string, unknown>>({ type: 'object', additionalProperties: true }, (v, name) =>
      typeof v === 'object' && !Array.isArray(v) && JSON.stringify(v).length <= maxBytes ? (v as Record<string, unknown>) : wrong(name, `an object under ${maxBytes} bytes`),
    ),
  /** Anything. Only for answers whose shape belongs to another package */
  unknown: (description?: string) => make<unknown>({ ...(description ? { description } : {}) }, (v) => v),
  array: <T>(item: Schema<T>) => make<T[]>({ type: 'array', items: item.json() }, (v, name) => (Array.isArray(v) ? v.map((x, i) => item.parse(x, `${name}[${i}]`) as T) : wrong(name, 'a list'))),
  /** A map from strings to values */
  record: <T>(value: Schema<T>) =>
    make<Record<string, T>>({ type: 'object', additionalProperties: value.json() }, (v, name) => (typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, T>) : wrong(name, 'an object'))),
  object: <S extends Shape>(shape: S, description?: string): Schema<ObjectOf<S>> & { shape: S } => {
    const required = Object.entries(shape)
      .filter(([, f]) => !f.optional)
      .map(([k]) => k)
    return {
      shape,
      ...make<ObjectOf<S>>(
        {
          type: 'object',
          properties: Object.fromEntries(Object.entries(shape).map(([k, f]) => [k, f.json()])),
          ...(required.length ? { required } : {}),
          additionalProperties: false,
          ...(description ? { description } : {}),
        },
        (v, name) => {
          if (typeof v !== 'object' || Array.isArray(v)) return wrong(name, 'an object')
          const o = v as Record<string, unknown>
          return Object.fromEntries(Object.entries(shape).map(([k, f]) => [k, f.parse(o[k], k)])) as ObjectOf<S>
        },
      ),
    }
  },
  /** The value may be left out */
  optional: <T>(inner: Schema<T>): Schema<T | undefined> & { optional: true } => ({ ...inner, optional: true }),
  /** The value may be null */
  nullable: <T>(inner: Schema<T>): Schema<T | null> => ({ ...inner, json: () => ({ anyOf: [inner.json(), { type: 'null' }] }) }),
  /** One of several shapes */
  union: <T extends Schema<unknown>[]>(...options: T): Schema<Infer<T[number]>> =>
    make<Infer<T[number]>>({ anyOf: options.map((o) => o.json()) }, (v, name) => {
      for (const o of options) {
        try {
          return o.parse(v, name) as Infer<T[number]>
        } catch {}
      }
      return wrong(name, 'one of the allowed shapes')
    }),
  /** A named shape: written once under components/schemas in OpenAPI, and referenced from everywhere else */
  named: <T>(name: string, inner: Schema<T>): Schema<T> => {
    // Set again when a module reloads in the dev server. routes.test.ts checks that names are unique
    NAMED.set(name, inner)
    return { ...inner, json: () => ({ $ref: `#/components/schemas/${name}` }) }
  },
}

/** Every named schema, for OpenAPI's components */
export const NAMED = new Map<string, Schema<unknown>>()

/** A body read against a shape. Each field is optional: the route decides what's required */
export function parseBody<S extends Shape>(raw: unknown, shape: S): { [K in keyof S]: Infer<S[K]> | undefined } {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const out: Record<string, unknown> = {}
  for (const [name, f] of Object.entries(shape)) out[name] = f.parse(obj[name], name)
  return out as { [K in keyof S]: Infer<S[K]> | undefined }
}
