# @hatch/errors

Crash reports without note content. Speaks the Sentry protocol, so Sentry, GlitchTip or Bugsink can receive them. No dependencies.

## Rules

- Never send note content, file names or vault paths. Error messages that name a file quote it, so they get dropped.
- Off unless a DSN is set. See `docs/errors.md`.
