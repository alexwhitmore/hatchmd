# Fleet plugin

Sources (read them with `data: { source: fleet/<name>?... }` in a component, or a chart's `source:`). Every source takes `sample=yes` for made-up data.

- `fleet/hosts?stats=yes|no`: `{ online, offline, warnings, isSample, hosts: [{ name, os, ip, online, seen, cpu, mem, disk, free, warning, snoozed, quiet, hasStats, cpuLevel, memLevel, diskLevel }] }`. cpu, mem and disk are percents (each level is `hot` at 90% or more, else `ok`), only for online Linux machines and Macs read over SSH, and for this Mac read locally. `free` is free disk space, like "14 GB". A missed read keeps the last figures for 15 minutes and says how old they are. Warnings also cover a Tailscale key that expires within a week. Private: only Fleet's own components (`fleet-hosts`) read it.
- `fleet/runners?repo=owner/name`: `{ online, busy, idle, offline, queued, isSample, runners: [{ name, status, online, state, busy, labels, job }], failed: [{ id, name, branch, ago }] }`. `job` is what a busy runner is running ("CI · test"), from the jobs of the latest 3 runs in progress. `queued` counts queued runs plus queued jobs inside running ones. Private (`fleet-runners`).
- `fleet/runs?repo=owner/name`: `{ hours: [{ at: "14:00", started, failed }] }` for the last 12 hours. Public: any chart can read it.

Actions (a component button's `data-hb-action`): `fleet/snooze?host=<name>`, `fleet/unsnooze?host=<name>`, `fleet/rerun?repo=owner/name&run=<id>` (asks first).

Components: `fleet-hosts` (keys `stats`, `sample`) and `fleet-runners` (keys `repo`, `sample`). See `Fleet.md` for a dashboard.
