/**
 * Writes packages/api/src/wire.ts, the slim route table the client calls
 * through, from the full one in routes.ts. Run after changing a route:
 * npx tsx scripts/build-api-wire.ts (packages/api/src/api.test.ts fails while it's out of date)
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { routes } from '../packages/api/src/routes.ts'
import { wireSource } from '../packages/api/src/wireSource.ts'

writeFileSync(join(import.meta.dirname, '../packages/api/src/wire.ts'), wireSource(routes))
