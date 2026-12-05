# @hatchmd/platform

The thin seam between Hatch and each shell: web, desktop (Electron), mobile (Capacitor).

```sh
npm install @hatchmd/platform
```

## Entry points

- `@hatchmd/platform`: `CRASH_REPORTS`, `PERF_TRACES`, `crashReportsOn`, `detectOS`, `localSettings`, `tracesOn`
- `@hatchmd/platform/web`: `BrowserFolderFileSystem`, `createWebPlatform`, `openBrowserVault`
- `@hatchmd/platform/desktop`: `createDesktopPlatform`
- `@hatchmd/platform/mobile`: `CapacitorFileSystem`, `createMobilePlatform`
- `@hatchmd/platform/snapshots`: `loadSnapshot`, `saveSnapshot`
- `@hatchmd/platform/workspace`: `openWorkspace`

Guide: [docs/architecture.md](https://github.com/alexwhitmore/hatchmd/blob/main/docs/architecture.md)

Part of [Hatch](https://github.com/alexwhitmore/hatchmd), the notes app your agents share. Types are included. MIT license.
