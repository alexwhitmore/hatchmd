import { InputError } from '@hatch/api'
import type { Context, MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AppEnv } from './features.ts'

/** A body field of the wrong type. The API answers it with 400 and the field's name */
export { InputError }

/** A body limit that depends on the request, like a bigger one for uploads */
export function limitBody(max: (c: Context<AppEnv>) => number): MiddlewareHandler<AppEnv> {
  return async (c, next) => bodyLimit({ maxSize: max(c), onError: (cc) => cc.json({ message: 'Too large' }, 413) })(c, next)
}

/**
 * A text field from a form or JSON body. Anything else (a file, a list, an
 * object) counts as empty, instead of turning into "[object File]".
 */
export function text(v: unknown): string {
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  return ''
}
