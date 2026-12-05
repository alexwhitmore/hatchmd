# 0004: No rewrite on Effect

Hatch is plain TypeScript. It doesn't use Effect (effect.website) as its foundation, and doesn't plan to. It takes Effect's ideas where they pay off, one at a time.

## Considered

- **Rewrite on Effect**: typed errors, dependency injection through layers, structured concurrency, schema and tracing in one consistent system. But it's a rewrite of working code, every contributor and agent has to learn Effect's style to touch anything, and Effect UI (its frontend) is still a preview.
- **Borrow the ideas**: keep the code readable to anyone who knows TypeScript, and copy what earns its place.

## What was borrowed

- Typed API errors with a stable `code`, `retryable` and `requestId` (`packages/api`).
- Branded IDs (`SiteId`, `VaultId`, `UserId`) so one can't be passed for another.
- Typed route guards and a typed test caller for the server.
- From effectcn (Effect UI's component registry): installing the registry into a fresh app as a test, a pinned CLI, and these decision records.

## Consequences

- Each idea is adopted alone, with its own tests, so it can be judged and reverted alone.
- Worth revisiting only if Effect becomes the norm for the people building on Hatch, so that its style stops being a cost.
