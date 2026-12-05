import { toOpenApi } from '@hatch/api'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Writes apps/server/openapi.json from the API contract in @hatch/api
 * (pnpm api:openapi). openapi.test.ts fails while it's out of date.
 */
export const OPENAPI_FILE = join(import.meta.dirname, '../openapi.json')
export const openApiText = () => `${JSON.stringify(toOpenApi(), null, 2)}\n`

if (process.argv[1] === import.meta.filename) {
  writeFileSync(OPENAPI_FILE, openApiText())
  console.log(`wrote ${OPENAPI_FILE}`)
}
