# @hatchmd/errors

Crash reports without note content. Speaks the Sentry protocol, so Sentry, GlitchTip or Bugsink can receive them. No dependencies.

```sh
npm install @hatchmd/errors
```

## Entry points

- `@hatchmd/errors`: `buildEvent`, `createReporter`, `isNoise`, `parseDsn`, `parseStack`, `scrubFilename`, `scrubMessage`
- `@hatchmd/errors/browser`: `watchPage`
- `@hatchmd/errors/node`: `watchProcess`

Guide: [docs/errors.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/errors.md)

Part of [Hatch](https://github.com/alexwhitmore/hatchmd), the notes app your agents share. Types are included. MIT license.
