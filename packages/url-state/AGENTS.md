# @hatch/url-state

Typed, validated state in the address. One API for the web (History API), desktop (the hash) and mobile (deep links), so a feature declares its URL state once. See `docs/url-state.md`.

## Rules

- Headless: no DOM beyond `history`, `location` and `addEventListener`, and only inside the browser adapters. The core and parsers run in Node.
- React stays in `src/react.ts` (the `./react` subpath), so non-React code never pulls it in.
- A parser never throws. Anything it can't read is `null`, and the default (if any) shows instead.
- What a parser writes must read back as the same value. `parsers.test.ts` checks every built-in one.
- Keys a feature doesn't declare are left alone, so flags like `?e2e` survive every write.
