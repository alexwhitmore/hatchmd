import { createAuth } from './auth.ts'
import { config } from './config.ts'

// Used by `pnpm migrate` (the Better Auth CLI reads a default export named `auth`)
const cfg = config()
export const auth = createAuth({ dbPath: cfg.dbPath, baseURL: cfg.url, trustedOrigins: cfg.origins })
