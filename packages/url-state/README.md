# @hatchmd/url-state

Typed, validated state in the address. One API for the web (History API), desktop (the hash) and mobile (deep links), so a feature declares its URL state once. See `docs/url-state.md`.

```sh
npm install @hatchmd/url-state
```

## Entry points

- `@hatchmd/url-state`: `createParser`, `createUrlState`, `deepLinkAddress`, `defaultAddress`, `defineUrlState`, `encodeQueryValue`, `formatQuery`, `fromRaw`, `hashAddress`, `joinAddress`, and 14 more
- `@hatchmd/url-state/react`: `UrlStateProvider`, `useQueryState`, `useQueryStates`

Guide: [docs/url-state.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/url-state.md)

Part of [Hatch](https://github.com/alexwhitmore/hatchmd), the notes app your agents share. Types are included. MIT license.
