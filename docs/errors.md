# Crash reports

Hatch can send an opt-in crash report when an error happens so maintainers can fix it. Reports stay off until the build or server has a Sentry DSN (the report destination URL, see [Configure a crash-report DSN](#turning-it-on)) and you turn on **Send crash reports** in Settings, Privacy. Each report checks that switch first, so turning it off stops reports at once.

The desktop app stores your choice in `hatch.json`. The web and mobile apps keep it in the device's local settings. Crash reports never include anything from your notes. Hatch collects no usage data or analytics.

Crash reporting is lightweight and adds nothing to the app when turned off.

## What a crash report holds

Each crash report includes only these fields:

- The error's type and message. Quoted text, paths, file names, email addresses and the path and query of URLs are stripped first. Hatch's own errors quote file names (`"Plans.md" already exists`), so they are stripped too.
- The stack: file, function name, line and column. Home folders are taken out of file paths.
- Where it happened: `web`, `desktop`, `desktop-main`, `mobile` or `server`. For the server, the route pattern (`/api/sites/:id`) and method, never the real path.
- The release and environment, if set.

Never: note text, file names, the page URL, cookies, headers, breadcrumbs, user ids, IP addresses (reports ask the receiver not to keep one) or the machine's name. When something other than an `Error` is thrown, only its kind is sent (`A string was thrown`), since its text could be anything.

Each run sends at most 20 reports, and the same error only once. Browser noise (extensions, `ResizeObserver loop`, cross-origin `Script error.`) is dropped.

## Where crash reports go

Crash reports use the Sentry protocol, so any of these receivers work with no code change:

- [Sentry](https://sentry.io) (hosted, with a free plan)
- [GlitchTip](https://glitchtip.com) or [Bugsink](https://www.bugsink.com) (hosted or self-hosted)

Create a project in your receiver (platform: JavaScript for apps, or Node for the server) and copy its DSN (`https://<key>@<host>/<project id>`). A DSN isn't a secret: it only lets a client send reports.

In Sentry, also turn on **Prevent Storing of IP Addresses** in the project's Security and Privacy settings.

## Turning it on

| Where | Variable | When it's read |
|---|---|---|
| Web app | `VITE_HATCH_ERROR_DSN` | At build time. With Docker: the `HATCH_ERROR_DSN` build arg (`deploy/docker-compose.yml` passes it from `deploy/.env`). |
| Desktop app (window and main process) | `VITE_HATCH_ERROR_DSN` | At build time. The release workflow reads the `HATCH_ERROR_DSN` repository secret. |
| Mobile app | `VITE_HATCH_ERROR_DSN` | At build time |
| Server | `HATCH_ERROR_DSN` | At start. `deploy/docker-compose.yml` passes it from `deploy/.env`. |

Optional: `VITE_HATCH_RELEASE` (apps) and `HATCH_RELEASE` (server) name the version, so you can see when an error stops. The desktop app uses its own version when unset, and the release workflow sets it from the tag.

One DSN for everything works. Two projects (one for the apps, one for the server) keep them apart.

## How Hatch catches errors

Hatch captures errors in three places:

- Apps: uncaught errors and unhandled promise rejections on the page, including uncaught React render errors.
- Server: every request that ends in a 500, plus uncaught errors. After an uncaught error the server reports it and exits, as Node would have, so Docker restarts it.
- Desktop main process: uncaught errors and unhandled rejections, keeping Electron's own handling.

Community plugins run in sandboxed frames, so their errors are never reported.

## What crash reports don't do yet

Hatch doesn't upload source maps automatically yet, so stack traces from built apps stay minified.
